// app.js — Phase 1 (viewport, impor GLB, deteksi, Klik 3D, Tes Sendi, A/T-pose, turntable, Struktur, Edit Rangka)
// + Phase 2 (preset animasi prosedural + props) + Phase 3A (impor FBX/GLB, convert, library).
// Preset ada di ../preset-animasi.js, mesinnya di ./procedural-animator.js, converter di ./clip-converter.js.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Rig, BONE_KEYS, BONE_LABELS } from './rig.js';
import { buildPlaceholder } from './placeholder.js';
import { ProceduralAnimator } from './procedural-animator.js';
import { PRESET_ANIMASI } from '../preset-animasi.js';
import { parseFBXSource, parseGLBSource, cleanBoneName, slugify } from './clip-converter.js';
import { LibraryStore } from './library-store.js';
import { cloneClip, trimClip, mirrorClip, reverseClip, pingpongClip, smoothLoopClip, clipStats, clipsToJS } from './clip-tools.js';
import { createRigTools } from './rig-tools.js';

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const TARGET_H = 1.65, MAX_GLB_MB = 5;

/* ---------- Overlay loading + watchdog 12 dtk (spinner tanpa persentase palsu) ---------- */
const ov = $('#overlay'), ovText = $('#ovText'), ovReload = $('#ovReload'), ovClose = $('#ovClose'), spin = $('#spin');
let wd = null;
function showLoading(msg) {
  ov.classList.remove('hidden'); spin.style.display = ''; ovReload.classList.add('hidden'); ovClose.classList.add('hidden'); ovText.textContent = msg;
  clearTimeout(wd);
  wd = setTimeout(() => { ovText.textContent = 'Pemuatan lebih dari 12 detik. Tunggu sebentar, tutup, atau muat ulang halaman.'; ovReload.classList.remove('hidden'); ovClose.classList.remove('hidden'); }, 12000);
}
function hideLoading() { clearTimeout(wd); ov.classList.add('hidden'); }
function fatal(msg) { clearTimeout(wd); ov.classList.remove('hidden'); spin.style.display = 'none'; ovText.textContent = msg; ovReload.classList.remove('hidden'); ovClose.classList.add('hidden'); }
ovReload.onclick = () => location.reload();
ovClose.onclick = hideLoading;

let toastT = null;
function toast(msg, ms = 3600) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms); }

/* ---------- Dialog aplikasi: pengganti confirm/prompt bawaan browser ---------- */
let appDialogState = null;
const appDialogQueue = [];
function showNextAppDialog() {
  if (appDialogState || !appDialogQueue.length) return;
  const item = appDialogQueue.shift(); appDialogState = item;
  const wrap = $('#appDialogWrap'), card = $('#appDialog'), input = $('#appDialogInput');
  $('#appDialogTitle').textContent = item.title || 'Konfirmasi';
  $('#appDialogMessage').textContent = item.message || '';
  $('#appDialogIcon').textContent = item.icon || (item.danger ? '!' : '?');
  $('#appDialogCancel').textContent = item.cancelText || 'Batal';
  $('#appDialogOk').textContent = item.confirmText || 'Ya';
  card.classList.toggle('danger', !!item.danger);
  input.classList.toggle('hidden', item.type !== 'prompt');
  input.value = item.value || '';
  wrap.classList.remove('hidden');
  requestAnimationFrame(() => wrap.classList.add('show'));
  setTimeout(() => {
    if (item.type === 'prompt') { input.focus(); input.select(); }
    else $(item.danger ? '#appDialogCancel' : '#appDialogOk').focus();
  }, 30);
}
function closeAppDialog(value) {
  if (!appDialogState) return;
  const item = appDialogState; appDialogState = null;
  const wrap = $('#appDialogWrap'); wrap.classList.remove('show');
  setTimeout(() => { wrap.classList.add('hidden'); showNextAppDialog(); }, 180);
  item.resolve(value);
}
function appConfirm(options = {}) {
  return new Promise(resolve => { appDialogQueue.push({ ...options, type: 'confirm', resolve }); showNextAppDialog(); });
}
function appPrompt(options = {}) {
  return new Promise(resolve => { appDialogQueue.push({ ...options, type: 'prompt', icon: options.icon || '✎', resolve }); showNextAppDialog(); });
}
$('#appDialogCancel').onclick = () => closeAppDialog(appDialogState && appDialogState.type === 'prompt' ? null : false);
$('#appDialogOk').onclick = () => closeAppDialog(appDialogState && appDialogState.type === 'prompt' ? $('#appDialogInput').value : true);
$('#appDialogWrap').addEventListener('pointerdown', e => {
  if (e.target === e.currentTarget) closeAppDialog(appDialogState && appDialogState.type === 'prompt' ? null : false);
});
$('#appDialogInput').addEventListener('keydown', e => { if (e.key === 'Enter') closeAppDialog($('#appDialogInput').value); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && appDialogState) closeAppDialog(appDialogState.type === 'prompt' ? null : false);
});

const S = { holder: null, rig: null, modelName: '', apose: false, ang: 75, test: null, pickKey: null, pickManual: false, dragManual: false, animPreset: null, showProps: true, library: [], previewClip: null, clipCandidates: [], importClipFile: null, clipSource: null, clipMapping: {}, clipBaseName: '', clipProfileUsed: false };
let rigTools = null;
const TESTS = [['Kepala', 'head'], ['Punggung', 'spine'], ['Dada', 'chest'], ['Pinggul', 'hips'],
  ['Lengan Atas Kiri', 'upperArmL'], ['Lengan Atas Kanan', 'upperArmR'], ['Siku Kiri', 'foreArmL'], ['Siku Kanan', 'foreArmR'],
  ['Paha Kiri', 'upLegL'], ['Paha Kanan', 'upLegR'], ['Lutut Kiri', 'legL'], ['Lutut Kanan', 'legR']];
const TEST_AXIS = { head: 'y', hips: 'y', spine: 'x', chest: 'x', upperArmL: 'z', upperArmR: 'z', foreArmL: 'y', foreArmR: 'y', upLegL: 'x', upLegR: 'x', legL: 'x', legR: 'x' };

