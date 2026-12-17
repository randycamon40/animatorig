// app.js — Phase 1: viewport, impor GLB (Draco+Meshopt), normalisasi, deteksi, Klik 3D, Tes Sendi, A/T-pose, turntable.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Rig, BONE_KEYS, BONE_LABELS } from './rig.js';
import { buildPlaceholder } from './placeholder.js';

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

const S = { holder: null, rig: null, apose: false, ang: 75, test: null, pickKey: null, showMarkers: false };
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
  const syncMarkers = () => { mk.visible = S.showMarkers || !!S.pickKey; for (const m of mk.children) m.material = S.pickKey ? matB : matY; };
  function buildMarkers() {
    mk.clear();
    for (const b of S.rig.bones) { const m = new THREE.Mesh(sGeo, matY); m.renderOrder = 10; m.userData.bone = b; mk.add(m); }
    syncMarkers();
  }

  const banner = $('#banner');
  function startPick(key) {
    if (!S.rig) { toast('Belum ada model.'); return; }
    S.pickKey = key; $('#bannerText').textContent = 'Ketuk ' + BONE_LABELS[key] + ' pada tubuh karakter';
    banner.classList.remove('hidden'); syncMarkers(); setSheet(false);
  }
  function endPick() { S.pickKey = null; banner.classList.add('hidden'); syncMarkers(); }
  $('#bannerCancel').onclick = () => { endPick(); setSheet(true); };

  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(); let down = null;
  dom.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
  dom.addEventListener('pointerup', e => {
    if (!S.pickKey || !down) return;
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
    if (S.holder) { scene.remove(S.holder); disposeObj(S.holder); }
    endPick(); S.test = null;
    const holder = new THREE.Group(); holder.add(obj);
    holder.traverse(n => { if (n.isSkinnedMesh) n.frustumCulled = false; });
    normalize(holder); scene.add(holder);
    const rig = new Rig(holder); rig.collect(); rig.saveRest();
    S.holder = holder; S.rig = rig;
    const found = rig.detect();
    buildMarkers(); refreshMap();
    let meshes = 0; holder.traverse(n => { if (n.isMesh) meshes++; });
    $('#modelInfo').innerHTML = `<b>${esc(meta.name)}</b><br>Ukuran file: ${meta.size ? (meta.size / 1048576).toFixed(2) + ' MB' : '—'} · Tulang: ${rig.bones.length} · Mesh: ${meshes}` +
      (meta.clips ? `<br>${meta.clips} klip animasi di file (diimpor di Fase 3).` : '');
    $('#chip').textContent = `${esc(meta.name).slice(0, 22)} · ${found}/${BONE_KEYS.length} sendi`;
    if (!rig.bones.length) toast('Model ini tidak punya tulang (skeleton). Hanya bisa dilihat, tidak bisa dianimasikan.', 5000);
    else if (found < 8) toast(`Deteksi otomatis hanya menemukan ${found} sendi. Lengkapi lewat 🎯 Klik 3D di tab Rangka.`, 5000);
  }
  async function loadFile(file) {
    const ext = file.name.split('.').pop().toLowerCase();
    if (!['glb', 'gltf'].includes(ext)) { toast('Fase 1 hanya menerima .glb / .gltf. Impor animasi (.fbx/.bvh) hadir di Fase 3.', 5000); return; }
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
  }
  $('#bRedetect').onclick = () => { if (!S.rig) return; const n = S.rig.detect(); refreshMap(); toast(`Deteksi ulang: ${n}/${BONE_KEYS.length} sendi.`); };
  $('#bSwap').onclick = () => { if (!S.rig) return; S.rig.swapLR(); refreshMap(); toast('Kiri ↔ Kanan ditukar.'); };
  $('#bClear').onclick = () => { if (!S.rig) return; S.rig.clear(); refreshMap(); toast('Pemetaan dikosongkan.'); };
  $('#chkMarkers').onchange = e => { S.showMarkers = e.target.checked; syncMarkers(); };

  // Tes Sendi
  $('#testGrid').innerHTML = TESTS.map(([l, k]) => `<button class="btn" data-k="${k}" data-l="${l}">${l}</button>`).join('');
  $('#testGrid').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || !S.rig) return;
    if (!S.rig.map[b.dataset.k]) { toast(`${b.dataset.l}: sendi belum dipetakan. Buka tab Rangka.`); return; }
    S.test = { key: b.dataset.k, t0: performance.now() / 1000 };
  });

  // A-pose / T-pose
  const angIn = $('#angle'), angOut = $('#angleOut');
  angIn.oninput = () => { S.ang = +angIn.value; angOut.textContent = S.ang + '°'; };
  function setApose(on) { S.apose = on; $('#bApose').classList.toggle('on', on); $('#bApose2').classList.toggle('on', on); $('#aposeLbl').textContent = on ? 'Pose A' : 'Pose T'; }
  const toggleA = () => { if (!S.rig) { toast('Belum ada model.'); return; } setApose(!S.apose); };
  $('#bApose').onclick = toggleA; $('#bApose2').onclick = toggleA;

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
  addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer && e.dataTransfer.files[0]; if (f) loadFile(f); });

  /* ---------- Loop ---------- */
  function poseFrame(now) {
    const rig = S.rig; rig.reset();
    if (S.apose) { const a = THREE.MathUtils.degToRad(S.ang); for (const s of ['L', 'R']) { const k = 'upperArm' + s; rig.apply(k, 0, 0, a * rig.lowerSign(k)); } }
    if (S.test) {
      const t = (now - S.test.t0) / 2;
      if (t >= 1) S.test = null;
      else { const v = 0.45 * Math.sin(t * Math.PI * 4), ax = TEST_AXIS[S.test.key] || 'x'; rig.apply(S.test.key, ax === 'x' ? v : 0, ax === 'y' ? v : 0, ax === 'z' ? v : 0); }
    }
  }
  const clock = new THREE.Clock();
  (function frame() {
    requestAnimationFrame(frame);
    const dt = Math.min(clock.getDelta(), 0.1);
    if (tween) { tween.t = Math.min(1, tween.t + dt / 0.45); const k = tween.t * tween.t * (3 - 2 * tween.t); camera.position.lerpVectors(tween.a, tween.b, k); if (tween.t >= 1) tween = null; }
    controls.update();
    if (S.rig) poseFrame(performance.now() / 1000);
    if (mk.visible) for (const m of mk.children) m.userData.bone.getWorldPosition(m.position);
    renderer.render(scene, camera);
  })();

  loadPlaceholder(); showTab('model'); setSheet(false);
  hideLoading(); window.__appReady = true; clearTimeout(window.__bootTimer);
}

showLoading('Menyiapkan penampil 3D…');
try { init(); } catch (e) { fatal('Gagal memulai: ' + (e && e.message ? e.message : e)); }