function init() {
  const view = $('#view');
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }); }
  catch (e) { fatal('WebGL tidak tersedia di browser/perangkat ini.'); return; }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  view.prepend(renderer.domElement);
  const dom = renderer.domElement;
  dom.addEventListener('webglcontextlost', e => { e.preventDefault(); fatal('Konteks WebGL hilang (memori GPU habis?). Muat ulang halaman.'); });

  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x2C3E50);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 50);
  const CAMS = { front: [0, 0.95, 3.6], side: [3.6, 0.95, 0], iso: [2.6, 1.6, 2.6] };
  camera.position.set(...CAMS.iso);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x6B3E1E, 1.1));
  const dl = new THREE.DirectionalLight(0xffffff, 1.6); dl.position.set(2, 4, 3); scene.add(dl);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(1.4, 48), new THREE.MeshStandardMaterial({ color: 0x34495e, roughness: 1 }));
  floor.rotation.x = -Math.PI / 2; scene.add(floor);
  const grid = new THREE.GridHelper(2.8, 14, 0xF2C14E, 0x4a6076); grid.position.y = 0.002; grid.material.transparent = true; grid.material.opacity = 0.45; scene.add(grid);

  const controls = new OrbitControls(camera, dom);
  controls.target.set(0, 0.85, 0); controls.enableDamping = true; controls.minDistance = 0.8; controls.maxDistance = 8;
  controls.maxPolarAngle = Math.PI * 0.52; controls.autoRotateSpeed = 3; controls.update();


  /* ---------- Phase 2: animator prosedural + props ---------- */
  let hipsOff = null;
  const animator = new ProceduralAnimator(null, {}, {
    presets: PRESET_ANIMASI,
    applyQuaternion: (k, q) => {
      const rig = S.rig, b = rig && rig.map[k], r = b && rig.rest.get(b); if (!r) return;
      const qd = new THREE.Quaternion(q.x, q.y, q.z, q.w);
      const ql = r.Pi.clone().multiply(qd).multiply(r.P);
      b.quaternion.premultiply(ql);
    },
    getHipsScale: () => {
      const h = S.rig && S.rig.map.hips, r = h && S.rig.rest.get(h);
      return r ? Math.max(r.wp.y, 0.1) : 0.95;
    },
    applyHipsOffset: offArr => {
      const h = S.rig && S.rig.map.hips; if (!h) return;
      if (hipsOff && hipsOff.bone !== h) { hipsOff.bone.position.sub(hipsOff.off); hipsOff = null; }
      const off = new THREE.Vector3(offArr[0] || 0, offArr[1] || 0, offArr[2] || 0);
      if (h.parent) {
        const q = new THREE.Quaternion(); h.parent.getWorldQuaternion(q);
        off.applyQuaternion(q.invert());
        const s = new THREE.Vector3(); h.parent.getWorldScale(s);
        off.set(off.x / (s.x || 1), off.y / (s.y || 1), off.z / (s.z || 1));
      }
      if (hipsOff) h.position.sub(hipsOff.off);
      h.position.add(off);
      hipsOff = { bone: h, off };
    },
    getArmDropRad: () => S.apose ? THREE.MathUtils.degToRad(S.ang) : 0,
    getLowerSign: k => S.rig ? S.rig.lowerSign(k) : (k.endsWith('L') ? 1 : -1)
  });
  const PROP_HAND = { bowl: 'handL', spoon: 'handR', ladle: 'handR', tray: 'handL', notepad: 'handL', pencil: 'handR', receipt: 'handR', cloth: 'handR', broom: 'handR', cane: 'handR' };
  const props = {};
  function propMat(color) { return new THREE.MeshStandardMaterial({ color, roughness: 0.65, metalness: 0.05 }); }
  function buildProp(name) {
    const g = new THREE.Group(); g.name = 'prop_' + name; g.visible = false;
    const add = (geo, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
      const m = new THREE.Mesh(geo, propMat(color)); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.frustumCulled = false; g.add(m); return m;
    };
    if (name === 'bowl') {
      add(new THREE.CylinderGeometry(0.09, 0.055, 0.055, 20, 1, true), 0xF4E4C1, 0, 0.03, 0);
      add(new THREE.CircleGeometry(0.082, 20), 0xD98E4A, 0, 0.052, 0, -Math.PI / 2);
      [[-0.03, 0.01], [0.028, -0.015], [0.005, 0.035]].forEach(p => add(new THREE.SphereGeometry(0.021, 12, 10), 0x8A5A33, p[0], 0.058, p[1]));
    } else if (name === 'spoon') {
      add(new THREE.BoxGeometry(0.014, 0.13, 0.006), 0xC0C6CC, 0, 0.05, 0);
      const cup = add(new THREE.SphereGeometry(0.026, 14, 10), 0xC0C6CC, 0, 0.135, 0); cup.scale.set(0.75, 1.15, 0.35);
    } else if (name === 'ladle') {
      add(new THREE.CylinderGeometry(0.008, 0.008, 0.3, 10), 0x6B3E1E, 0, 0.12, 0);
      const cup = add(new THREE.SphereGeometry(0.045, 16, 12), 0xA83232, 0, -0.05, 0); cup.scale.y = 0.65;
    } else if (name === 'tray') {
      add(new THREE.CylinderGeometry(0.17, 0.15, 0.018, 24), 0x6B3E1E, 0, 0.02, 0);
      add(new THREE.CylinderGeometry(0.07, 0.045, 0.045, 18, 1, true), 0xF4E4C1, -0.05, 0.05, 0.02);
      add(new THREE.SphereGeometry(0.02, 12, 10), 0x8A5A33, -0.05, 0.075, 0.02);
      add(new THREE.CylinderGeometry(0.03, 0.025, 0.07, 14), 0xF2C14E, 0.07, 0.065, -0.03);
    } else if (name === 'notepad') {
      add(new THREE.BoxGeometry(0.11, 0.15, 0.012), 0xFFFFFF, 0, 0.05, 0);
      add(new THREE.BoxGeometry(0.11, 0.02, 0.014), 0xA83232, 0, 0.115, 0);
    } else if (name === 'pencil') {
      add(new THREE.CylinderGeometry(0.008, 0.008, 0.14, 8), 0xF2C14E, 0, 0.05, 0);
      add(new THREE.ConeGeometry(0.008, 0.03, 8), 0xF4E4C1, 0, 0.135, 0);
    } else if (name === 'receipt') {
      add(new THREE.BoxGeometry(0.07, 0.16, 0.004), 0xFFFFFF, 0, 0.06, 0, 0.25);
    } else if (name === 'cloth') {
      const c = add(new THREE.BoxGeometry(0.13, 0.02, 0.1), 0x3498db, 0, 0.01, 0); c.rotation.z = 0.15;
    } else if (name === 'broom') {
      add(new THREE.CylinderGeometry(0.011, 0.011, 0.85, 10), 0x6B3E1E, 0, -0.25, 0, 0, 0, 0.35);
      add(new THREE.ConeGeometry(0.07, 0.22, 12), 0xD9B45B, -0.15, -0.68, 0, 0, 0, 0.35);
    } else if (name === 'cane') {
      add(new THREE.CylinderGeometry(0.011, 0.011, 0.78, 10), 0x6B3E1E, 0, -0.36, 0);
      add(new THREE.TorusGeometry(0.045, 0.011, 8, 16, Math.PI), 0x6B3E1E, 0.045, 0.03, 0, 0, 0, 0);
    }
    return g;
  }
  for (const name in PROP_HAND) props[name] = buildProp(name);
  function detachProps() { for (const name in props) { const p = props[name]; if (p.parent) p.parent.remove(p); p.visible = false; } }
  function attachProps() {
    if (!S.rig) { detachProps(); return; }
    for (const name in props) {
      const hand = S.rig.map[PROP_HAND[name]], p = props[name];
      if (!hand) { if (p.parent) p.parent.remove(p); p.visible = false; continue; }
      if (p.parent !== hand) hand.add(p);
      const ws = new THREE.Vector3(); hand.getWorldScale(ws);
      p.scale.set(ws.x ? 1 / ws.x : 1, ws.y ? 1 / ws.y : 1, ws.z ? 1 / ws.z : 1);
      p.position.set(0, 0, 0); p.rotation.set(0, 0, 0);
    }
    syncProps();
  }
  const allPresets = () => [...PRESET_ANIMASI, ...S.library,
    ...(S.previewClip ? [{ ...S.previewClip, id: '__preview' }] : [])];
  function syncProps() {
    const preset = allPresets().find(p => p.id === S.animPreset);
    const aktif = S.showProps && preset ? (preset.props || []) : [];
    for (const name in props) props[name].visible = aktif.includes(name) && !!props[name].parent;
  }
  function stopAnimasi(updateUI = true) {
    animator.stop(0.2); S.animPreset = null; syncProps();
    if (updateUI) syncAnimUI();
  }
  function syncAnimUI() {
    const st = $('#animStatus');
    document.querySelectorAll('#animPresets [data-preset], #clipLibrary [data-preset]').forEach(b => b.classList.toggle('on', b.dataset.preset === S.animPreset));
    if (!st) return;
    if (!S.animPreset) { st.textContent = 'Belum ada preset jalan. Pilih preset di bawah.'; return; }
    const preset = allPresets().find(p => p.id === S.animPreset);
    const keys = preset ? (preset.type === 'clip' ? (preset.sendi || []) : Object.keys(preset.tulang || {})) : [];
    const miss = preset && S.rig ? keys.filter(k => !S.rig.map[k]) : [];
    st.textContent = 'Jalan: ' + (preset ? preset.label : S.animPreset) +
      (S.animPreset === '__preview' ? ' (preview, belum disimpan)' : '') +
      (miss.length ? ' · ' + miss.length + ' sendi belum dipetakan, bagian itu diam.' : ' · semua sendi terpetakan.');
  }

  const resize = () => { const w = Math.max(view.clientWidth, 1), h = Math.max(view.clientHeight, 1); renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); };
  new ResizeObserver(resize).observe(view); resize();

  /* ---------- Loader: GLTF + Draco + Meshopt ---------- */
  const draco = new DRACOLoader(); draco.setDecoderPath('./vendor/draco/');
  const gltfLoader = new GLTFLoader(); gltfLoader.setDRACOLoader(draco); gltfLoader.setMeshoptDecoder(MeshoptDecoder);

  /* ---------- Marker tulang + Klik 3D ---------- */
  const mk = new THREE.Group(); mk.visible = false; scene.add(mk);
  const sGeo = new THREE.SphereGeometry(0.016, 8, 6);
  const matY = new THREE.MeshBasicMaterial({ color: 0xF2C14E, depthTest: false, transparent: true, opacity: 0.92 });
  const matB = new THREE.MeshBasicMaterial({ color: 0x3498db, depthTest: false, transparent: true, opacity: 0.92 });
  const syncMarkers = () => { mk.visible = (!rigLinesOn || rigViewMode === 'off') && (!!S.pickKey || S.pickManual || S.dragManual); for (const m of mk.children) m.material = matB; };
  function buildMarkers() {
    mk.clear(); buildRigView();
    for (const b of S.rig.bones) { const m = new THREE.Mesh(sGeo, matY); m.renderOrder = 10; m.userData.bone = b; mk.add(m); }
    syncMarkers();
  }

  const banner = $('#banner');
  function startPick(key) {
    if (!S.rig) { toast('Belum ada model.'); return; }
    stopAnimasi(); S.pickKey = key; S.pickManual = false; S.dragManual = false; controls.enabled = true; $('#bannerCancel').textContent = 'Batal'; $('#bannerText').textContent = 'Ketuk ' + BONE_LABELS[key] + ' pada tubuh karakter';
    banner.classList.remove('hidden'); syncMarkers(); setSheet(false);
  }
  function endPick() { S.pickKey = null; S.pickManual = false; S.dragManual = false; controls.enabled = true; $('#bannerCancel').textContent = 'Batal'; banner.classList.add('hidden'); syncMarkers(); }
  $('#bannerCancel').onclick = () => { endPick(); setSheet(true); refreshManual(); };

  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(); let down = null;
  dom.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
  dom.addEventListener('pointerup', e => {
    if (S.dragManual || (!S.pickKey && !S.pickManual) || !down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y), dt = performance.now() - down.t; down = null;
    if (moved > 8 || dt > 600) return;
    const r = dom.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera); pickAt();
  });
  function nearestBone(p) { // jarak ke segmen tulang→anak (fallback: titik tulang)
    const line = new THREE.Line3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    let best = Infinity, out = null;
    for (const bone of S.rig.bones) {
      bone.getWorldPosition(a);
      let d = a.distanceToSquared(p); if (d < best) { best = d; out = bone; }
      for (const k of bone.children) if (k.isBone) { k.getWorldPosition(b); line.set(a, b); line.closestPointToPoint(p, true, c); d = c.distanceToSquared(p); if (d < best) { best = d; out = bone; } }
    }
    return out;
  }
  function pickAt() {
    let bone = null;
    if (S.pickManual) { pickManualAt(); return; }
    const hm = ray.intersectObjects(mk.children, false);                       // 1) marker
    if (hm.length) bone = hm[0].object.userData.bone;
    else if (S.holder) {                                                       // 2) mesh → bone terdekat
      const hs = ray.intersectObject(S.holder, true).filter(h => h.object.isMesh);
      if (hs.length) bone = nearestBone(hs[0].point);
    }
    if (!bone) { toast('Tidak ada tulang/mesh di titik itu. Coba ketuk lagi.'); return; }
    const k = S.pickKey; S.rig.setBone(k, bone); endPick(); refreshMap(); setSheet(true); showTab('rig');
    toast(BONE_LABELS[k] + ' → ' + (bone.name || '(tanpa nama)'));
  }

  /* ---------- Model: muat, normalisasi, deteksi ---------- */
  function disposeObj(o) {
    o.traverse(n => {
      if (n.geometry) n.geometry.dispose();
      const ms = Array.isArray(n.material) ? n.material : n.material ? [n.material] : [];
      for (const m of ms) { for (const k in m) { const v = m[k]; if (v && v.isTexture) v.dispose(); } m.dispose(); }
      if (n.skeleton) n.skeleton.dispose();
    });
  }
  function normalize(holder) {
    holder.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(holder, true), size = box.getSize(new THREE.Vector3());
    if (!isFinite(size.y) || size.y < 1e-6) throw new Error('Model kosong atau tinggi 0.');
    holder.scale.setScalar(TARGET_H / size.y); holder.updateMatrixWorld(true);
    box.setFromObject(holder, true); const c = box.getCenter(new THREE.Vector3());
    holder.position.set(-c.x, -box.min.y, -c.z); holder.updateMatrixWorld(true);
  }
  function setModel(obj, meta) {
    detachProps(); animator.stop(0); S.animPreset = null; hipsOff = null;
    if (S.holder) { scene.remove(S.holder); disposeObj(S.holder); }
    endPick(); S.test = null; manualSel = null; manualUndoData = null; if (typeof exitEditMode === 'function') exitEditMode(false); if (typeof clearEditHistory === 'function') clearEditHistory();
    const holder = new THREE.Group(); holder.add(obj);
    holder.traverse(n => { if (n.isSkinnedMesh) n.frustumCulled = false; });
    normalize(holder); scene.add(holder);
    const rig = new Rig(holder); rig.collect(); rig.saveRest();
    S.holder = holder; S.rig = rig;
    const found = rig.detect();
    S.modelName = meta.name || '';
    animator.setModel(holder, rig.map); buildMarkers(); refreshMap(); refreshManual(); attachProps(); syncAnimUI();
    if (rigTools) rigTools.onModelChanged();
    let meshes = 0; holder.traverse(n => { if (n.isMesh) meshes++; });
    $('#modelInfo').innerHTML = `<b>${esc(meta.name)}</b><br>Ukuran file: ${meta.size ? (meta.size / 1048576).toFixed(2) + ' MB' : '—'} · Tulang: ${rig.bones.length} · Mesh: ${meshes}` +
      (meta.clips ? `<br>${meta.clips} klip animasi di file. Buat convert, muat file yang sama lewat tab Animasi.` : '');
    $('#chip').textContent = `${esc(meta.name).slice(0, 22)} · ${found}/${BONE_KEYS.length} sendi`;
    if (!rig.bones.length) toast('Model ini tidak punya tulang (skeleton). Hanya bisa dilihat, tidak bisa dianimasikan.', 5000);
    else if (found < 8) toast(`Deteksi otomatis hanya menemukan ${found} sendi. Lengkapi lewat 🎯 Klik 3D di tab Rangka.`, 5000);
  }
  async function loadFile(file) {
    const ext = file.name.split('.').pop().toLowerCase();
    if (!['glb', 'gltf'].includes(ext)) { toast('Tab Model hanya menerima .glb / .gltf. File animasi .fbx dimuat lewat tab Animasi.', 5000); return; }
    showLoading('Membaca file…');
    try {
      const buf = await file.arrayBuffer();
      showLoading('Mengurai model (Draco/Meshopt)…');
      const gltf = await new Promise((res, rej) => gltfLoader.parse(buf, '', res, rej));
      showLoading('Normalisasi & deteksi tulang…');
      setModel(gltf.scene, { name: file.name, size: file.size, clips: gltf.animations.length });
      if (file.size > MAX_GLB_MB * 1048576) toast(`Ukuran ${(file.size / 1048576).toFixed(1)} MB melebihi saran ${MAX_GLB_MB} MB; bisa lambat di HP.`, 5500);
    } catch (e) {
      toast('Gagal memuat: ' + (e && e.message ? e.message : e) + (ext === 'gltf' ? ' (.gltf dengan file eksternal tidak didukung; pakai .glb)' : ''), 6000);
    } finally { hideLoading(); }
  }
  const loadPlaceholder = () => setModel(buildPlaceholder(), { name: 'Placeholder prosedural', size: 0 });

  /* ---------- UI: panel, tab, pemetaan ---------- */
  const sheet = $('#sheet');
  function setSheet(open) { sheet.classList.toggle('hidden', !open); $('#bPanel').classList.toggle('on', open); }
  function showTab(n) { document.querySelectorAll('.tabs [data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === n)); document.querySelectorAll('.tabbody').forEach(t => t.classList.toggle('hidden', t.id !== 'tab-' + n)); }
  document.querySelectorAll('.tabs [data-tab]').forEach(b => b.onclick = () => showTab(b.dataset.tab));
  $('#closeSheet').onclick = () => setSheet(false);
  $('#bPanel').onclick = () => setSheet(sheet.classList.contains('hidden'));

  const rows = $('#boneRows');
  rows.innerHTML = BONE_KEYS.map(k => `<div class="brow"><label>${BONE_LABELS[k]}</label><select data-k="${k}" aria-label="${BONE_LABELS[k]}"></select><button class="btn pick" data-k="${k}">🎯 Klik 3D</button></div>`).join('');
  rows.addEventListener('click', e => { const b = e.target.closest('.pick'); if (b) startPick(b.dataset.k); });
  rows.addEventListener('change', e => {
    const k = e.target.dataset.k, i = +e.target.value; if (!k || !S.rig) return;
    if (i < 0) delete S.rig.map[k]; else S.rig.setBone(k, S.rig.bones[i]);
    refreshMap();
  });
  function refreshMap() {
    const rig = S.rig; if (!rig) return;
    const opts = '<option value="-1">— kosong —</option>' + rig.bones.map((b, i) => `<option value="${i}">${esc(b.name || 'bone_' + i)}</option>`).join('');
    rows.querySelectorAll('select').forEach(sel => { sel.innerHTML = opts; const b = rig.map[sel.dataset.k]; sel.value = b ? rig.bones.indexOf(b) : -1; });
    const miss = BONE_KEYS.filter(k => !rig.map[k]).map(k => BONE_LABELS[k]);
    $('#rigStatus').textContent = `${rig.count()}/${BONE_KEYS.length} sendi terpetakan · metode: ${rig.method}` + (miss.length ? ` · kosong: ${miss.join(', ')}` : '');
    animator.setBoneMap(rig.map); attachProps(); syncAnimUI();
    refreshManualInfo();
  }
  $('#bRedetect').onclick = () => { if (!S.rig) return; const n = S.rig.detect(); refreshMap(); toast(`Deteksi ulang: ${n}/${BONE_KEYS.length} sendi.`); };
  $('#bSwap').onclick = () => { if (!S.rig) return; S.rig.swapLR(); refreshMap(); toast('Kiri ↔ Kanan ditukar.'); };
  $('#bClear').onclick = () => { if (!S.rig) return; S.rig.clear(); refreshMap(); toast('Pemetaan dikosongkan.'); };
  /* Titik tulang lama diganti garis rangka; toggle ON/OFF-nya di wireRigView. */
  /* ---------- Struktur manual: tambah/hapus tulang, rantai, mesh ---------- */
  let manualMode = 'bone', chainDir = 'up', meshShape = 'sphere', chainCount = 3;
  let manualSel = null, manualParentObj = null, manualUndoData = null, targetObjs = [];
  const CHAIN_DIRS = { up: [0, 1, 0], down: [0, -1, 0], left: [-1, 0, 0], right: [1, 0, 0], front: [0, 0, 1], back: [0, 0, -1] };
  const manualEl = id => document.getElementById(id);
  function manualObjects() { const out = []; if (S.holder) S.holder.traverse(n => { if (n.userData && n.userData.manual) out.push(n); }); return out; }
  function inHolder(o) { for (let p = o; p; p = p.parent) if (p === S.holder) return true; return false; }
  function objType(o) { return o.isMesh ? 'Mesh manual' : (o.userData && o.userData.manual ? 'Tulang manual' : 'Tulang asli'); }
  function objName(o) { return o === S.holder ? 'Root Model' : (o.name || '(tanpa nama)'); }
  function mappedLabels(o) { return S.rig ? BONE_KEYS.filter(k => S.rig.map[k] === o).map(k => BONE_LABELS[k]) : []; }
  function refreshManualInfo() { refreshManual(); }
  function refreshManual() {
    const parentSel = manualEl('manualParent'), targetSel = manualEl('manualTarget');
    if (!parentSel || !targetSel) return;
    const list = manualEl('manualList'), status = manualEl('manualStatus'), info = manualEl('manualSelected');
    if (!S.holder || !S.rig) {
      parentSel.innerHTML = '<option value="">Muat model dulu</option>';
      targetSel.innerHTML = '<option value="-1">Pilih dari daftar atau ketuk di 3D</option>';
      if (list) list.innerHTML = '<div class="info">Belum ada struktur manual.</div>';
      return;
    }
    if (!manualParentObj || !inHolder(manualParentObj)) manualParentObj = S.rig.map.hips || S.rig.bones[0] || S.holder;
    parentSel.innerHTML = '<option value="root">Root Model</option>' + S.rig.bones.map((b, i) => `<option value="${i}">${esc(objName(b))}${b.userData.manual ? ' (manual)' : ''}</option>`).join('');
    parentSel.value = manualParentObj === S.holder ? 'root' : String(S.rig.bones.indexOf(manualParentObj));
    targetObjs = S.rig.bones.concat(manualObjects().filter(o => o.isMesh));
    if (manualSel && !targetObjs.includes(manualSel)) manualSel = null;
    targetSel.innerHTML = '<option value="-1">Pilih dari daftar atau ketuk di 3D</option>' + targetObjs.map((o, i) => `<option value="${i}">${objType(o)}: ${esc(objName(o))}</option>`).join('');
    targetSel.value = manualSel ? String(targetObjs.indexOf(manualSel)) : '-1';
    const manuals = manualObjects();
    if (status) status.textContent = `${S.rig.bones.length} tulang · ${manuals.length} struktur manual · ${S.rig.count()}/${BONE_KEYS.length} sendi terpetakan.`;
    if (list) list.innerHTML = manuals.length ? manuals.map(o => `<div class="manualItem"><div><b>${esc(objName(o))}</b><span>${objType(o)} · parent: ${esc(o.parent ? objName(o.parent) : '-')}</span></div><button class="btn" data-act="sel" data-id="${o.uuid}">Edit</button><button class="btn red" data-act="del" data-id="${o.uuid}">Hapus</button></div>`).join('') : '<div class="info">Belum ada struktur manual.</div>';
    if (info) {
      if (!manualSel) info.textContent = 'Belum ada struktur dipilih.';
      else {
        const mp = mappedLabels(manualSel);
        info.innerHTML = `<b>${esc(objName(manualSel))}</b><br>${objType(manualSel)} · parent: ${esc(manualSel.parent ? objName(manualSel.parent) : '-')} · anak: ${manualSel.children.length}` + (mp.length ? `<br>Terpetakan sebagai: ${esc(mp.join(', '))}` : '');
      }
    }
    const editTarget = manualEl('editTarget');
    if (editTarget) { editTarget.innerHTML = targetSel.innerHTML; editTarget.value = targetSel.value; }
    const editInfo = manualEl('editInfo');
    if (editInfo) editInfo.innerHTML = manualSel ? `<b>${esc(objName(manualSel))}</b> · ${objType(manualSel)}<br>Nempel ke: ${esc(manualSel.parent ? objName(manualSel.parent) : '-')}` : 'Pilih dulu tulang atau bendanya, bisa dari daftar ini atau ketuk langsung di 3D.';
    const dragBtn = manualEl('editDrag');
    if (dragBtn) { dragBtn.disabled = !manualSel; dragBtn.textContent = S.dragManual ? 'Selesai Menyeret' : '✋ Seret di Layar'; }
    const undoPosBtn = manualEl('editUndoPos');
    if (undoPosBtn) undoPosBtn.disabled = typeof canUndoEdit === 'function' ? !canUndoEdit() : (!editUndoData || editUndoData.obj !== manualSel);
    syncEditSliders(); updateEditHandle(); updateAddPreview();
    const undoBtn = manualEl('manualUndo'); if (undoBtn) undoBtn.classList.toggle('hidden', !manualUndoData);
    const addBtn = manualEl('manualAdd'); if (addBtn) addBtn.textContent = manualMode === 'chain' ? 'Tambah Rantai Tulang' : manualMode === 'mesh' ? 'Tambah Mesh' : 'Tambah Tulang';
    const cb = manualEl('manualChainBox'), mb = manualEl('manualMeshBox');
    if (cb) cb.classList.toggle('hidden', manualMode !== 'chain');
    if (mb) mb.classList.toggle('hidden', manualMode !== 'mesh');
  }
  function usedNames() { const s = new Set(); if (S.holder) S.holder.traverse(n => { if (n.name) s.add(n.name); }); return s; }
  function cleanName(v) { return String(v || '').trim().replace(/\s+/g, '_').replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, ''); }
  function autoName(base) { const used = usedNames(); let i = 1; while (used.has(base + '_' + i)) i++; return base + '_' + i; }
  function placeAtWorldOffset(obj, parent, offset) {
    parent.updateWorldMatrix(true, false);
    const p = new THREE.Vector3(); parent.getWorldPosition(p); p.add(offset);
    obj.position.copy(parent.worldToLocal(p));
  }
  function sliderOffset() { return new THREE.Vector3(+manualEl('manualX').value / 100, +manualEl('manualY').value / 100, +manualEl('manualZ').value / 100); }
  function makeManualBone(name) { const b = new THREE.Bone(); b.name = name; b.userData.manual = true; b.userData.manualType = 'bone'; return b; }
  function makeManualMesh(name, parent) {
    const size = +manualEl('meshSize').value / 100;
    let geo;
    if (meshShape === 'box') geo = new THREE.BoxGeometry(size, size, size);
    else if (meshShape === 'capsule') geo = new THREE.CapsuleGeometry(size * 0.25, size * 0.5, 4, 12);
    else if (meshShape === 'cylinder') geo = new THREE.CylinderGeometry(size / 2, size / 2, size, 20);
    else if (meshShape === 'cone') geo = new THREE.ConeGeometry(size / 2, size, 20);
    else geo = new THREE.SphereGeometry(size / 2, 20, 14);
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: new THREE.Color(manualEl('meshColor').value), roughness: 0.6, metalness: 0 }));
    m.name = name; m.frustumCulled = false; m.userData.manual = true; m.userData.manualType = 'mesh';
    const ps = new THREE.Vector3(); parent.getWorldScale(ps);
    m.scale.set(ps.x ? 1 / ps.x : 1, ps.y ? 1 / ps.y : 1, ps.z ? 1 / ps.z : 1);
    return m;
  }
  function addManual() {
    if (!S.holder || !S.rig) { toast('Belum ada model.'); return; }
    const parent = manualParentObj && inHolder(manualParentObj) ? manualParentObj : S.holder;
    const raw = cleanName(manualEl('manualName').value), used = usedNames();
    let names = [];
    if (manualMode === 'chain') {
      if (raw) names = Array.from({ length: chainCount }, (_, i) => raw + '_' + (i + 1));
      else {
        let n = 1;
        do { names = Array.from({ length: chainCount }, (_, i) => 'rantai_manual_' + n + '_' + (i + 1)); n++; } while (names.some(x => used.has(x)));
      }
    } else {
      names = [raw || autoName(manualMode === 'mesh' ? 'mesh_manual' : 'tulang_manual')];
    }
    if (names.some(x => used.has(x))) { toast('Nama sudah dipakai: ' + names.find(x => used.has(x)) + '. Ganti nama dulu.', 5000); return; }
    S.rig.reset(); S.holder.updateMatrixWorld(true);
    const off = sliderOffset(); const addCand = candidateAddWorld(parent, off);
    let created = null;
    if (manualMode === 'mesh') {
      created = makeManualMesh(names[0], parent); parent.add(created); placeAtWorldPoint(created, parent, addCand.pos);
    } else if (manualMode === 'chain') {
      let prev = parent;
      names.forEach((name, i) => {
        const b = makeManualBone(name), p = prev; p.add(b);
        if (i === 0) placeAtWorldPoint(b, p, addCand.pos);
        else {
          S.holder.updateMatrixWorld(true);
          const d = new THREE.Vector3(...CHAIN_DIRS[chainDir]).multiplyScalar(+manualEl('chainLen').value / 100);
          placeAtWorldOffset(b, p, d);
        }
        prev = b; created = b;
      });
    } else {
      created = makeManualBone(names[0]); parent.add(created); placeAtWorldPoint(created, parent, addCand.pos);
    }
    S.holder.updateMatrixWorld(true);
    if (manualMode !== 'mesh') { S.rig.collect(); S.rig.saveRest(); buildMarkers(); manualParentObj = created; }
    manualSel = created; manualUndoData = null; manualEl('manualName').value = '';
    refreshMap(); refreshManual();
    toast((manualMode === 'mesh' ? 'Mesh' : manualMode === 'chain' ? 'Rantai tulang' : 'Tulang') + ' ditambah: ' + objName(created) + (addCand.moved ? '. Posisinya digeser otomatis supaya tidak menumpuk tulang lain.' : '') + (manualMode !== 'mesh' ? ' Parent berikutnya sekarang tulang ini.' : ''), addCand.moved ? 5200 : 3600);
  }
  function deletedBonesOf(target, delChildren) {
    const set = new Set();
    if (delChildren) target.traverse(n => { if (n.isBone) set.add(n); });
    else if (target.isBone) set.add(target);
    return set;
  }
  function collectSkins() { const out = []; if (S.holder) S.holder.traverse(n => { if (n.isSkinnedMesh && n.skeleton) out.push(n); }); return out; }
  function skinAncestor(target, deleted, skeleton) {
    let p = target.parent;
    while (p) { if (p.isBone && !deleted.has(p) && skeleton.bones.includes(p)) return p; p = p.parent; }
    return null;
  }
  function remapSkin(mesh, target, deleted) {
    const skel = mesh.skeleton;
    if (!skel.bones.some(b => deleted.has(b))) return;
    const anc = skinAncestor(target, deleted, skel), oldToNew = new Map(), newBones = [], newInverses = [];
    skel.bones.forEach((b, i) => { if (!deleted.has(b)) { oldToNew.set(i, newBones.length); newBones.push(b); newInverses.push(skel.boneInverses[i]); } });
    const ancNew = oldToNew.get(skel.bones.indexOf(anc));
    skel.bones.forEach((b, i) => { if (deleted.has(b)) oldToNew.set(i, ancNew); });
    const attr = mesh.geometry.attributes.skinIndex;
    if (attr) {
      for (let i = 0; i < attr.array.length; i++) if (oldToNew.has(attr.array[i])) attr.array[i] = oldToNew.get(attr.array[i]);
      attr.needsUpdate = true;
    }
    skel.bones = newBones; skel.boneInverses = newInverses;
    if (skel.update) skel.update();
  }
  function snapshotManual(target, delChildren) {
    return {
      target, delChildren, parent: target.parent,
      pos: target.position.clone(), quat: target.quaternion.clone(), scale: target.scale.clone(),
      children: target.children.map(c => ({ obj: c, pos: c.position.clone(), quat: c.quaternion.clone(), scale: c.scale.clone() })),
      map: Object.assign({}, S.rig.map),
      skins: collectSkins().map(m => ({ mesh: m, bones: m.skeleton.bones.slice(), inverses: m.skeleton.boneInverses.slice(), index: m.geometry.attributes.skinIndex ? m.geometry.attributes.skinIndex.array.slice() : null }))
    };
  }
  async function deleteManual() {
    const target = manualSel;
    if (!target || !S.holder || !inHolder(target)) { toast('Pilih struktur dulu dari daftar, dropdown, atau Pilih di 3D.'); return; }
    const delChildren = !!manualEl('manualDeleteChildren').checked;
    const deleted = deletedBonesOf(target, delChildren), skins = collectSkins();
    for (const mesh of skins) {
      if (mesh.skeleton.bones.some(b => deleted.has(b)) && !skinAncestor(target, deleted, mesh.skeleton)) {
        toast('Struktur ini tidak bisa dihapus karena skin weight tidak punya parent tulang tujuan. Ini biasanya tulang akar.', 5500); return;
      }
    }
    const mp = mappedLabels(target);
    const detail = '"' + objName(target) + '"' +
      (target.children.length ? '\nAnak: ' + target.children.length + (delChildren ? ' akan ikut dihapus.' : ' akan dipindah ke parent di atasnya.') : '') +
      (mp.length ? '\nPemetaan ' + mp.join(', ') + ' akan dikosongkan.' : '');
    const ok = await appConfirm({ title: 'Hapus ' + objType(target).toLowerCase() + '?', message: detail, confirmText: 'Hapus', danger: true });
    if (!ok) return;
    if (manualSel !== target || !S.holder || !inHolder(target)) { toast('Struktur sudah berubah, hapus dibatalkan.'); return; }
    S.rig.reset(); S.holder.updateMatrixWorld(true);
    manualUndoData = snapshotManual(target, delChildren);
    for (const mesh of skins) remapSkin(mesh, target, deleted);
    const parent = target.parent || S.holder;
    if (!delChildren) for (const child of target.children.slice()) parent.attach(child);
    parent.remove(target);
    for (const k of BONE_KEYS) if (deleted.has(S.rig.map[k])) delete S.rig.map[k];
    if (deleted.size) { S.rig.collect(); S.rig.saveRest(); buildMarkers(); }
    manualSel = null;
    refreshMap(); refreshManual();
    if (typeof historyDelete === 'function') historyDelete(manualUndoData);
    toast('Dihapus: ' + objName(target) + '. Bisa diurungkan dari tab Struktur.');
  }
  function undoManual() {
    const u = manualUndoData;
    if (!u || !S.holder) return;
    S.rig.reset();
    for (const s of u.skins) {
      s.mesh.skeleton.bones = s.bones.slice(); s.mesh.skeleton.boneInverses = s.inverses.slice();
      const attr = s.mesh.geometry.attributes.skinIndex;
      if (attr && s.index) { attr.array.set(s.index); attr.needsUpdate = true; }
      if (s.mesh.skeleton.update) s.mesh.skeleton.update();
    }
    u.parent.add(u.target);
    u.target.position.copy(u.pos); u.target.quaternion.copy(u.quat); u.target.scale.copy(u.scale);
    if (!u.delChildren) for (const c of u.children) { u.target.add(c.obj); c.obj.position.copy(c.pos); c.obj.quaternion.copy(c.quat); c.obj.scale.copy(c.scale); }
    S.rig.map = Object.assign({}, u.map);
    S.rig.collect(); S.rig.saveRest(); buildMarkers();
    manualSel = u.target; manualUndoData = null; S.holder.updateMatrixWorld(true);
    refreshMap(); refreshManual();
    toast('Hapus diurungkan: ' + objName(u.target));
  }
  function startManualPick() {
    if (!S.holder) { toast('Belum ada model.'); return; }
    S.pickKey = null; S.pickManual = true;
    $('#bannerText').textContent = 'Ketuk tulang atau mesh manual yang mau dipilih';
    banner.classList.remove('hidden'); syncMarkers(); setSheet(false);
  }
  function pickManualAt() {
    let found = null;
    const hr = rigView.visible ? ray.intersectObjects(rigView.children, false) : [];
    const hm = hr.length ? hr : ray.intersectObjects(mk.children, false);
    if (hm.length) found = hm[0].object.userData.bone;
    else if (S.holder) {
      const hs = ray.intersectObject(S.holder, true).filter(h => h.object.isMesh);
      if (hs.length) found = hs[0].object.userData.manual ? hs[0].object : nearestBone(hs[0].point);
    }
    if (!found) { toast('Tidak ada tulang/mesh di titik itu. Coba ketuk lagi.'); return; }
    manualSel = found; endPick(); setSheet(true); showTab('struktur'); refreshManual();
    toast('Terpilih: ' + objName(found) + ' (' + objType(found) + ')');
  }
  /* ---------- Editor posisi: seret di layar + slider awam ---------- */
  let editAxis = 'free', editStep = 1, editUndoData = null, dragGesture = null;
  const editHandle = new THREE.Mesh(new THREE.SphereGeometry(0.035, 16, 12), new THREE.MeshBasicMaterial({ color: 0xF2C14E, depthTest: false, transparent: true, opacity: 0.95 }));
  editHandle.renderOrder = 12; editHandle.visible = false; scene.add(editHandle);
  function updateEditHandle() {
    if (!manualSel || !inHolder(manualSel)) { editHandle.visible = false; return; }
    editHandle.visible = true; manualSel.getWorldPosition(editHandle.position);
  }
  function axisText(axis, v) {
    if (v === 0) return 'sejajar tempat nempelnya';
    if (axis === 'x') return Math.abs(v) + ' cm ke ' + (v > 0 ? 'kanan' : 'kiri');
    if (axis === 'y') return Math.abs(v) + ' cm di ' + (v > 0 ? 'atas' : 'bawah') + ' tempat nempelnya';
    return Math.abs(v) + ' cm di ' + (v > 0 ? 'depan' : 'belakang') + ' tempat nempelnya';
  }
  function editOffsetCm() {
    if (!manualSel || !manualSel.parent || !S.holder) return { x: 0, y: 0, z: 0 };
    S.holder.updateMatrixWorld(true);
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    manualSel.getWorldPosition(a); manualSel.parent.getWorldPosition(b);
    return { x: Math.round((a.x - b.x) * 100), y: Math.round((a.y - b.y) * 100), z: Math.round((a.z - b.z) * 100) };
  }
  function syncEditSliders() {
    const o = editOffsetCm();
    [['x', 'editX', 'editXOut'], ['y', 'editY', 'editYOut'], ['z', 'editZ', 'editZOut']].forEach(([axis, id, out]) => {
      const el = manualEl(id), oEl = manualEl(out);
      if (el) el.value = Math.max(-150, Math.min(150, o[axis]));
      if (oEl) oEl.textContent = manualSel ? axisText(axis, o[axis]) : 'pilih dulu';
    });
  }
  function prepareEditPose() {
    if (!S.rig) return;
    if (S.apose) setApose(false);
    S.test = null; stopAnimasi(); S.rig.reset();
    if (S.holder) S.holder.updateMatrixWorld(true);
  }
  function ensureEditSnapshot() {
    if (!manualSel || (editUndoData && editUndoData.obj === manualSel)) return;
    if (S.holder) S.holder.updateMatrixWorld(true);
    editUndoData = {
      obj: manualSel,
      pos: manualSel.position.clone(), quat: manualSel.quaternion.clone(), scale: manualSel.scale.clone(),
      skins: collectSkins().map(m => ({ mesh: m, bones: m.skeleton.bones.slice(), inverses: m.skeleton.boneInverses.slice(), worlds: m.skeleton.bones.map(b => b.matrixWorld.clone()) }))
    };
    const b = manualEl('editUndoPos'); if (b) b.disabled = false;
  }
  function isSelfOrDescendant(obj, ancestor) { for (let p = obj; p; p = p.parent) if (p === ancestor) return true; return false; }
  function updateEditSkeletonInverses(obj) {
    const snap = editUndoData; if (!snap) return;
    for (const s of snap.skins) {
      const skel = s.mesh.skeleton; let changed = false;
      skel.bones.forEach((bone, i) => {
        const oldIndex = s.bones.indexOf(bone);
        if (oldIndex >= 0 && isSelfOrDescendant(bone, obj)) {
          skel.boneInverses[i] = new THREE.Matrix4().copy(bone.matrixWorld).invert().multiply(s.worlds[oldIndex]).multiply(s.inverses[oldIndex]);
          changed = true;
        }
      });
      if (changed && skel.update) skel.update();
    }
  }
  function moveSelectedToWorld(desired) {
    if (!manualSel || !manualSel.parent || !S.holder) return;
    historyBeforeMove(manualSel);
    ensureEditSnapshot();
    S.holder.updateMatrixWorld(true);
    manualSel.position.copy(manualSel.parent.worldToLocal(desired.clone()));
    S.holder.updateMatrixWorld(true);
    updateEditSkeletonInverses(manualSel);
    if (manualSel.isBone && S.rig) S.rig.saveRest();
    syncEditSliders(); updateEditHandle(); historyAfterMove(manualSel);
  }
  function moveSelectedBySlider() {
    if (!manualSel || !manualSel.parent) { toast('Pilih dulu tulang atau bendanya.'); return; }
    prepareEditPose();
    const p = new THREE.Vector3(); manualSel.parent.getWorldPosition(p);
    p.x += +manualEl('editX').value / 100;
    p.y += +manualEl('editY').value / 100;
    p.z += +manualEl('editZ').value / 100;
    moveSelectedToWorld(p);
  }
  function undoEditPos() {
    const u = editUndoData;
    if (!u || !S.holder) return;
    prepareEditPose();
    u.obj.position.copy(u.pos); u.obj.quaternion.copy(u.quat); u.obj.scale.copy(u.scale);
    for (const s of u.skins) {
      s.mesh.skeleton.boneInverses = s.inverses.slice();
      if (s.mesh.skeleton.update) s.mesh.skeleton.update();
    }
    S.holder.updateMatrixWorld(true);
    if (u.obj.isBone && S.rig) S.rig.saveRest();
    manualSel = u.obj; editUndoData = null;
    refreshManual();
    toast('Posisi dibalikkan: ' + objName(u.obj));
  }
  function dragBannerText() {
    if (editAxis === 'x') return 'Seret ke kiri atau kanan. Tap Selesai kalau sudah pas.';
    if (editAxis === 'y') return 'Seret ke atas atau bawah. Tap Selesai kalau sudah pas.';
    if (editAxis === 'z') return 'Seret ke atas untuk maju, ke bawah untuk mundur. Tap Selesai kalau sudah pas.';
    return 'Seret jarimu, titik emas mengikuti. Tap Selesai kalau sudah pas.';
  }
  function startManualDrag() {
    if (!manualSel) { toast('Pilih dulu tulang atau bendanya.'); return; }
    prepareEditPose();
    S.pickKey = null; S.pickManual = false; S.dragManual = true;
    controls.enabled = false; controls.autoRotate = false; $('#bTurn').classList.remove('on');
    $('#bannerText').textContent = dragBannerText();
    $('#bannerCancel').textContent = 'Selesai';
    banner.classList.remove('hidden'); syncMarkers(); updateEditHandle(); refreshManual(); setSheet(false);
  }
  function stopManualDrag() { endPick(); setSheet(true); showTab('struktur'); refreshManual(); }
  function wireEditor() {
    const card = manualEl('editCard'); if (!card) return;
    manualEl('editTarget').onchange = e => { manualSel = +e.target.value >= 0 ? targetObjs[+e.target.value] : null; refreshManual(); };
    manualEl('editPick3D').onclick = startManualPick;
    manualEl('editDrag').onclick = () => { if (S.dragManual) stopManualDrag(); else startManualDrag(); };
    const axisBox = manualEl('editAxis');
    axisBox.addEventListener('click', e => {
      const b = e.target.closest('[data-axis]'); if (!b) return;
      editAxis = b.dataset.axis;
      axisBox.querySelectorAll('[data-axis]').forEach(x => x.classList.toggle('on', x === b));
      if (S.dragManual) $('#bannerText').textContent = dragBannerText();
    });
    ['editX', 'editY', 'editZ'].forEach(id => { manualEl(id).oninput = moveSelectedBySlider; });
    card.querySelectorAll('[data-nudge]').forEach(b => {
      b.onclick = () => {
        if (!manualSel) { toast('Pilih dulu tulang atau bendanya.'); return; }
        const id = b.dataset.nudge === 'x' ? 'editX' : b.dataset.nudge === 'y' ? 'editY' : 'editZ';
        const el = manualEl(id);
        el.value = Math.max(-150, Math.min(150, +el.value + (+b.dataset.dir) * editStep));
        moveSelectedBySlider();
      };
    });
    manualEl('editStep').onclick = () => {
      editStep = editStep === 1 ? 5 : 1;
      manualEl('editStep').textContent = 'Tombol − / + : ' + editStep + ' cm';
    };
    manualEl('editUndoPos').onclick = undoEditPos;
    dom.addEventListener('pointerdown', e => {
      if (!S.dragManual || !manualSel) return;
      prepareEditPose();
      const p = new THREE.Vector3(); manualSel.getWorldPosition(p);
      dragGesture = { id: e.pointerId, x: e.clientX, y: e.clientY, start: p };
      if (dom.setPointerCapture) { try { dom.setPointerCapture(e.pointerId); } catch (err) {} }
    });
    dom.addEventListener('pointermove', e => {
      if (!S.dragManual || !dragGesture || e.pointerId !== dragGesture.id || !manualSel) return;
      const dx = e.clientX - dragGesture.x, dy = e.clientY - dragGesture.y;
      const scale = 2 * camera.position.distanceTo(dragGesture.start) * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / Math.max(dom.clientHeight, 1);
      const desired = dragGesture.start.clone();
      if (editAxis === 'free') {
        const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
        const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
        desired.addScaledVector(right, dx * scale).addScaledVector(up, -dy * scale);
      } else if (editAxis === 'x') desired.x += dx * scale;
      else if (editAxis === 'y') desired.y += -dy * scale;
      else desired.z += -dy * scale;
      moveSelectedToWorld(desired);
    });
    const endGesture = e => { if (dragGesture && e.pointerId === dragGesture.id) dragGesture = null; };
    dom.addEventListener('pointerup', endGesture);
    dom.addEventListener('pointercancel', endGesture);
  }
  wireEditor();
  /* ---------- Tampilan rig premium: garis tulang, label, pratinjau, anti-menumpuk ---------- */
  let rigViewMode = 'bones', lastRigViewMode = 'bones', rigLinesOn = true, rigSegments = [], rigJoints = [];
  const rigView = new THREE.Group(); rigView.renderOrder = 9; scene.add(rigView);
  const rigSegGeo = new THREE.CylinderGeometry(0.35, 1, 1, 10, 1, true);
  const rigJointGeo = new THREE.SphereGeometry(1, 14, 10);
  const matRigOrig = new THREE.MeshBasicMaterial({ color: 0x38bdf8, depthTest: false, transparent: true, opacity: 0.88 });
  const matRigManual = new THREE.MeshBasicMaterial({ color: 0xF2C14E, depthTest: false, transparent: true, opacity: 0.95 });
  const matRigSel = new THREE.MeshBasicMaterial({ color: 0xff4d4d, depthTest: false, transparent: true, opacity: 0.98 });
  const rigA = new THREE.Vector3(), rigB = new THREE.Vector3(), rigDir = new THREE.Vector3(), rigMid = new THREE.Vector3(), rigY = new THREE.Vector3(0, 1, 0);
  const boneLabel = $('#boneLabel'), labelVec = new THREE.Vector3();
  const previewGroup = new THREE.Group(); previewGroup.visible = false; scene.add(previewGroup);
  const previewBall = new THREE.Mesh(new THREE.SphereGeometry(0.03, 18, 12), new THREE.MeshBasicMaterial({ color: 0x7CFC98, depthTest: false, transparent: true, opacity: 0.75 }));
  const previewLine = new THREE.Mesh(rigSegGeo, new THREE.MeshBasicMaterial({ color: 0x7CFC98, depthTest: false, transparent: true, opacity: 0.8 }));
  previewBall.renderOrder = 13; previewLine.renderOrder = 12;
  previewGroup.add(previewLine); previewGroup.add(previewBall);
  function orientRigCylinder(mesh, a, b, radius) {
    rigDir.subVectors(b, a);
    const len = rigDir.length();
    mesh.visible = len > 0.00001;
    if (!mesh.visible) return;
    rigMid.addVectors(a, b).multiplyScalar(0.5);
    mesh.position.copy(rigMid);
    mesh.quaternion.setFromUnitVectors(rigY, rigDir.normalize());
    mesh.scale.set(radius, len, radius);
  }
  function rigMaterial(bone) { return bone === manualSel ? matRigSel : bone.userData.manual ? matRigManual : matRigOrig; }
  function buildRigView() {
    rigView.clear(); rigSegments = []; rigJoints = [];
    if (!S.rig) return;
    const hasBoneChild = new Set();
    for (const b of S.rig.bones) if (b.parent && b.parent.isBone) hasBoneChild.add(b.parent);
    for (const bone of S.rig.bones) {
      const joint = new THREE.Mesh(rigJointGeo, rigMaterial(bone));
      joint.renderOrder = 10; joint.userData.bone = bone;
      rigView.add(joint); rigJoints.push({ mesh: joint, bone });
      if (bone.parent && bone.parent.isBone) {
        const seg = new THREE.Mesh(rigSegGeo, rigMaterial(bone));
        seg.renderOrder = 9; seg.userData.bone = bone;
        rigView.add(seg); rigSegments.push({ mesh: seg, parent: bone.parent, bone, stubFrom: null });
        if (!hasBoneChild.has(bone)) {
          const stub = new THREE.Mesh(rigSegGeo, rigMaterial(bone));
          stub.renderOrder = 9; stub.userData.bone = bone;
          rigView.add(stub); rigSegments.push({ mesh: stub, parent: bone, bone, stubFrom: bone.parent });
        }
      }
    }
    updateRigView();
  }
  function updateRigView() {
    rigView.visible = rigLinesOn && rigViewMode !== 'off' && !!S.rig;
    if (!rigView.visible) return;
    for (const j of rigJoints) {
      j.mesh.visible = rigViewMode === 'bones';
      j.bone.getWorldPosition(j.mesh.position);
      const r = j.bone === manualSel ? 0.03 : 0.018;
      j.mesh.scale.set(r, r, r);
      j.mesh.material = rigMaterial(j.bone);
    }
    for (const s of rigSegments) {
      s.parent.getWorldPosition(rigA);
      if (s.stubFrom) {
        s.stubFrom.getWorldPosition(rigB);
        rigDir.subVectors(rigA, rigB);
        if (rigDir.lengthSq() < 0.000001) rigDir.set(0, 1, 0);
        rigB.copy(rigA).addScaledVector(rigDir.normalize(), 0.055);
      } else s.bone.getWorldPosition(rigB);
      const sel = s.bone === manualSel || s.parent === manualSel;
      s.mesh.material = sel ? matRigSel : rigMaterial(s.bone);
      orientRigCylinder(s.mesh, rigA, rigB, sel ? 0.011 : s.bone.userData.manual ? 0.009 : 0.007);
    }
  }
  function updateBoneLabel() {
    if (!boneLabel) return;
    if (!manualSel || !inHolder(manualSel) || !rigLinesOn || rigViewMode === 'off') { boneLabel.classList.add('hidden'); return; }
    manualSel.getWorldPosition(labelVec); labelVec.project(camera);
    if (labelVec.z > 1 || labelVec.z < -1) { boneLabel.classList.add('hidden'); return; }
    boneLabel.textContent = objName(manualSel);
    boneLabel.style.left = ((labelVec.x * 0.5 + 0.5) * 100) + '%';
    boneLabel.style.top = ((-labelVec.y * 0.5 + 0.5) * 100) + '%';
    boneLabel.classList.remove('hidden');
  }
  function placeAtWorldPoint(obj, parent, worldPos) {
    parent.updateWorldMatrix(true, false);
    obj.position.copy(parent.worldToLocal(worldPos.clone()));
  }
  function candidateAddWorld(parent, offset) {
    parent.updateWorldMatrix(true, false);
    const parentPos = new THREE.Vector3(); parent.getWorldPosition(parentPos);
    const desired = parentPos.clone().add(offset);
    const smartEl = manualEl('smartPlace');
    if ((smartEl && !smartEl.checked) || !S.rig) return { pos: desired, moved: false };
    const joints = S.rig.bones.map(b => { const p = new THREE.Vector3(); b.getWorldPosition(p); return p; });
    const nearest = p => joints.reduce((m, j) => Math.min(m, p.distanceTo(j)), Infinity);
    if (nearest(desired) >= 0.045) return { pos: desired, moved: false };
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
    const front = new THREE.Vector3(); camera.getWorldDirection(front); front.y = 0;
    if (front.lengthSq() < 0.0001) front.set(0, 0, -1); else front.normalize();
    const base = offset.lengthSq() > 0.0001 ? offset.clone().normalize() : right.clone();
    const dirs = [right, right.clone().negate(), base, front.clone().negate(), front, new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0), new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1)];
    let best = null, bestScore = -1;
    for (const d of dirs) for (const dist of [0.07, 0.09, 0.11, 0.14, 0.17]) {
      const p = parentPos.clone().addScaledVector(d, dist);
      const score = nearest(p);
      if (score > bestScore) { bestScore = score; best = p; }
    }
    return { pos: best || desired, moved: true };
  }
  function updateAddPreview() {
    const tab = manualEl('tab-struktur'), addPanel = manualEl('rigAddPanel');
    const addOpen = addPanel ? !addPanel.classList.contains('hidden') : (tab && !tab.classList.contains('hidden') && !sheet.classList.contains('hidden'));
    if (!S.holder || !S.rig || !addOpen) { previewGroup.visible = false; return; }
    const parent = manualParentObj && inHolder(manualParentObj) ? manualParentObj : S.holder;
    const cand = candidateAddWorld(parent, sliderOffset());
    const parentPos = new THREE.Vector3(); parent.getWorldPosition(parentPos);
    previewBall.position.copy(cand.pos);
    orientRigCylinder(previewLine, parentPos, cand.pos, 0.006);
    previewGroup.visible = true;
  }
  function updateAddPreviewVisibility() {
    const tab = manualEl('tab-struktur'), addPanel = manualEl('rigAddPanel');
    const show = S.holder && S.rig && (addPanel ? !addPanel.classList.contains('hidden') : (tab && !tab.classList.contains('hidden') && !sheet.classList.contains('hidden')));
    if (!show) previewGroup.visible = false;
    else if (!previewGroup.visible) updateAddPreview();
  }
  function wireRigView() {
    const box = manualEl('rigViewMode');
    function syncRigToggleUI() {
      document.querySelectorAll('.rigToggleBtn').forEach(t => {
        t.textContent = rigLinesOn ? '🦴 Garis Rangka: ON' : '🦴 Garis Rangka: OFF';
        t.classList.toggle('on', rigLinesOn);
        t.setAttribute('aria-pressed', String(rigLinesOn));
      });
      const m = manualEl('rigModeBtn');
      if (m) m.textContent = 'Mode: ' + (lastRigViewMode === 'lines' ? 'Hanya Garis' : 'Garis + Titik');
      if (box) box.querySelectorAll('[data-rigview]').forEach(x => x.classList.toggle('on', x.dataset.rigview === (!rigLinesOn ? 'off' : rigViewMode)));
    }
    function applyRigView() { syncRigToggleUI(); syncMarkers(); updateRigView(); updateBoneLabel(); }
    document.querySelectorAll('.rigToggleBtn').forEach(t => {
      t.onclick = () => {
        rigLinesOn = !rigLinesOn;
        if (rigLinesOn && rigViewMode === 'off') rigViewMode = lastRigViewMode;
        if (!rigLinesOn && rigViewMode !== 'off') lastRigViewMode = rigViewMode;
        applyRigView();
      };
    });
    const modeBtn = manualEl('rigModeBtn');
    if (modeBtn) modeBtn.onclick = () => {
      rigViewMode = lastRigViewMode === 'lines' ? 'bones' : 'lines';
      lastRigViewMode = rigViewMode; rigLinesOn = true;
      applyRigView();
    };
    if (box) box.addEventListener('click', e => {
      const b = e.target.closest('[data-rigview]'); if (!b) return;
      rigViewMode = b.dataset.rigview;
      if (rigViewMode === 'off') rigLinesOn = false;
      else { rigLinesOn = true; lastRigViewMode = rigViewMode; }
      applyRigView();
    });
    syncRigToggleUI();
    ['manualParent', 'manualX', 'manualY', 'manualZ', 'smartPlace'].forEach(id => {
      const el = manualEl(id);
      if (el) { el.addEventListener('input', updateAddPreview); el.addEventListener('change', updateAddPreview); }
    });
    const modeBox = manualEl('manualMode');
    if (modeBox) modeBox.addEventListener('click', updateAddPreview);
  }
  wireRigView();
  function wireManual() {
    const modeBox = manualEl('manualMode'); if (!modeBox) return;
    modeBox.addEventListener('click', e => {
      const b = e.target.closest('[data-mode]'); if (!b) return;
      manualMode = b.dataset.mode;
      modeBox.querySelectorAll('[data-mode]').forEach(x => x.classList.toggle('on', x === b));
      refreshManual();
    });
    const dirBox = manualEl('chainDir');
    if (dirBox) dirBox.addEventListener('click', e => {
      const b = e.target.closest('[data-dir]'); if (!b) return;
      chainDir = b.dataset.dir;
      dirBox.querySelectorAll('[data-dir]').forEach(x => x.classList.toggle('on', x === b));
    });
    const shapeBox = manualEl('meshShape');
    if (shapeBox) shapeBox.addEventListener('click', e => {
      const b = e.target.closest('[data-shape]'); if (!b) return;
      meshShape = b.dataset.shape;
      shapeBox.querySelectorAll('[data-shape]').forEach(x => x.classList.toggle('on', x === b));
    });
    const bindRange = (id, out) => { const el = manualEl(id), o = manualEl(out); if (el && o) el.oninput = () => { o.textContent = el.value + ' cm'; }; };
    bindRange('manualX', 'manualXOut'); bindRange('manualY', 'manualYOut'); bindRange('manualZ', 'manualZOut');
    bindRange('chainLen', 'chainLenOut'); bindRange('meshSize', 'meshSizeOut');
    manualEl('chainMinus').onclick = () => { chainCount = Math.max(2, chainCount - 1); manualEl('chainCountOut').textContent = chainCount + ' segmen'; };
    manualEl('chainPlus').onclick = () => { chainCount = Math.min(6, chainCount + 1); manualEl('chainCountOut').textContent = chainCount + ' segmen'; };
    manualEl('manualOffsetReset').onclick = () => {
      [['manualX', 'manualXOut'], ['manualY', 'manualYOut'], ['manualZ', 'manualZOut']].forEach(([id, out]) => { manualEl(id).value = 0; manualEl(out).textContent = '0 cm'; });
    };
    manualEl('manualParent').onchange = e => { manualParentObj = e.target.value === 'root' ? S.holder : (S.rig ? S.rig.bones[+e.target.value] : null); };
    manualEl('manualTarget').onchange = e => { manualSel = +e.target.value >= 0 ? targetObjs[+e.target.value] : null; refreshManual(); };
    manualEl('manualList').addEventListener('click', e => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const obj = manualObjects().find(o => o.uuid === b.dataset.id); if (!obj) return;
      manualSel = obj;
      if (b.dataset.act === 'del') deleteManual(); else refreshManual();
    });
    manualEl('manualAdd').onclick = addManual;
    manualEl('manualDelete').onclick = deleteManual;
    manualEl('manualUndo').onclick = undoManual;
    manualEl('manualPick3D').onclick = startManualPick;
  }
  wireManual(); refreshManual();

  /* ---------- Edit Mode mobile: sentuh titik, menu bawah, panel tambah/hapus ---------- */
  let editMode = false, editGesture = null;
  const editPointers = new Set();
  const editModeBtn = manualEl('editModeBtn'), editModeHint = manualEl('editModeHint'), rigActionBar = manualEl('rigActionBar');
  function moveSectionToPanel(headingText, nextText, bodyId) {
    const body = manualEl(bodyId); if (!body || body.children.length) return;
    const heading = [...document.querySelectorAll('#tab-struktur .sect')].find(el => el.textContent.includes(headingText));
    if (!heading) return;
    let n = heading;
    while (n && !(n !== heading && n.classList && n.classList.contains('sect') && n.textContent.includes(nextText))) {
      const next = n.nextElementSibling; body.appendChild(n); n = next;
    }
  }
  function setupEditPanels() {
    if (!rigActionBar || rigActionBar.dataset.ready) return;
    rigActionBar.dataset.ready = '1';
    moveSectionToPanel('Tambah Struktur Baru', 'Hapus yang Dipilih', 'rigAddBody');
    moveSectionToPanel('Hapus yang Dipilih', 'Struktur Buatanmu', 'rigDeleteBody');
    const addBody = manualEl('rigAddBody');
    if (addBody) {
      const h = [...addBody.querySelectorAll('.hint')].find(el => el.textContent.includes('Buat dulu'));
      if (h) h.textContent = 'Titik hijau adalah pratinjau sebelum ditambah. Setelah jadi, langsung terpilih dan bisa diseret.';
    }
    const card = manualEl('editCard'), moveBody = manualEl('rigMoveBody');
    if (card && moveBody && !moveBody.children.length) {
      const hideEl = el => { if (el) el.classList.add('hidden'); };
      hideEl(manualEl('editTarget') && manualEl('editTarget').closest('.field'));
      hideEl(manualEl('editPick3D') && manualEl('editPick3D').parentElement);
      hideEl(manualEl('editInfo'));
      hideEl(card.querySelector('.rigToggleBtn'));
      const rv = manualEl('rigViewMode');
      if (rv) { hideEl(rv.previousElementSibling); hideEl(rv); hideEl(rv.nextElementSibling); }
      card.querySelectorAll('.sect').forEach(s => {
        if (s.textContent.startsWith('1.')) hideEl(s);
        if (s.textContent.startsWith('2.')) s.textContent = 'Geser Tepat Pakai Slider';
      });
      const easy = [...card.querySelectorAll('.hint')].find(el => el.textContent.includes('Paling gampang'));
      if (easy) easy.textContent = 'Seret titik merah langsung di layar, atau pakai slider ini untuk geser pelan dan tepat.';
      moveBody.appendChild(card);
    }
  }
  setupEditPanels();
  function syncActionBar() {
    if (!rigActionBar) return;
    const info = manualEl('rigActionInfo'); if (info) info.classList.add('hidden');
    const show = editMode && manualSel && inHolder(manualSel);
    rigActionBar.classList.toggle('hidden', !show);
    if (!show) return;
    manualEl('rigActionName').textContent = objName(manualSel);
  }
  function closeRigPanels(showAction = true) {
    ['rigMovePanel', 'rigAddPanel', 'rigMapPanel', 'rigDeletePanel'].forEach(id => { const p = manualEl(id); if (p) p.classList.add('hidden'); });
    if (showAction) syncActionBar(); else if (rigActionBar) rigActionBar.classList.add('hidden');
    updateAddPreviewVisibility();
  }
  function openRigPanel(id) {
    closeRigPanels(false);
    const p = manualEl(id);
    if (p) { p.classList.remove('hidden'); p.classList.remove('collapsed'); p.scrollTop = 0; }
    updateAddPreview();
  }
  function enterEditMode() {
    if (!S.rig || !S.rig.bones.length) { toast('Model ini tidak punya tulang untuk diedit.'); return; }
    editMode = true; endPick(); prepareEditPose(); setSheet(false);
    const t = document.querySelector('.rigToggleBtn');
    if (t && t.textContent.includes('OFF')) t.click();
    const bonesBtn = document.querySelector('#rigViewMode [data-rigview="bones"]');
    if (bonesBtn && !bonesBtn.classList.contains('on')) bonesBtn.click();
    if (editModeBtn) { const lb = manualEl('editModeLabel'); if (lb) lb.textContent = 'Selesai Edit'; editModeBtn.classList.add('on'); editModeBtn.setAttribute('aria-pressed', 'true'); }
    if (editModeHint) editModeHint.classList.remove('hidden');
    const hb = manualEl('rigHistoryBar'); if (hb) hb.classList.remove('hidden'); syncHistoryButtons();
    closeRigPanels(true); refreshManual();
  }
  function exitEditMode(clearSel = true) {
    editMode = false; editGesture = null; editPointers.clear(); controls.enabled = true;
    if (clearSel) manualSel = null;
    if (editModeBtn) { const lb = manualEl('editModeLabel'); if (lb) lb.textContent = 'Edit Rangka'; editModeBtn.classList.remove('on'); editModeBtn.setAttribute('aria-pressed', 'false'); }
    if (editModeHint) editModeHint.classList.add('hidden');
    const hb = manualEl('rigHistoryBar'); if (hb) hb.classList.add('hidden');
    closeRigPanels(false);
    if (S.holder) refreshManual();
  }
  function editTargetAt(clientX, clientY) {
    if (!S.holder || !S.rig) return null;
    const r = dom.getBoundingClientRect();
    let best = null, bestD = 46;
    const v = new THREE.Vector3();
    const objs = S.rig.bones.concat(manualObjects().filter(o => o.isMesh));
    for (const o of objs) {
      o.getWorldPosition(v); v.project(camera);
      if (v.z > 1 || v.z < -1) continue;
      const x = r.left + (v.x * 0.5 + 0.5) * r.width, y = r.top + (-v.y * 0.5 + 0.5) * r.height;
      const d = Math.hypot(clientX - x, clientY - y);
      if (d < bestD) { bestD = d; best = o; }
    }
    if (best) return best;
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hr = rigView.visible ? ray.intersectObjects(rigView.children, false) : [];
    if (hr.length) return hr[0].object.userData.bone;
    const hs = ray.intersectObject(S.holder, true).filter(h => h.object.isMesh);
    if (hs.length) return hs[0].object.userData.manual ? hs[0].object : nearestBone(hs[0].point);
    return null;
  }
  /* ---------- Undo / Redo Edit Rangka: geser, tambah, hapus, ganti nama ---------- */
  let undoStack = [], redoStack = [], pendingMove = null, pendingMoveTimer = null, applyingHistory = false;
  const pushedDeleteSnapshots = new Set();
  function canUndoEdit() { try { return undoStack.length > 0 || !!pendingMove; } catch (e) { return false; } }
  function canRedoEdit() { try { return redoStack.length > 0; } catch (e) { return false; } }
  function syncHistoryButtons() {
    const u = manualEl('rigUndo'), r = manualEl('rigRedo');
    if (u) { u.disabled = !canUndoEdit(); u.title = undoStack.length ? 'Undo: ' + undoStack[undoStack.length - 1].label : 'Undo'; }
    if (r) { r.disabled = !canRedoEdit(); r.title = redoStack.length ? 'Redo: ' + redoStack[redoStack.length - 1].label : 'Redo'; }
    const mp = manualEl('rigMoveUndo');
    if (mp) { mp.disabled = !canUndoEdit(); mp.textContent = 'Undo Terakhir'; }
    const ep = manualEl('editUndoPos'); if (ep) ep.disabled = !canUndoEdit();
  }
  function clearEditHistory() {
    try {
      undoStack = []; redoStack = []; pendingMove = null;
      if (pendingMoveTimer) clearTimeout(pendingMoveTimer);
      pendingMoveTimer = null; pushedDeleteSnapshots.clear(); syncHistoryButtons();
    } catch (e) {}
  }
  function captureMoveState(obj) {
    return {
      obj, pos: obj.position.clone(), quat: obj.quaternion.clone(), scale: obj.scale.clone(),
      skins: collectSkins().map(m => ({ mesh: m, inverses: m.skeleton.boneInverses.slice() }))
    };
  }
  function applyMoveState(state) {
    prepareEditPose();
    state.obj.position.copy(state.pos); state.obj.quaternion.copy(state.quat); state.obj.scale.copy(state.scale);
    for (const s of state.skins) {
      s.mesh.skeleton.boneInverses = s.inverses.slice();
      if (s.mesh.skeleton.update) s.mesh.skeleton.update();
    }
    S.holder.updateMatrixWorld(true);
    if (state.obj.isBone && S.rig) S.rig.saveRest();
    manualSel = state.obj; editUndoData = null; manualUndoData = null;
  }
  function commitMoveHistory() {
    if (!pendingMove) return;
    if (pendingMoveTimer) clearTimeout(pendingMoveTimer);
    pendingMoveTimer = null;
    const p = pendingMove; pendingMove = null;
    if (!p.after || (p.before.pos.distanceToSquared(p.after.pos) < 1e-12 && p.before.quat.equals(p.after.quat))) { syncHistoryButtons(); return; }
    undoStack.push({
      label: 'Geser ' + objName(p.obj), selBefore: p.obj, selAfter: p.obj,
      undo: () => applyMoveState(p.before), redo: () => applyMoveState(p.after)
    });
    if (undoStack.length > 40) undoStack.shift();
    redoStack = []; syncHistoryButtons();
  }
  function historyBeforeMove(obj) {
    if (applyingHistory || !obj) return;
    if (pendingMove && pendingMove.obj !== obj) commitMoveHistory();
    if (!pendingMove) pendingMove = { obj, before: captureMoveState(obj), after: null };
  }
  function historyAfterMove(obj) {
    if (applyingHistory || !pendingMove || pendingMove.obj !== obj) return;
    pendingMove.after = captureMoveState(obj);
    if (pendingMoveTimer) clearTimeout(pendingMoveTimer);
    pendingMoveTimer = setTimeout(commitMoveHistory, 800);
    syncHistoryButtons();
  }
  function pushHistory(entry) {
    commitMoveHistory();
    undoStack.push(entry);
    if (undoStack.length > 40) undoStack.shift();
    redoStack = []; syncHistoryButtons();
  }
  function historyAdd(beforeSel, beforeObjs, beforeParent) {
    const afterObjs = manualObjects();
    const roots = afterObjs.filter(o => !beforeObjs.has(o) && !(o.parent && afterObjs.includes(o.parent) && !beforeObjs.has(o.parent)));
    if (!roots.length) return;
    const items = roots.map(o => ({ obj: o, parent: o.parent, pos: o.position.clone(), quat: o.quaternion.clone(), scale: o.scale.clone() }));
    const created = manualSel, afterParent = manualParentObj;
    pushHistory({
      label: 'Tambah ' + objName(created), selBefore: beforeSel, selAfter: created,
      undo: () => {
        prepareEditPose();
        items.forEach(it => { if (it.obj.parent) it.obj.parent.remove(it.obj); });
        manualParentObj = beforeParent && inHolder(beforeParent) ? beforeParent : S.holder;
        if (S.rig) { S.rig.collect(); S.rig.saveRest(); buildMarkers(); }
        manualUndoData = null;
      },
      redo: () => {
        prepareEditPose();
        items.forEach(it => {
          it.parent.add(it.obj);
          it.obj.position.copy(it.pos); it.obj.quaternion.copy(it.quat); it.obj.scale.copy(it.scale);
        });
        manualParentObj = afterParent;
        if (S.rig) { S.rig.collect(); S.rig.saveRest(); buildMarkers(); }
        manualUndoData = null;
      }
    });
  }
  function applyDeleteSnapshot(u) {
    prepareEditPose();
    const deleted = deletedBonesOf(u.target, u.delChildren);
    collectSkins().forEach(mesh => remapSkin(mesh, u.target, deleted));
    const parent = u.target.parent || u.parent || S.holder;
    if (!u.delChildren) for (const child of u.target.children.slice()) parent.attach(child);
    parent.remove(u.target);
    for (const k of BONE_KEYS) if (deleted.has(S.rig.map[k])) delete S.rig.map[k];
    if (deleted.size) { S.rig.collect(); S.rig.saveRest(); buildMarkers(); }
    manualUndoData = u;
  }
  function applyRestoreSnapshot(u) {
    prepareEditPose();
    for (const s of u.skins) {
      s.mesh.skeleton.bones = s.bones.slice(); s.mesh.skeleton.boneInverses = s.inverses.slice();
      const attr = s.mesh.geometry.attributes.skinIndex;
      if (attr && s.index) { attr.array.set(s.index); attr.needsUpdate = true; }
      if (s.mesh.skeleton.update) s.mesh.skeleton.update();
    }
    u.parent.add(u.target);
    u.target.position.copy(u.pos); u.target.quaternion.copy(u.quat); u.target.scale.copy(u.scale);
    if (!u.delChildren) for (const c of u.children) { u.target.add(c.obj); c.obj.position.copy(c.pos); c.obj.quaternion.copy(c.quat); c.obj.scale.copy(c.scale); }
    S.rig.map = Object.assign({}, u.map);
    S.rig.collect(); S.rig.saveRest(); buildMarkers();
    manualUndoData = null; S.holder.updateMatrixWorld(true);
  }
  function historyDelete(snapshot) {
    if (!snapshot || pushedDeleteSnapshots.has(snapshot)) return;
    pushedDeleteSnapshots.add(snapshot);
    pushHistory({
      label: 'Hapus ' + objName(snapshot.target), selBefore: snapshot.target, selAfter: null,
      undo: () => applyRestoreSnapshot(snapshot), redo: () => applyDeleteSnapshot(snapshot)
    });
  }
  function historyRename(obj, before, after) {
    if (!obj || before === after) return;
    pushHistory({
      label: 'Ganti nama ' + after, selBefore: obj, selAfter: obj,
      undo: () => { obj.name = before; manualUndoData = null; },
      redo: () => { obj.name = after; manualUndoData = null; }
    });
  }
  function finishHistory(entry, sel, verb) {
    const openPanel = ['rigMovePanel', 'rigAddPanel', 'rigMapPanel', 'rigDeletePanel'].find(id => { const p = manualEl(id); return p && !p.classList.contains('hidden'); });
    manualSel = sel && inHolder(sel) ? sel : null;
    editUndoData = null;
    refreshMap(); refreshManual(); closeRigPanels(true);
    if (openPanel && manualSel) { openRigPanel(openPanel); if (openPanel === 'rigMapPanel') renderMapPanel(); }
    syncHistoryButtons();
    toast(verb + ': ' + entry.label);
  }
  function undoHistory() {
    commitMoveHistory();
    const entry = undoStack.pop();
    if (!entry) { syncHistoryButtons(); return; }
    applyingHistory = true;
    try { entry.undo(); } finally { applyingHistory = false; }
    redoStack.push(entry);
    finishHistory(entry, entry.selBefore, 'Undo');
  }
  function redoHistory() {
    commitMoveHistory();
    const entry = redoStack.pop();
    if (!entry) { syncHistoryButtons(); return; }
    applyingHistory = true;
    try { entry.redo(); } finally { applyingHistory = false; }
    undoStack.push(entry);
    finishHistory(entry, entry.selAfter, 'Redo');
  }
  /* ---------- Petakan tulang terpilih langsung dari titiknya ---------- */
  function renderMapPanel() {
    const grid = manualEl('rigMapGrid'), note = manualEl('rigMapNote'), title = manualEl('rigMapName');
    if (!grid || !S.rig) return;
    if (title) title.textContent = manualSel ? objName(manualSel) : '';
    const can = !!(manualSel && manualSel.isBone);
    if (note) note.textContent = !manualSel ? 'Pilih titik dulu.' : !can ? 'Mesh tidak bisa dipetakan. Pilih tulangnya.' : 'Tap sendi untuk memetakan tulang ini. Tap lagi untuk melepas.';
    grid.innerHTML = BONE_KEYS.map(k => {
      const cur = S.rig.map[k], on = cur === manualSel;
      return `<button class="btn mapChip${on ? ' on' : ''}${cur ? '' : ' empty'}" data-map-key="${k}" ${can ? '' : 'disabled'}><b>${esc(BONE_LABELS[k])}</b><span>${cur ? esc(objName(cur)) : 'kosong'}</span></button>`;
    }).join('');
  }
  function assignMapKey(key) {
    if (!manualSel || !manualSel.isBone || !S.rig) return;
    const before = Object.assign({}, S.rig.map);
    const was = S.rig.map[key] === manualSel;
    if (was) delete S.rig.map[key]; else S.rig.setBone(key, manualSel);
    const after = Object.assign({}, S.rig.map), sel = manualSel;
    pushHistory({
      label: (was ? 'Lepas pemetaan ' : 'Petakan ') + BONE_LABELS[key], selBefore: sel, selAfter: sel,
      undo: () => { S.rig.map = Object.assign({}, before); manualUndoData = null; },
      redo: () => { S.rig.map = Object.assign({}, after); manualUndoData = null; }
    });
    refreshMap(); refreshManual(); renderMapPanel(); syncActionBar();
    toast(was ? 'Pemetaan ' + BONE_LABELS[key] + ' dilepas.' : BONE_LABELS[key] + ' → ' + objName(sel));
  }
  function syncMoveAxis() {
    document.querySelectorAll('[data-move-axis]').forEach(b => b.classList.toggle('on', b.dataset.moveAxis === editAxis));
    const box = manualEl('editAxis');
    if (box) box.querySelectorAll('[data-axis]').forEach(b => b.classList.toggle('on', b.dataset.axis === editAxis));
  }
  rigTools = createRigTools({
    S, scene, gltfLoader, animator, presets: PRESET_ANIMASI, BONE_LABELS, esc,
    toast, showLoading, hideLoading, prepareEditPose, refreshMap, refreshManual,
    buildMarkers, attachProps, detachProps, stopAnimasi, setApose,
    pushHistory, undoHistory, redoHistory,
    historyTop: () => undoStack[undoStack.length - 1],
    manualObjects, inHolder,
    getManualSel: () => manualSel,
    setManualSel: v => { manualSel = v; },
    getManualParent: () => manualParentObj,
    setManualParent: v => { manualParentObj = v; }
  });

  if (editModeBtn) {
    editModeBtn.onclick = () => { if (editMode) exitEditMode(); else enterEditMode(); };
    const rigUndoBtn = manualEl('rigUndo'), rigRedoBtn = manualEl('rigRedo');
    if (rigUndoBtn) rigUndoBtn.onclick = undoHistory;
    if (rigRedoBtn) rigRedoBtn.onclick = redoHistory;
    syncHistoryButtons();
    dom.addEventListener('pointerdown', e => {
      if (!editMode || S.pickKey || S.pickManual || S.dragManual) return;
      editPointers.add(e.pointerId);
      if (editPointers.size > 1) { editGesture = null; controls.enabled = true; return; }
      const hit = editTargetAt(e.clientX, e.clientY);
      editGesture = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), hit, moved: false, start: null };
      if (hit) {
        manualSel = hit; prepareEditPose();
        const p = new THREE.Vector3(); hit.getWorldPosition(p); editGesture.start = p;
        controls.enabled = false; if (rigActionBar) rigActionBar.classList.remove('collapsed'); closeRigPanels(true); refreshManual();
        if (dom.setPointerCapture) { try { dom.setPointerCapture(e.pointerId); } catch (err) {} }
      }
    });
    dom.addEventListener('pointermove', e => {
      if (!editMode || !editGesture || e.pointerId !== editGesture.id || !editGesture.hit || !manualSel) return;
      const dx = e.clientX - editGesture.x, dy = e.clientY - editGesture.y;
      if (Math.hypot(dx, dy) > 6 && !editGesture.moved) { editGesture.moved = true; if (rigActionBar) { rigActionBar.classList.add('dragging'); if (rigActionBar.parentElement) rigActionBar.parentElement.classList.add('rig-dragging'); } }
      if (!editGesture.moved) return;
      const scale = 2 * camera.position.distanceTo(editGesture.start) * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / Math.max(dom.clientHeight, 1);
      const desired = editGesture.start.clone();
      if (editAxis === 'free') {
        const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
        const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
        desired.addScaledVector(right, dx * scale).addScaledVector(up, -dy * scale);
      } else if (editAxis === 'x') desired.x += dx * scale;
      else if (editAxis === 'y') desired.y += -dy * scale;
      else desired.z += -dy * scale;
      moveSelectedToWorld(desired);
    });
    const endEditGesture = e => {
      editPointers.delete(e.pointerId);
      if (!editGesture || e.pointerId !== editGesture.id) return;
      const g = editGesture; editGesture = null; controls.enabled = true;
      if (rigActionBar) { rigActionBar.classList.remove('dragging'); if (rigActionBar.parentElement) rigActionBar.parentElement.classList.remove('rig-dragging'); }
      if (!editMode) return;
      if (g.hit) { commitMoveHistory(); refreshManual(); syncActionBar(); }
      else if (Math.hypot(e.clientX - g.x, e.clientY - g.y) <= 8 && performance.now() - g.t <= 600) {
        manualSel = null; closeRigPanels(false); refreshManual();
      }
    };
    dom.addEventListener('pointerup', endEditGesture);
    dom.addEventListener('pointercancel', endEditGesture);
    manualEl('rigActionClose').onclick = () => { manualSel = null; closeRigPanels(false); refreshManual(); };
    manualEl('rigActMove').onclick = () => { syncMoveAxis(); openRigPanel('rigMovePanel'); };
    const rigActMap = manualEl('rigActMap');
    if (rigActMap) rigActMap.onclick = () => { renderMapPanel(); openRigPanel('rigMapPanel'); };
    const rigMapGrid = manualEl('rigMapGrid');
    if (rigMapGrid) rigMapGrid.addEventListener('click', e => { const b = e.target.closest('[data-map-key]'); if (b && !b.disabled) assignMapKey(b.dataset.mapKey); });
    const rigActionCollapse = manualEl('rigActionCollapse');
    if (rigActionCollapse) rigActionCollapse.onclick = () => { if (rigActionBar) rigActionBar.classList.toggle('collapsed'); };
    document.querySelectorAll('[data-collapse-panel]').forEach(b => {
      b.onclick = () => { const p = b.closest('.rigPanel'); if (p) p.classList.toggle('collapsed'); };
    });
    manualEl('rigActAdd').onclick = () => {
      if (!manualSel) return;
      manualParentObj = manualSel.isBone ? manualSel : (manualSel.parent && manualSel.parent.isBone ? manualSel.parent : S.holder);
      manualEl('rigAddParent').textContent = 'Nempel ke: ' + objName(manualParentObj) + (manualSel.isMesh ? ' (tulang tempat benda ini nempel)' : '');
      refreshManual(); openRigPanel('rigAddPanel'); updateAddPreview();
    };
    manualEl('rigActDelete').onclick = () => {
      const cb = manualEl('manualDeleteChildren'); if (cb) cb.checked = false;
      refreshManual(); openRigPanel('rigDeletePanel');
    };
    manualEl('rigActName').onclick = async () => {
      if (!manualSel) return;
      const target = manualSel;
      const raw = await appPrompt({ title: 'Ganti nama', message: 'Nama baru untuk ' + objName(target), value: objName(target), confirmText: 'Simpan' });
      if (raw === null || manualSel !== target || !inHolder(target)) return;
      const name = cleanName(raw);
      if (!name) { toast('Nama tidak boleh kosong.'); return; }
      if (name !== target.name && usedNames().has(name)) { toast('Nama sudah dipakai: ' + name + '. Ganti nama lain.'); return; }
      const beforeName = target.name; target.name = name; historyRename(target, beforeName, name); refreshMap(); refreshManual(); syncActionBar();
      toast('Nama diganti: ' + name);
    };
    manualEl('rigActInfo').onclick = () => {
      if (!manualSel) return;
      const box = manualEl('rigActionInfo');
      if (!box.classList.contains('hidden')) { box.classList.add('hidden'); return; }
      const mp = mappedLabels(manualSel);
      box.innerHTML = '<b>' + esc(objName(manualSel)) + '</b><br>' + objType(manualSel) +
        ' · nempel ke: ' + esc(manualSel.parent ? objName(manualSel.parent) : '-') +
        ' · anak: ' + manualSel.children.length +
        (mp.length ? '<br>Terpetakan sebagai: ' + esc(mp.join(', ')) : '');
      box.classList.remove('hidden');
    };
    document.querySelectorAll('[data-close-panel]').forEach(b => { b.onclick = () => closeRigPanels(true); });
    document.querySelectorAll('[data-move-axis]').forEach(b => {
      b.onclick = () => { editAxis = b.dataset.moveAxis; syncMoveAxis(); };
    });
    manualEl('rigMoveUndo').onclick = undoHistory;
    const editUndoPosBtn = manualEl('editUndoPos'); if (editUndoPosBtn) editUndoPosBtn.onclick = undoHistory;
    manualEl('rigMoveDone').onclick = () => closeRigPanels(true);
    const ADD_DIRS = { up: [0, 12, 0], down: [0, -12, 0], left: [-12, 0, 0], right: [12, 0, 0], front: [0, 0, 12], back: [0, 0, -12] };
    document.querySelectorAll('[data-add-dir]').forEach(b => {
      b.onclick = () => {
        const d = ADD_DIRS[b.dataset.addDir]; if (!d) return;
        [['manualX', 'manualXOut', d[0]], ['manualY', 'manualYOut', d[1]], ['manualZ', 'manualZOut', d[2]]].forEach(([id, out, val]) => {
          manualEl(id).value = val; manualEl(out).textContent = val + ' cm';
        });
        document.querySelectorAll('[data-add-dir]').forEach(x => x.classList.toggle('on', x === b));
        updateAddPreview();
      };
    });
    const addBtn2 = manualEl('manualAdd');
    if (addBtn2) addBtn2.onclick = () => {
      const before = manualSel, beforeObjs = new Set(manualObjects()), beforeParent = manualParentObj;
      addManual();
      if (manualSel && manualSel !== before) historyAdd(before, beforeObjs, beforeParent);
      if (editMode && manualSel && manualSel !== before) closeRigPanels(true);
    };
    const delBtn2 = manualEl('manualDelete');
    if (delBtn2) delBtn2.onclick = () => {
      const target = manualSel;
      deleteManual();
      if (target && !inHolder(target)) historyDelete(manualUndoData);
      if (editMode && !manualSel && rigActionBar) rigActionBar.classList.add('hidden');
      refreshManual(); syncHistoryButtons();
    };
    const undoBtn2 = manualEl('manualUndo');
    if (undoBtn2) undoBtn2.onclick = () => {
      undoHistory();
      if (editMode && manualSel) closeRigPanels(true);
    };
    const listEl = manualEl('manualList');
    if (listEl) listEl.addEventListener('click', e => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      if (b.dataset.act === 'del') { if (manualUndoData) historyDelete(manualUndoData); syncHistoryButtons(); }
      else if (b.dataset.act === 'sel' && manualSel) { enterEditMode(); syncActionBar(); }
    });
  }

  /* Perbaiki ikon yang tag svg-nya terpotong saat copy-paste */
  (function repairStrippedIcons() {
    const NS = 'http://www.w3.org/2000/svg';
    document.querySelectorAll('button').forEach(b => {
      if (b.querySelector('svg')) return;
      const shapes = [...b.querySelectorAll('path,circle')];
      const labelSpan = b.querySelector('span');
      const labelText = labelSpan ? '' : shapes.map(el => [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join(' ')).join(' ').trim();
      if (!shapes.length) return;
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('class', 'icon');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      shapes.forEach(old => {
        const el = document.createElementNS(NS, old.tagName.toLowerCase());
        [...old.attributes].forEach(a => el.setAttribute(a.name, a.value));
        svg.appendChild(el);
        old.remove();
      });
      b.insertBefore(svg, b.firstChild);
      if (labelSpan) b.appendChild(labelSpan);
      else if (labelText && !b.textContent.trim()) b.appendChild(document.createTextNode(labelText));
    });
  })();
  /* Ikon SVG toolbar bawah: ganti emoji Depan/Iso/Samping/Reset/Putar/Pose T/Panel */
  const BOTTOM_ICONS = {
    'Depan': '<circle cx="12" cy="5" r="2.4"/><path d="M12 8v6M5 10h14M12 14l-3 7M12 14l3 7"/>',
    'Iso': '<path d="M12 3 20 7.5v9L12 21l-8-4.5v-9L12 3Z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>',
    'Samping': '<circle cx="13" cy="5" r="2.4"/><path d="M13 8l-2 6 3 3v4M11 14l-3 7M12 10l4 2"/>',
    'Reset': '<path d="M4 5v5h5"/><path d="M4.5 10a8 8 0 1 1-1 5"/>',
    'Putar': '<path d="M20 5v5h-5"/><path d="M19.5 10a8 8 0 1 0 1 5"/>',
    'Pose T': '<circle cx="12" cy="5" r="2.4"/><path d="M4 9h16M12 9v5M12 14l-3 7M12 14l3 7"/>',
    'Panel': '<path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="8" cy="17" r="2"/>'
  };
  document.querySelectorAll('button').forEach(b => {
    if (b.closest('#sheet,.rigPanel,#rigActionBar,#rigHistoryBar')) return;
    const label = Object.keys(BOTTOM_ICONS).find(k => b.textContent.trim().endsWith(k));
    if (!label) return;
    b.classList.add('bottomIconBtn');
    b.innerHTML = '<' + 'svg class="icon" viewBox="0 0 24 24" aria-hidden="true">' + BOTTOM_ICONS[label] + '</' + 'svg><span' + (label === 'Pose T' ? ' id="aposeLbl"' : '') + '>' + label + '</span>';
  });
  // Tes Sendi: titik tombol di atas pose.png
  const POSE_POINTS = { head: [50, 27], spine: [50, 46.5], chest: [50, 41], hips: [50, 51.5],
    upperArmL: [64, 36], upperArmR: [36, 36], foreArmL: [73, 37], foreArmR: [27, 37],
    upLegL: [57, 58], upLegR: [43, 58], legL: [59, 67], legR: [40, 67] };
  const poseDots = $('#poseDots'), posePicked = $('#posePicked');
  if (poseDots) {
    poseDots.innerHTML = TESTS.map(([l, k]) => {
      const p = POSE_POINTS[k] || [50, 50];
      return `<button class="poseDot" data-k="${k}" data-l="${l}" aria-label="${l}" title="${l}" style="left:${p[0]}%;top:${p[1]}%"></button>`;
    }).join('');
    poseDots.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      poseDots.querySelectorAll('.poseDot').forEach(x => x.classList.toggle('on', x === b));
      if (posePicked) posePicked.textContent = b.dataset.l;
      if (!S.rig) { toast('Belum ada model.'); return; }
      if (!S.rig.map[b.dataset.k]) { toast(`${b.dataset.l}: sendi belum dipetakan. Buka tab Rangka.`); return; }
      S.test = { key: b.dataset.k, t0: performance.now() / 1000 };
    });
  }

  // A-pose / T-pose
  const angIn = $('#angle'), angOut = $('#angleOut');
  angIn.oninput = () => { S.ang = +angIn.value; angOut.textContent = S.ang + '°'; };
  function setApose(on) { S.apose = on; $('#bApose').classList.toggle('on', on); $('#bApose2').classList.toggle('on', on); const lb = $('#aposeLbl'); if (lb) lb.textContent = on ? 'Pose A' : 'Pose T'; }
  const toggleA = () => { if (!S.rig) { toast('Belum ada model.'); return; } setApose(!S.apose); };
  $('#bApose').onclick = toggleA; $('#bApose2').onclick = toggleA;


  // Phase 2 + 3A: tab Animasi — preset prosedural, impor clip, library convert
  (function wireAnimasi() {
    const box = $('#animPresets'); if (!box) return;
    const store = new LibraryStore();
    const grup = [];
    for (const p of PRESET_ANIMASI) if (!grup.includes(p.grup || 'Preset')) grup.push(p.grup || 'Preset');
    box.innerHTML = grup.map(g =>
      '<div class="sect">' + esc(g) + '</div><div class="animGrid">' +
      PRESET_ANIMASI.filter(p => (p.grup || 'Preset') === g)
        .map(p => '<button class="btn" data-preset="' + esc(p.id) + '">' + esc(p.label || p.id) + '</button>').join('') +
      '</div>').join('');

    function playPreset(id) {
      if (!S.rig || !S.rig.bones.length) { toast('Belum ada model bertulang. Muat GLB atau placeholder dulu.'); return false; }
      if (!S.apose) setApose(true);
      if (!animator.setPose(id, { blendDuration: 0.2 })) { toast('Preset tidak ditemukan: ' + id); return false; }
      S.animPreset = id; S.test = null;
      attachProps(); syncAnimUI();
      return true;
    }
    box.addEventListener('click', e => {
      const b = e.target.closest('[data-preset]'); if (!b) return;
      playPreset(b.dataset.preset);
    });

    /* ---------- Library Convert ---------- */
    const libBox = $('#clipLibrary');
    function renderLibrary() {
      if (!libBox) return;
      const q = libSearch ? libSearch.value.trim().toLowerCase() : '';
      const sort = libSort ? libSort.value : 'favorit';
      const byLabel = (a, b) => String(a.label || a.id).localeCompare(String(b.label || b.id));
      const list = S.library
        .filter(c => !q || [c.label, c.id, c.sumber].some(v => String(v || '').toLowerCase().includes(q)))
        .slice()
        .sort((a, b) => {
          if (sort === 'nama') return byLabel(a, b);
          if (sort === 'terbaru') return ((b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)) || byLabel(a, b);
          if (sort === 'durasi') return ((a.durasi || 0) - (b.durasi || 0)) || byLabel(a, b);
          return (Number(!!b.favorite) - Number(!!a.favorite)) || byLabel(a, b);
        });
      if (libCount) {
        const favCount = S.library.filter(c => c.favorite).length;
        libCount.textContent = S.library.length
          ? 'Menampilkan ' + list.length + ' dari ' + S.library.length + ' clip' + (favCount ? ' · ' + favCount + ' favorit' : '')
          : 'Library masih kosong.';
      }
      if (!S.library.length) {
        libBox.innerHTML = '<div class="hint">Library kosong. Muat FBX Mixamo (Without Skin) atau GLB beranimasi di atas, preview, lalu simpan.</div>';
        syncAnimUI();
        return;
      }
      if (!list.length) {
        libBox.innerHTML = '<div class="hint">Tidak ada clip yang cocok dengan pencarian itu.</div>';
        syncAnimUI();
        return;
      }
      libBox.innerHTML = list.map(c => {
        const meta = [
          c.durasi ? c.durasi.toFixed(1).replace('.', ',') + ' dtk' : '',
          c.loop === false ? 'tidak loop' : 'loop',
          c.inPlace ? 'in-place' : '',
          c.sumber || '',
          c.kecepatan && Math.abs(c.kecepatan - 1) > 0.01 ? c.kecepatan.toFixed(1).replace('.', ',') + '×' : ''
        ].filter(Boolean).join(' · ');
        return '<div class="clipCard">' +
          '<button class="btn clipMain" data-preset="' + esc(c.id) + '">' + esc(c.label || c.id) +
          '<small>' + esc(meta) + '</small></button>' +
          '<div class="clipActions">' +
          '<button class="btn" data-edit="' + esc(c.id) + '">✎ Edit</button>' +
          '<button class="btn' + (c.favorite ? ' favOn' : '') + '" data-fav="' + esc(c.id) + '" aria-pressed="' + !!c.favorite + '">' + (c.favorite ? '★ Favorit' : '☆ Favorit') + '</button>' +
          '<button class="btn del" data-del="' + esc(c.id) + '" aria-label="Hapus ' + esc(c.label || c.id) + '">Hapus</button>' +
          '</div></div>';
      }).join('');
      syncAnimUI();
    }
    /* ---------- Phase 4: cari, urut, favorit, editor clip ---------- */
    const libSearch = $('#clipLibSearch'), libSort = $('#clipLibSort'), libCount = $('#clipLibCount');
    const clipEditor = $('#clipEditor');
    let editingId = null, editDraft = null, editBase = null;
    const editorEl = id => document.getElementById(id);
    const fmtSec = v => (+v || 0).toFixed(2).replace('.', ',') + ' dtk';

    function syncDraftFields() {
      if (!editDraft) return;
      const name = editorEl('clipEditName'), loop = editorEl('clipEditLoop');
      const inPlace = editorEl('clipEditInPlace'), speed = editorEl('clipEditSpeed');
      if (name) editDraft.label = name.value;
      if (loop) editDraft.loop = loop.checked;
      if (inPlace) editDraft.inPlace = inPlace.checked;
      if (speed) editDraft.kecepatan = +speed.value || 1;
    }
    function syncEditorInfo() {
      const info = editorEl('clipEditInfo');
      if (!info || !editDraft) return;
      const st = clipStats(editDraft);
      info.textContent = 'Durasi ' + fmtSec(st.durasi) + ' · ' + st.frames + ' frame · ' + st.sendi +
        ' sendi · gerak pinggul ' + st.jarakPinggul.toFixed(2).replace('.', ',') +
        ' · sambungan loop ' + Math.round(st.seamDeg) + '°';
    }
    function previewDraft() {
      if (!editDraft || !editingId) return;
      syncDraftFields();
      animator.registerClip(editDraft);
      if (S.rig && S.rig.bones.length) playPreset(editingId);
      else syncAnimUI();
    }
    function setTrimUI(start, end) {
      const s = editorEl('clipTrimStart'), e = editorEl('clipTrimEnd');
      const dur = editBase ? editBase.durasi : 1;
      if (s) { s.max = dur; s.value = start; }
      if (e) { e.max = dur; e.value = end; }
      const so = editorEl('clipTrimStartOut'), eo = editorEl('clipTrimEndOut');
      if (so) so.textContent = fmtSec(start);
      if (eo) eo.textContent = fmtSec(end);
    }
    function openClipEditor(id) {
      const clip = S.library.find(c => c.id === id);
      if (!clip || !clipEditor) return;
      editingId = id;
      editBase = cloneClip(clip);
      editDraft = cloneClip(clip);
      const name = editorEl('clipEditName'), loop = editorEl('clipEditLoop');
      const inPlace = editorEl('clipEditInPlace'), speed = editorEl('clipEditSpeed');
      const speedOut = editorEl('clipEditSpeedOut');
      if (name) name.value = clip.label || '';
      if (loop) loop.checked = clip.loop !== false;
      if (inPlace) inPlace.checked = !!clip.inPlace;
      if (speed) speed.value = clip.kecepatan || 1;
      if (speedOut) speedOut.textContent = (+(clip.kecepatan || 1)).toFixed(1).replace('.', ',') + '×';
      setTrimUI(0, clip.durasi);
      clipEditor.classList.remove('hidden');
      syncEditorInfo();
      previewDraft();
      clipEditor.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    function closeClipEditor(revert = true) {
      const id = editingId;
      if (revert && id) {
        const clip = S.library.find(c => c.id === id);
        if (clip) {
          animator.registerClip(clip);
          if (S.animPreset === id && S.rig && S.rig.bones.length) playPreset(id);
        }
      }
      editingId = null; editDraft = null; editBase = null;
      if (clipEditor) clipEditor.classList.add('hidden');
      syncAnimUI();
    }
    function applyDraftTransform(fn, msg) {
      if (!editDraft || !editingId) return;
      syncDraftFields();
      const keep = {
        id: editingId, label: editDraft.label, favorite: !!editDraft.favorite,
        createdAt: editDraft.createdAt, loop: editDraft.loop,
        inPlace: editDraft.inPlace, kecepatan: editDraft.kecepatan
      };
      editBase = fn(editDraft);
      Object.assign(editBase, keep);
      editDraft = cloneClip(editBase);
      setTrimUI(0, editBase.durasi);
      syncEditorInfo();
      previewDraft();
      toast(msg + ' Belum permanen, pencet Simpan Perubahan.');
    }
    function downloadText(filename, text, type) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: type || 'text/plain' }));
      a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }
    async function toggleFavorite(id) {
      const clip = S.library.find(c => c.id === id);
      if (!clip) return;
      const before = !!clip.favorite;
      clip.favorite = !before;
      clip.updatedAt = Date.now();
      try {
        await store.put(clip);
        if (editDraft && editingId === id) editDraft.favorite = clip.favorite;
        renderLibrary();
        toast(clip.favorite ? 'Ditandai favorit.' : 'Favorit dilepas.');
      } catch (err) {
        clip.favorite = before;
        renderLibrary();
        toast('Gagal simpan favorit: ' + (err && err.message ? err.message : err), 5000);
      }
    }
    async function saveClipEditor() {
      if (!editDraft || !editingId) return;
      syncDraftFields();
      const label = String(editDraft.label || '').trim();
      if (!label) { toast('Nama clip tidak boleh kosong.'); return; }
      editDraft.label = label;
      editDraft.updatedAt = Date.now();
      if (!editDraft.createdAt) editDraft.createdAt = editDraft.updatedAt;
      try {
        await store.put(editDraft);
        const saved = cloneClip(editDraft);
        const i = S.library.findIndex(c => c.id === editingId);
        if (i >= 0) S.library[i] = saved; else S.library.push(saved);
        animator.registerClip(saved);
        editBase = cloneClip(saved);
        setTrimUI(0, editBase.durasi);
        renderLibrary();
        syncEditorInfo();
        toast('Perubahan clip disimpan.');
      } catch (err) { toast('Gagal simpan clip: ' + (err && err.message ? err.message : err), 6000); }
    }
    async function duplicateClipEditor() {
      if (!editDraft) return;
      syncDraftFields();
      const copy = cloneClip(editDraft);
      copy.label = ((copy.label || 'Clip').trim() + ' Salinan').slice(0, 40);
      let id = slugify(copy.label), n = 2;
      while (S.library.some(c => c.id === id)) id = slugify(copy.label) + '-' + n++;
      copy.id = id;
      copy.favorite = false;
      copy.createdAt = Date.now();
      copy.updatedAt = copy.createdAt;
      try {
        await store.put(copy);
        S.library.push(copy);
        animator.registerClip(copy);
        renderLibrary();
        openClipEditor(id);
        toast('Clip diduplikat.');
      } catch (err) { toast('Gagal duplikat: ' + (err && err.message ? err.message : err), 6000); }
    }
    async function deleteClipEditor() {
      if (!editingId) return;
      const id = editingId;
      const clip = S.library.find(c => c.id === id);
      const label = clip ? clip.label : id;
      if (typeof appConfirm !== 'function') { toast('Dialog aplikasi belum terpasang, hapus dibatalkan.', 5000); return; }
      const ok = await appConfirm({ title: 'Hapus clip?', message: '"' + label + '" akan dihapus dari library.', confirmText: 'Hapus', danger: true });
      if (!ok) return;
      try {
        await store.remove(id);
        S.library = S.library.filter(c => c.id !== id);
        if (S.animPreset === id) stopAnimasi(false);
        animator.unregisterPreset(id);
        closeClipEditor(false);
        renderLibrary();
        syncAnimUI();
        toast('Clip dihapus dari library.');
      } catch (err) { toast('Gagal hapus: ' + (err && err.message ? err.message : err), 5000); }
    }
    function exportDraft(kind) {
      if (!editDraft || !editingId) return;
      syncDraftFields();
      const base = slugify(editDraft.label || editingId);
      if (kind === 'js') downloadText(base + '.js', clipsToJS([editDraft]), 'text/javascript');
      else downloadText(base + '.json', JSON.stringify({ app: 'animator-bakso-boss', kind: 'clip-library', version: 2, clips: [editDraft] }, null, 2), 'application/json');
    }

    if (libSearch) libSearch.oninput = renderLibrary;
    if (libSort) libSort.onchange = renderLibrary;
    if (libBox) libBox.addEventListener('click', e => {
      const edit = e.target.closest('[data-edit]');
      if (edit) { openClipEditor(edit.dataset.edit); return; }
      const fav = e.target.closest('[data-fav]');
      if (fav) toggleFavorite(fav.dataset.fav);
    });

    const editName = editorEl('clipEditName');
    if (editName) editName.oninput = () => { if (editDraft) { editDraft.label = editName.value; syncEditorInfo(); } };
    const editLoop = editorEl('clipEditLoop');
    if (editLoop) editLoop.onchange = previewDraft;
    const editInPlace = editorEl('clipEditInPlace');
    if (editInPlace) editInPlace.onchange = previewDraft;
    const editSpeed = editorEl('clipEditSpeed'), editSpeedOut = editorEl('clipEditSpeedOut');
    if (editSpeed) editSpeed.oninput = () => {
      if (editSpeedOut) editSpeedOut.textContent = (+editSpeed.value).toFixed(1).replace('.', ',') + '×';
      previewDraft();
    };
    const trimStart = editorEl('clipTrimStart'), trimEnd = editorEl('clipTrimEnd');
    function handleTrim(changed) {
      if (!editDraft || !editBase || !trimStart || !trimEnd) return;
      let start = +trimStart.value, end = +trimEnd.value;
      if (end - start < 0.05) {
        if (changed === 'start') start = Math.max(0, end - 0.05);
        else end = Math.min(editBase.durasi, start + 0.05);
      }
      trimStart.value = start; trimEnd.value = end;
      const so = editorEl('clipTrimStartOut'), eo = editorEl('clipTrimEndOut');
      if (so) so.textContent = fmtSec(start);
      if (eo) eo.textContent = fmtSec(end);
      editDraft = trimClip(editBase, start, end);
      syncDraftFields();
      syncEditorInfo();
      previewDraft();
    }
    if (trimStart) trimStart.oninput = () => handleTrim('start');
    if (trimEnd) trimEnd.oninput = () => handleTrim('end');

    const onEditor = (id, fn) => { const el = editorEl(id); if (el) el.onclick = fn; };
    onEditor('clipEditTrimReset', () => {
      if (!editBase) return;
      editDraft = cloneClip(editBase);
      syncDraftFields();
      setTrimUI(0, editBase.durasi);
      syncEditorInfo();
      previewDraft();
      toast('Potongan direset. Belum permanen, pencet Simpan Perubahan.');
    });
    onEditor('clipEditMirror', () => applyDraftTransform(mirrorClip, 'Clip dicerminkan kiri-kanan.'));
    onEditor('clipEditReverse', () => applyDraftTransform(reverseClip, 'Arah clip dibalik.'));
    onEditor('clipEditPingpong', () => applyDraftTransform(pingpongClip, 'Clip jadi maju-mundur.'));
    onEditor('clipEditSmooth', () => applyDraftTransform(c => smoothLoopClip(c, 0.25), 'Sambungan loop dihaluskan.'));
    onEditor('clipEditDuplicate', duplicateClipEditor);
    onEditor('clipEditSave', saveClipEditor);
    onEditor('clipEditClose', () => closeClipEditor(true));
    onEditor('clipEditExportJS', () => exportDraft('js'));
    onEditor('clipEditExportJSON', () => exportDraft('json'));
    onEditor('clipEditDelete', deleteClipEditor);

    const exportLibraryJS = $('#clipExportJS');
    if (exportLibraryJS) exportLibraryJS.onclick = () => {
      if (!S.library.length) { toast('Library masih kosong, belum ada yang di-export.'); return; }
      downloadText('clip-animasi.js', clipsToJS(S.library), 'text/javascript');
      toast('Library di-export jadi JS.');
    };

    if (libBox) libBox.addEventListener('click', async e => {
      const del = e.target.closest('[data-del]');
      if (del) {
        const clip = S.library.find(c => c.id === del.dataset.del);
        const ok = await appConfirm({ title: 'Hapus clip?', message: '"' + (clip ? clip.label : del.dataset.del) + '" akan dihapus dari library.', confirmText: 'Hapus', danger: true });
        if (!ok) return;
        try {
          await store.remove(del.dataset.del);
          S.library = S.library.filter(c => c.id !== del.dataset.del);
          if (S.animPreset === del.dataset.del) stopAnimasi(false);
          animator.unregisterPreset(del.dataset.del);
          if (editingId === del.dataset.del) closeClipEditor(false);
          renderLibrary(); syncAnimUI();
          toast('Clip dihapus dari library.');
        } catch (err) { toast('Gagal hapus: ' + (err && err.message ? err.message : err), 5000); }
        return;
      }
      const b = e.target.closest('[data-preset]'); if (!b) return;
      playPreset(b.dataset.preset);
    });
    (async () => {
      try {
        S.library = await store.list();
        for (const c of S.library) animator.registerClip(c);
      } catch (err) {
        toast('Library tidak bisa dibuka: ' + (err && err.message ? err.message : err), 5500);
      }
      renderLibrary();
    })();

    /* ---------- Impor + preview + convert ---------- */
    const previewBox = $('#clipPreview'), clipInfo = $('#clipInfo'), clipName = $('#clipName');
    const clipSelect = $('#clipSelect'), clipSelectWrap = $('#clipSelectWrap');
    const inPlaceChk = $('#clipInPlace'), loopChk = $('#clipLoop');

    /* ---------- Mapping manual Phase 3B ---------- */
    const MAP_GROUPS = [
      ['Badan', ['hips', 'spine', 'chest', 'neck', 'head']],
      ['Lengan Kiri', ['shoulderL', 'upperArmL', 'foreArmL', 'handL']],
      ['Lengan Kanan', ['shoulderR', 'upperArmR', 'foreArmR', 'handR']],
      ['Kaki Kiri', ['upLegL', 'legL', 'footL']],
      ['Kaki Kanan', ['upLegR', 'legR', 'footR']]
    ];
    const MAP_PAIRS = ['shoulder', 'upperArm', 'foreArm', 'hand', 'upLeg', 'leg', 'foot'];
    const mapWrap = document.getElementById('clipMapWrap');
    const mapSummary = document.getElementById('clipMapSummary');
    const mapStatus = document.getElementById('clipMapStatus');
    const mapGroups = document.getElementById('clipMapGroups');
    const mapSearch = document.getElementById('clipMapSearch');
    const mapHideFingers = document.getElementById('clipMapHideFingers');
    const boneById = id => S.clipSource ? S.clipSource.bones.find(b => b.id === id) : null;
    const isFingerBone = name => /finger|thumb|toe/i.test(name) || /(_end|top_end)$/i.test(cleanBoneName(name));
    function visibleBones(key) {
      if (!S.clipSource) return [];
      const q = mapSearch ? mapSearch.value.trim().toLowerCase() : '';
      const hide = !mapHideFingers || mapHideFingers.checked;
      return S.clipSource.bones.filter(b => {
        if (S.clipMapping[key] === b.id) return true;
        if (hide && isFingerBone(b.name)) return false;
        if (q && !b.name.toLowerCase().includes(q) && !cleanBoneName(b.name).toLowerCase().includes(q)) return false;
        return true;
      });
    }
    function renderMapping() {
      if (!mapGroups) return;
      mapGroups.textContent = '';
      if (!S.clipSource) return;
      const nameCount = {};
      for (const b of S.clipSource.bones) {
        const n = cleanBoneName(b.name);
        nameCount[n] = (nameCount[n] || 0) + 1;
      }
      for (const [groupLabel, keys] of MAP_GROUPS) {
        const title = document.createElement('div');
        title.className = 'mapGroupTitle'; title.textContent = groupLabel;
        mapGroups.appendChild(title);
        for (const key of keys) {
          const row = document.createElement('div');
          row.className = 'mapRow'; row.dataset.key = key;
          const label = document.createElement('label');
          label.htmlFor = 'clipMap-' + key;
          label.textContent = BONE_LABELS[key] || key;
          const small = document.createElement('small'); small.textContent = key;
          label.appendChild(small);
          const sel = document.createElement('select');
          sel.id = 'clipMap-' + key; sel.dataset.key = key;
          const empty = document.createElement('option');
          empty.value = ''; empty.textContent = '— Kosong —';
          sel.appendChild(empty);
          for (const b of visibleBones(key)) {
            const opt = document.createElement('option');
            opt.value = b.id;
            let text = cleanBoneName(b.name);
            if (nameCount[text] > 1) {
              const par = b.parentId ? boneById(b.parentId) : null;
              text += ' (induk: ' + (par ? cleanBoneName(par.name) : '-') + ')';
            }
            opt.textContent = '· '.repeat(Math.min(Math.max(b.depth - 1, 0), 4)) + text;
            sel.appendChild(opt);
          }
          sel.value = S.clipMapping[key] || '';
          const state = document.createElement('div');
          state.className = 'mapState';
          row.append(label, sel, state);
          mapGroups.appendChild(row);
        }
      }
      updateMappingStates();
    }
    function duplicateKeys() {
      const byBone = {};
      for (const k of BONE_KEYS) {
        const id = S.clipMapping[k];
        if (id) (byBone[id] = byBone[id] || []).push(k);
      }
      const dup = {};
      for (const id in byBone) if (byBone[id].length > 1) for (const k of byBone[id]) dup[k] = byBone[id].filter(x => x !== k);
      return dup;
    }
    function updateMappingStates() {
      if (!mapGroups || !S.clipSource) return;
      const dup = duplicateKeys();
      mapGroups.querySelectorAll('.mapRow').forEach(row => {
        const key = row.dataset.key;
        const state = row.querySelector('.mapState');
        row.classList.toggle('missing', !S.clipMapping[key]);
        row.classList.toggle('duplicate', !!dup[key]);
        if (!state) return;
        if (!S.clipMapping[key]) state.textContent = key === 'hips' ? 'Wajib dipilih biar preview jalan.' : 'Belum dipilih, sendi ini diam.';
        else if (dup[key]) state.textContent = 'Tulang yang sama juga dipakai buat ' + dup[key].map(k => BONE_LABELS[k] || k).join(', ') + '. Boleh kalau sumber memang tidak punya sendi terpisah.';
        else if (S.clipMapping[key] !== S.clipSource.autoMap[key]) state.textContent = 'Manual.';
        else state.textContent = S.clipSource.autoMethod[key] === 'posisi' ? 'Otomatis dari posisi 3D.' : 'Otomatis dari nama.';
      });
    }
    function updateMappingStatus(report) {
      if (!S.clipSource) return;
      const found = BONE_KEYS.filter(k => S.clipMapping[k]).length;
      const missing = BONE_KEYS.filter(k => !S.clipMapping[k]);
      const dup = report && report.duplicates ? report.duplicates : [];
      if (mapSummary) mapSummary.textContent = found + '/19' + (missing.length ? ' · ' + missing.length + ' kosong' : ' · lengkap');
      if (mapStatus) {
        let text = S.clipSource.kind + ' · ' + S.clipSource.bones.length + ' tulang sumber · ' + found + '/19 sendi terpetakan.';
        if (S.clipProfileUsed) text += ' Mapping dari profil rig ini.';
        if (missing.length) text += ' Kosong: ' + missing.map(k => BONE_LABELS[k] || k).join(', ') + '.';
        if (dup.length) text += ' Ada ' + dup.length + ' tulang dipakai dobel, cek baris berwarna emas.';
        if (report && report.error) text += ' ' + report.error;
        mapStatus.textContent = text;
      }
      updateMappingStates();
    }
    function showNoPreview(report) {
      S.previewClip = null;
      animator.unregisterPreset('__preview');
      if (clipInfo) clipInfo.textContent = (report && report.error) || 'Belum bisa preview. Betulkan Mapping Tulang di bawah.';
      if (previewBox) previewBox.classList.remove('hidden');
      if (saveBtn) saveBtn.disabled = true;
      if (replayBtn) replayBtn.disabled = true;
    }
    function reconvertPreview(opts) {
      if (!S.clipSource) return null;
      const keepIndex = opts && opts.keepIndex && clipSelect ? (+clipSelect.value || 0) : 0;
      const hasil = S.clipSource.convert(S.clipMapping, {
        name: S.clipBaseName,
        inPlace: !!(inPlaceChk && inPlaceChk.checked),
        loop: !loopChk || loopChk.checked
      });
      S.clipCandidates = hasil.clips;
      if (clipSelect && clipSelectWrap) {
        clipSelect.textContent = '';
        hasil.clips.forEach((c, i) => {
          const opt = document.createElement('option');
          opt.value = String(i); opt.textContent = c.label;
          clipSelect.appendChild(opt);
        });
        clipSelectWrap.classList.toggle('hidden', hasil.clips.length < 2);
        clipSelect.value = String(Math.min(keepIndex, Math.max(hasil.clips.length - 1, 0)));
      }
      if (hasil.clips.length) showPreview(Math.min(keepIndex, hasil.clips.length - 1), opts);
      else showNoPreview(hasil.report);
      updateMappingStatus(hasil.report);
      return hasil;
    }
    let reconvertT = null, profileT = null;
    function scheduleReconvert() {
      clearTimeout(reconvertT);
      reconvertT = setTimeout(() => reconvertPreview({ keepName: true, keepIndex: true }), 90);
    }
    async function saveProfileNow() {
      clearTimeout(profileT);
      if (!S.clipSource) return;
      const changed = BONE_KEYS.some(k => S.clipMapping[k] !== S.clipSource.autoMap[k]);
      if (!changed && !S.clipProfileUsed) return;
      const mapping = {};
      for (const k of BONE_KEYS) {
        const b = S.clipMapping[k] ? boneById(S.clipMapping[k]) : null;
        mapping[k] = b ? b.name : null;
      }
      try {
        await store.putMappingProfile({ signature: S.clipSource.signature, mapping });
        S.clipProfileUsed = true;
        updateMappingStatus(null);
      } catch (err) { /* profil gagal simpan tidak mengganggu preview */ }
    }
    function scheduleSaveProfile() {
      clearTimeout(profileT);
      profileT = setTimeout(saveProfileNow, 350);
    }
    function mappingFromProfile(profile) {
      const mapping = { ...S.clipSource.autoMap };
      if (!profile || !profile.mapping) return mapping;
      for (const k of BONE_KEYS) {
        if (!(k in profile.mapping)) continue;
        const name = profile.mapping[k];
        if (!name) { delete mapping[k]; continue; }
        const bone = S.clipSource.bones.find(b => b.name === name);
        if (bone) mapping[k] = bone.id;
      }
      return mapping;
    }

    function syncPreviewFlags() {
      if (!S.previewClip) return;
      S.previewClip.inPlace = !!(inPlaceChk && inPlaceChk.checked);
      S.previewClip.loop = !loopChk || loopChk.checked;
      const reg = animator.presets.get('__preview');
      if (reg) { reg.inPlace = S.previewClip.inPlace; reg.loop = S.previewClip.loop; }
    }
    function playPreview() {
      if (!S.previewClip) return;
      syncPreviewFlags();
      animator.registerClip({ ...S.previewClip, id: '__preview' });
      playPreset('__preview');
    }
    function showPreview(index, opts) {
      const clip = S.clipCandidates[index];
      if (!clip) return;
      S.previewClip = clip;
      if (clipName && !(opts && opts.keepName && clipName.value.trim())) clipName.value = clip.label || '';
      if (clipInfo) {
        clipInfo.textContent = (clip.sumber || 'Clip') + ' · durasi ' +
          clip.durasi.toFixed(2).replace('.', ',') + ' detik · ' +
          (clip.sendi ? clip.sendi.length : 0) + '/19 sendi sumber ketemu · ' +
          clip.frames.length + ' frame hasil convert.';
      }
      if (previewBox) previewBox.classList.remove('hidden');
      if (saveBtn) saveBtn.disabled = false;
      if (replayBtn) replayBtn.disabled = false;
      playPreview();
    }
    function hidePreview() {
      clearTimeout(reconvertT);
      S.previewClip = null; S.clipCandidates = [];
      S.clipSource = null; S.clipMapping = {}; S.clipBaseName = ''; S.clipProfileUsed = false;
      animator.unregisterPreset('__preview');
      if (mapWrap) mapWrap.open = false;
      if (previewBox) previewBox.classList.add('hidden');
    }

    async function importClipFile(file) {
      const ext = file.name.split('.').pop().toLowerCase();
      if (!['fbx', 'glb', 'gltf'].includes(ext)) { toast('File animasi harus .fbx atau .glb beranimasi.', 5000); return; }
      if (!S.rig || !S.rig.bones.length) { toast('Muat model bertulang dulu, biar preview-nya kelihatan.', 5000); return; }
      clearTimeout(reconvertT); clearTimeout(profileT);
      if (editingId) closeClipEditor(true);
      showLoading('Membaca ' + file.name + '…');
      try {
        const buf = await file.arrayBuffer();
        const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Clip';
        showLoading('Membaca struktur tulang sumber…');
        const source = ext === 'fbx'
          ? await parseFBXSource(buf, { name: baseName })
          : await parseGLBSource(buf, gltfLoader, { name: baseName });
        S.clipSource = source;
        S.clipBaseName = baseName;
        S.clipMapping = { ...source.autoMap };
        S.clipProfileUsed = false;
        try {
          const profile = await store.getMappingProfile(source.signature);
          if (profile) { S.clipMapping = mappingFromProfile(profile); S.clipProfileUsed = true; }
        } catch (err) { /* profil tidak terbaca, pakai tebakan otomatis */ }
        if (inPlaceChk) inPlaceChk.checked = true;
        if (loopChk) loopChk.checked = true;
        if (mapSearch) mapSearch.value = '';
        renderMapping();
        const found = BONE_KEYS.filter(k => S.clipMapping[k]).length;
        if (mapWrap) mapWrap.open = found < 19;
        showTab('animasi'); setSheet(true);
        const hasil = reconvertPreview({ keepName: false, keepIndex: false });
        if (hasil && hasil.report.error) {
          toast('File kebaca, tapi ' + hasil.report.error, 7000);
        } else if (hasil && hasil.report.missing.length) {
          toast('Preview jalan. Sendi kosong: ' + hasil.report.missing.map(k => BONE_LABELS[k] || k).join(', ') + '. Betulkan di Mapping Tulang.', 6500);
        } else {
          toast('Preview jalan, 19/19 sendi ketemu' + (S.clipProfileUsed ? ' pakai profil mapping rig ini' : '') + '. Kasih nama lalu Simpan ke Library.', 5000);
        }
      } catch (err) {
        toast('Gagal baca animasi: ' + (err && err.message ? err.message : err), 7000);
      } finally { hideLoading(); }
    }
    S.importClipFile = importClipFile;

    const clipFileIn = $('#clipFileIn');
    if (clipFileIn) clipFileIn.onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) importClipFile(f); };
    if (clipSelect) clipSelect.onchange = () => showPreview(+clipSelect.value);
    if (inPlaceChk) inPlaceChk.onchange = syncPreviewFlags;
    if (loopChk) loopChk.onchange = syncPreviewFlags;
    if (mapGroups) mapGroups.addEventListener('change', e => {
      const sel = e.target.closest('select[data-key]');
      if (!sel || !S.clipSource) return;
      if (sel.value) S.clipMapping[sel.dataset.key] = sel.value;
      else delete S.clipMapping[sel.dataset.key];
      updateMappingStates();
      scheduleReconvert();
      scheduleSaveProfile();
    });
    if (mapSearch) mapSearch.addEventListener('input', renderMapping);
    if (mapHideFingers) mapHideFingers.addEventListener('change', renderMapping);
    const swapBtn = document.getElementById('clipMapSwap');
    if (swapBtn) swapBtn.onclick = () => {
      if (!S.clipSource) return;
      for (const p of MAP_PAIRS) {
        const a = S.clipMapping[p + 'L'], b = S.clipMapping[p + 'R'];
        if (b) S.clipMapping[p + 'L'] = b; else delete S.clipMapping[p + 'L'];
        if (a) S.clipMapping[p + 'R'] = a; else delete S.clipMapping[p + 'R'];
      }
      renderMapping();
      reconvertPreview({ keepName: true, keepIndex: true });
      scheduleSaveProfile();
      toast('Kiri-kanan ditukar. Cek preview-nya.');
    };
    const resetBtn = document.getElementById('clipMapReset');
    if (resetBtn) resetBtn.onclick = async () => {
      if (!S.clipSource) return;
      clearTimeout(profileT);
      S.clipMapping = { ...S.clipSource.autoMap };
      S.clipProfileUsed = false;
      try { await store.removeMappingProfile(S.clipSource.signature); } catch (err) { /* abaikan */ }
      renderMapping();
      reconvertPreview({ keepName: true, keepIndex: true });
      toast('Mapping balik ke tebakan otomatis, profil rig ini dihapus.');
    };
    const replayBtn = $('#clipReplay');
    if (replayBtn) replayBtn.onclick = () => playPreview();
    const cancelBtn = $('#clipCancel');
    if (cancelBtn) cancelBtn.onclick = async () => { await saveProfileNow(); hidePreview(); stopAnimasi(); toast('Preview dibatalkan, tidak disimpan. Mapping tetap diingat buat rig ini.'); };
    const saveBtn = $('#clipSave');
    if (saveBtn) saveBtn.onclick = async () => {
      if (!S.previewClip) { toast('Belum ada preview yang bisa disimpan. Pilih Pinggul di Mapping Tulang dulu.', 5000); return; }
      syncPreviewFlags();
      const label = (clipName && clipName.value.trim()) || S.previewClip.label || 'Clip';
      let id = slugify(label);
      const existing = S.library.find(c => c.id === id);
      const now = Date.now();
      const clip = {
        ...S.previewClip, label,
        favorite: existing ? !!existing.favorite : false,
        createdAt: existing && existing.createdAt ? existing.createdAt : now,
        updatedAt: now
      };
      if (existing && existing.label !== label) {
        let n = 2;
        while (S.library.some(c => c.id === id + '-' + n)) n++;
        id = id + '-' + n;
      }
      clip.id = id;
      try {
        await saveProfileNow();
        await store.put(clip);
        const i = S.library.findIndex(c => c.id === id);
        if (i >= 0) S.library[i] = clip; else S.library.push(clip);
        S.library.sort((a, b) => String(a.label).localeCompare(String(b.label)));
        animator.registerClip(clip);
        hidePreview();
        renderLibrary();
        playPreset(id);
        toast(existing ? 'Clip "' + label + '" diperbarui di library.' : 'Clip "' + label + '" masuk library.');
      } catch (err) { toast('Gagal simpan: ' + (err && err.message ? err.message : err), 6000); }
    };

    /* ---------- Export / import library JSON ---------- */
    const exportBtn = $('#clipExport');
    if (exportBtn) exportBtn.onclick = async () => {
      try {
        if (!S.library.length) { toast('Library masih kosong, belum ada yang di-export.'); return; }
        const text = await store.exportJSON();
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
        a.download = 'library-animasi-bakso.json';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        toast('Library di-export jadi JSON.');
      } catch (err) { toast('Gagal export: ' + (err && err.message ? err.message : err), 5000); }
    };
    const importIn = $('#clipImportIn');
    if (importIn) importIn.onchange = async e => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      try {
        const clips = await store.importJSON(await f.text());
        for (const c of clips) {
          const i = S.library.findIndex(x => x.id === c.id);
          if (i >= 0) S.library[i] = c; else S.library.push(c);
          animator.registerClip(c);
        }
        S.library.sort((a, b) => String(a.label).localeCompare(String(b.label)));
        renderLibrary();
        toast(clips.length + ' clip masuk library dari JSON.');
      } catch (err) { toast('Gagal import: ' + (err && err.message ? err.message : err), 6000); }
    };

    const stopBtn = $('#animStop'); if (stopBtn) stopBtn.onclick = () => stopAnimasi();
    const speedIn = $('#animSpeed'), speedOut = $('#animSpeedOut');
    if (speedIn) speedIn.oninput = () => {
      animator.speed = +speedIn.value;
      if (speedOut) speedOut.textContent = animator.speed.toFixed(1).replace('.', ',') + '×';
    };
    const propsChk = $('#animProps');
    if (propsChk) propsChk.onchange = () => { S.showProps = propsChk.checked; syncProps(); };
    const tog = [['togRok', 'rokSarung'], ['togBungkuk', 'bungkukEyang'], ['togPendek', 'langkahPendek']];
    for (const [id, key] of tog) {
      const el = document.getElementById(id);
      if (el) el.onchange = () => { animator.modifiers[key] = el.checked; };
    }
    syncAnimUI();
  })();

  // Kamera + turntable
  let tween = null;
  const goCam = n => { tween = { a: camera.position.clone(), b: new THREE.Vector3(...CAMS[n]), t: 0 }; };
  $('#bFront').onclick = () => goCam('front'); $('#bIso').onclick = () => goCam('iso'); $('#bSide').onclick = () => goCam('side');
  const setTurn = on => { controls.autoRotate = on; $('#bTurn').classList.toggle('on', on); };
  $('#bTurn').onclick = () => setTurn(!controls.autoRotate);
  $('#bReset').onclick = () => { goCam('iso'); setTurn(false); };

  // Muat file
  $('#fileIn').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) loadFile(f); };
  $('#bPlaceholder').onclick = () => { loadPlaceholder(); toast('Placeholder dimuat.'); };
  addEventListener('dragover', e => e.preventDefault());
  addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer && e.dataTransfer.files[0]; if (!f) return; if (/\.fbx$/i.test(f.name) && S.importClipFile) S.importClipFile(f); else loadFile(f); });

  /* ---------- Loop ---------- */
  function poseFrame(now, dt) {
    const rig = S.rig; rig.reset();
    if (animator.activeId || animator.blending) animator.update(dt);
    else if (S.apose) { const a = THREE.MathUtils.degToRad(S.ang); for (const s of ['L', 'R']) { const k = 'upperArm' + s; rig.apply(k, 0, 0, a * rig.lowerSign(k)); } }
    if (S.test) {
      const t = (now - S.test.t0) / 2;
      if (t >= 1) S.test = null;
      else { const v = 0.45 * Math.sin(t * Math.PI * 4), ax = TEST_AXIS[S.test.key] || 'x'; rig.apply(S.test.key, ax === 'x' ? v : 0, ax === 'y' ? v : 0, ax === 'z' ? v : 0); }
    }
    // Secondary motion: tulang rambut / rok / sarung / tongkat ikut bergoyang terlambat.
    if (animator.activeId) {
      let i = 0;
      for (const b of rig.bones) {
        if (/hair|rambut|rok|sarung|skirt|cane|tongkat/i.test(b.name || '')) b.rotateZ(Math.sin(now * 2.2 - (++i) * 0.7) * 0.04);
      }
    }
  }
  const timer = new THREE.Timer(); timer.connect(document);
  (function frame() {
    requestAnimationFrame(frame);
    timer.update(); const dt = Math.min(timer.getDelta(), 0.1);
    if (tween) { tween.t = Math.min(1, tween.t + dt / 0.45); const k = tween.t * tween.t * (3 - 2 * tween.t); camera.position.lerpVectors(tween.a, tween.b, k); if (tween.t >= 1) tween = null; }
    controls.update();
    if (S.rig) poseFrame(performance.now() / 1000, dt);
    if (mk.visible) for (const m of mk.children) m.userData.bone.getWorldPosition(m.position);
    if (editHandle.visible && manualSel) manualSel.getWorldPosition(editHandle.position);
    updateRigView(); updateBoneLabel(); updateAddPreviewVisibility();
    renderer.render(scene, camera);
  })();

  loadPlaceholder(); showTab('model'); setSheet(false);
  hideLoading(); window.__appReady = true; clearTimeout(window.__bootTimer);
}

showLoading('Menyiapkan penampil 3D…');
try { init(); } catch (e) { fatal('Gagal memulai: ' + (e && e.message ? e.message : e)); }
