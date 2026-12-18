// rig-tools.js — Import Rig (GLB/FBX) + auto-skin + Export GLB pilihan.
// Modul ini sengaja dipisah dari app.js. app.js hanya memberi konteks:
// state, rig, fungsi refresh UI, history, animator, dan loader GLB.

import * as THREE from 'three';
import { BONE_KEYS } from './rig.js';
import { mapSourceBones, parseFBXBinary, props70, localQuat, slugify } from './clip-converter.js';

const $ = s => document.querySelector(s);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const nextFrame = () => new Promise(r => requestAnimationFrame(r));
const normName = s => String(s || '').toLowerCase().replace(/^.*[:|]/, '').replace(/[^a-z0-9]/g, '');
const cleanFile = s => slugify(String(s || 'karakter').replace(/\.[^.]+$/, '')) || 'karakter';

function descriptor(name, type, position, quaternion, scale) {
  return {
    name: name || 'bone', type,
    position: position ? position.clone() : new THREE.Vector3(),
    quaternion: quaternion ? quaternion.clone() : new THREE.Quaternion(),
    scale: scale ? scale.clone() : new THREE.Vector3(1, 1, 1),
    children: [], parent: null
  };
}
function finishSource(kind, roots, extra = {}) {
  const all = [];
  const walk = (d, parent, depth) => {
    d.parent = parent; d.depth = depth; all.push(d);
    d.children.forEach(c => walk(c, d, depth + 1));
  };
  roots.forEach(r => walk(r, null, 0));
  const bones = all.filter(d => d.type === 'bone');
  if (!bones.length) throw new Error('File ini tidak punya tulang (skeleton).');
  const autoMap = mapSourceBones(bones.map(d => ({ name: d.name, depth: d.depth, ref: d })));
  const found = BONE_KEYS.filter(k => autoMap[k]);
  return { kind, roots, all, bones, autoMap, found, missing: BONE_KEYS.filter(k => !autoMap[k]), ...extra };
}

async function parseRigGLB(buffer, loader) {
  const gltf = await new Promise((res, rej) => loader.parse(buffer, '', res, rej));
  const scene = gltf.scene;
  scene.updateMatrixWorld(true);
  const hasBone = o => {
    let yes = !!o.isBone;
    o.traverse(n => { if (n.isBone) yes = true; });
    return yes;
  };
  const make = o => {
    const d = descriptor(o.name, o.isBone ? 'bone' : 'group', o.position, o.quaternion, o.scale);
    for (const c of o.children) if (hasBone(c)) d.children.push(make(c));
    return d;
  };
  const roots = scene.children.filter(hasBone).map(make);
  let meshBounds = null;
  const box = new THREE.Box3(), tmp = new THREE.Box3();
  scene.traverse(o => {
    if (o.isMesh && o.geometry) {
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      tmp.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
      if (isFinite(tmp.min.x)) box.union(tmp);
    }
  });
  if (!box.isEmpty()) meshBounds = box;
  return finishSource('GLB', roots, { meshBounds, animations: (gltf.animations || []).length });
}

async function parseRigFBX(buffer) {
  const { roots } = await parseFBXBinary(buffer);
  const objectsNode = roots.find(r => r.name === 'Objects');
  const connectionsNode = roots.find(r => r.name === 'Connections');
  if (!objectsNode || !connectionsNode) throw new Error('Struktur FBX tidak lengkap (Objects/Connections tidak ada).');

  let unitScale = 0.01;
  const gs = roots.find(r => r.name === 'GlobalSettings');
  if (gs) {
    const p = props70(gs);
    if (p['UnitScaleFactor']) unitScale = p['UnitScaleFactor'][0] / 100;
    const up = p['UpAxis'] ? p['UpAxis'][0] : 1;
    if (up !== 1) throw new Error('FBX ini UpAxis-nya bukan Y. Export ulang dengan Y-up (standar Mixamo).');
  }

  const models = new Map();
  for (const o of objectsNode.children) {
    if (o.name !== 'Model') continue;
    const type = String(o.props[2] || '');
    if (!['LimbNode', 'Null', 'Root'].includes(type)) continue;
    const name = String(o.props[1] || '').split('\x00')[0];
    models.set(o.props[0], { id: o.props[0], name, type, props: props70(o), parent: null, children: [] });
  }
  if (!models.size) throw new Error('FBX ini tidak punya tulang LimbNode.');
  for (const c of connectionsNode.children) {
    if (c.name !== 'C' || c.props.length < 3) continue;
    const [kind, childId, parentId] = c.props;
    if (kind === 'OO' && models.has(childId) && models.has(parentId)) {
      models.get(childId).parent = models.get(parentId);
      models.get(parentId).children.push(models.get(childId));
    }
  }
  const make = m => {
    const t = m.props['Lcl Translation'] || [0, 0, 0];
    const r = m.props['Lcl Rotation'] || [0, 0, 0];
    const s = m.props['Lcl Scaling'] || [100, 100, 100];
    const d = descriptor(
      m.name, m.type === 'LimbNode' ? 'bone' : 'group',
      new THREE.Vector3((t[0] || 0) * unitScale, (t[1] || 0) * unitScale, (t[2] || 0) * unitScale),
      localQuat(m, r),
      new THREE.Vector3((s[0] || 100) / 100, (s[1] || 100) / 100, (s[2] || 100) / 100)
    );
    d.children = m.children.map(make);
    return d;
  };
  const rootsDesc = [...models.values()].filter(m => !m.parent).map(make);
  return finishSource('FBX', rootsDesc, { meshBounds: null, animations: 0 });
}

export function createRigTools(ctx) {
  const S = ctx.S;
  const esc = ctx.esc || (s => String(s));
  const state = {
    source: null, sourceName: '', preview: null, previewGroup: new THREE.Group(),
    importMode: 'replace', attachMode: 'auto', scope: 'full', rotation: 0,
    lastBones: [], lastEntry: null, exportMode: 'modelRigAnim', animChoices: []
  };
  state.previewGroup.name = '__preview_import_rig';
  ctx.scene.add(state.previewGroup);

  const el = id => document.getElementById(id);
  const inHolder = o => ctx.inHolder(o);
  const isProp = o => /^prop_/.test(o.name || '');
  const modelMeshes = () => {
    const out = [];
    if (S.holder) S.holder.traverse(o => { if (o.isMesh && !isProp(o) && !(o.userData && o.userData.manual)) out.push(o); });
    return out;
  };
  const allMeshes = () => {
    const out = [];
    if (S.holder) S.holder.traverse(o => { if (o.isMesh && !isProp(o)) out.push(o); });
    return out;
  };
  function targetBounds() {
    const box = new THREE.Box3(), tmp = new THREE.Box3();
    if (!S.holder) return box;
    S.holder.updateMatrixWorld(true);
    for (const m of modelMeshes()) {
      if (!m.geometry) continue;
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      tmp.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld);
      if (isFinite(tmp.min.x)) box.union(tmp);
    }
    if (box.isEmpty()) box.setFromObject(S.holder, true);
    return box;
  }

  /* ---------------- Snapshot untuk undo/redo import & tempel ulang ---------------- */
  function captureState() {
    const objects = [];
    if (S.holder) {
      S.holder.traverse(o => {
        if (o === S.holder) return;
        let depth = 0; for (let p = o.parent; p && p !== S.holder; p = p.parent) depth++;
        objects.push({
          obj: o, parent: o.parent, index: o.parent ? o.parent.children.indexOf(o) : 0, depth,
          name: o.name, pos: o.position.clone(), quat: o.quaternion.clone(), scale: o.scale.clone(),
          visible: o.visible, userData: { ...(o.userData || {}) }
        });
      });
    }
    return {
      objects,
      meshes: allMeshes().map(m => ({
        mesh: m, geometry: m.geometry, skeleton: m.skeleton || null,
        bindMatrix: m.bindMatrix ? m.bindMatrix.clone() : null,
        bindMatrixInverse: m.bindMatrixInverse ? m.bindMatrixInverse.clone() : null
      })),
      map: { ...(S.rig ? S.rig.map : {}) }, method: S.rig ? S.rig.method : '',
      sel: ctx.getManualSel(), parent: ctx.getManualParent()
    };
  }
  function restoreState(st) {
    if (!S.holder || !S.rig) return;
    ctx.stopAnimasi(); ctx.setApose(false); ctx.detachProps();
    const keep = new Set(st.objects.map(x => x.obj));
    const current = [];
    S.holder.traverse(o => { if (o !== S.holder && !keep.has(o)) current.push(o); });
    for (const o of current.reverse()) if (o.parent) o.parent.remove(o);
    S.holder.clear();
    const sorted = st.objects.slice().sort((a, b) => a.depth - b.depth || a.index - b.index);
    for (const it of sorted) {
      const parent = it.parent === S.holder || st.objects.some(x => x.obj === it.parent) ? it.parent : S.holder;
      parent.add(it.obj);
      it.obj.name = it.name; it.obj.position.copy(it.pos); it.obj.quaternion.copy(it.quat);
      it.obj.scale.copy(it.scale); it.obj.visible = it.visible; it.obj.userData = { ...it.userData };
    }
    for (const m of st.meshes) {
      m.mesh.geometry = m.geometry;
      if (m.mesh.isSkinnedMesh) {
        m.mesh.skeleton = m.skeleton;
        if (m.bindMatrix) m.mesh.bindMatrix.copy(m.bindMatrix);
        if (m.bindMatrixInverse) m.mesh.bindMatrixInverse.copy(m.bindMatrixInverse);
        if (m.skeleton && m.skeleton.update) m.skeleton.update();
      }
    }
    S.holder.updateMatrixWorld(true);
    S.rig.collect();
    S.rig.map = {};
    for (const k in st.map) if (st.map[k] && inHolder(st.map[k])) S.rig.map[k] = st.map[k];
    S.rig.method = st.method || S.rig.method;
    S.rig.saveRest();
    ctx.setManualSel(st.sel && inHolder(st.sel) ? st.sel : null);
    ctx.setManualParent(st.parent && inHolder(st.parent) ? st.parent : S.holder);
    ctx.buildMarkers(); ctx.refreshMap(); ctx.refreshManual(); ctx.attachProps();
    syncImportStatus();
  }
  function pushStateHistory(label, before, after) {
    const entry = {
      label, selBefore: before.sel, selAfter: after.sel,
      undo: () => restoreState(before), redo: () => restoreState(after)
    };
    ctx.pushHistory(entry);
    return entry;
  }

  /* ---------------- Bangun & fit rig sumber ---------------- */
  function selectedDescriptors(source, scope) {
    if (scope !== 'core') return new Set(source.all);
    const keep = new Set();
    for (const k of BONE_KEYS) {
      let d = source.autoMap[k];
      while (d) { keep.add(d); d = d.parent; }
    }
    return keep;
  }
  function buildTree(source, scope, allocateName) {
    const keep = selectedDescriptors(source, scope);
    const byDesc = new Map(), bones = [];
    const make = d => {
      if (!keep.has(d)) return null;
      const obj = d.type === 'bone' ? new THREE.Bone() : new THREE.Group();
      obj.name = allocateName ? allocateName(d.name) : d.name;
      obj.position.copy(d.position); obj.quaternion.copy(d.quaternion); obj.scale.copy(d.scale);
      obj.userData.importedRig = true;
      obj.userData.sourceName = d.name;
      byDesc.set(d, obj);
      if (obj.isBone) bones.push(obj);
      for (const c of d.children) { const co = make(c); if (co) obj.add(co); }
      return obj;
    };
    const wrapper = new THREE.Group();
    wrapper.name = 'Rig_Import';
    wrapper.userData.importedRig = true;
    for (const r of source.roots) { const o = make(r); if (o) wrapper.add(o); }
    const map = {};
    for (const k of BONE_KEYS) if (source.autoMap[k] && byDesc.has(source.autoMap[k])) map[k] = byDesc.get(source.autoMap[k]);
    return { wrapper, bones, map, byDesc };
  }
  function fitTree(tree, source, parent) {
    const fitAuto = !el('rigImportFit') || el('rigImportFit').checked;
    const manualScale = el('rigImportScale') ? (+el('rigImportScale').value || 100) / 100 : 1;
    const target = targetBounds();
    if (target.isEmpty()) target.set(new THREE.Vector3(-0.3, 0, -0.3), new THREE.Vector3(0.3, 1.7, 0.3));
    const tSize = target.getSize(new THREE.Vector3()), tCenter = target.getCenter(new THREE.Vector3());
    tree.wrapper.position.set(0, 0, 0); tree.wrapper.quaternion.identity(); tree.wrapper.scale.setScalar(1);
    tree.wrapper.updateMatrixWorld(true);
    const boneBox = new THREE.Box3();
    const p = new THREE.Vector3();
    for (const b of tree.bones) { b.getWorldPosition(p); boneBox.expandByPoint(p); }
    let minY, maxY;
    if (source.meshBounds && !source.meshBounds.isEmpty()) {
      minY = source.meshBounds.min.y; maxY = source.meshBounds.max.y;
    } else {
      const span = Math.max(boneBox.max.y - boneBox.min.y, 0.001);
      minY = boneBox.min.y - span * 0.04;
      maxY = boneBox.max.y + span * 0.07;
    }
    const sourceH = Math.max(maxY - minY, 0.001);
    const scale = (fitAuto && tSize.y > 0 ? tSize.y / sourceH : 1) * manualScale;
    tree.wrapper.scale.setScalar(scale);
    tree.wrapper.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(state.rotation));
    tree.wrapper.updateMatrixWorld(true);
    const anchor = tree.map.hips || tree.bones[0];
    anchor.getWorldPosition(p);
    const desiredY = target.min.y + (p.y / scale - minY) * scale;
    tree.wrapper.position.x += tCenter.x - p.x;
    tree.wrapper.position.z += tCenter.z - p.z;
    tree.wrapper.position.y += desiredY - p.y;
    tree.wrapper.updateMatrixWorld(true);
    if (parent) {
      parent.updateMatrixWorld(true);
      tree.wrapper.updateMatrix();
      const local = new THREE.Matrix4().copy(parent.matrixWorld).invert().multiply(tree.wrapper.matrix);
      local.decompose(tree.wrapper.position, tree.wrapper.quaternion, tree.wrapper.scale);
      tree.wrapper.updateMatrixWorld(true);
    }
    return tree;
  }
  function clearPreview() {
    for (const o of state.previewGroup.children) {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    }
    state.previewGroup.clear();
    state.preview = null;
  }
  function refreshPreview() {
    clearPreview();
    if (!state.source || !S.holder) return;
    const tree = fitTree(buildTree(state.source, state.scope, null), state.source, ctx.scene);
    state.preview = tree;
    const pts = [], joints = [], a = new THREE.Vector3(), b = new THREE.Vector3();
    for (const bone of tree.bones) {
      bone.getWorldPosition(a); joints.push(a.x, a.y, a.z);
      let parentBone = bone.parent;
      while (parentBone && !parentBone.isBone) parentBone = parentBone.parent;
      if (parentBone) {
        parentBone.getWorldPosition(b);
        bone.parent.getWorldPosition(b);
        pts.push(b.x, b.y, b.z, a.x, a.y, a.z);
      }
    }
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const lines = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ color: 0x7CFC98, depthTest: false, transparent: true, opacity: 0.95 }));
    lines.renderOrder = 20;
    const jointGeo = new THREE.BufferGeometry();
    jointGeo.setAttribute('position', new THREE.Float32BufferAttribute(joints, 3));
    const dots = new THREE.Points(jointGeo, new THREE.PointsMaterial({ color: 0xF2C14E, size: 9, sizeAttenuation: false, depthTest: false, transparent: true, opacity: 0.95 }));
    dots.renderOrder = 21;
    state.previewGroup.add(lines, dots);
    syncImportInfo();
  }

  /* ---------------- Skinning ---------------- */
  function boneKeyOf(bone, map) {
    for (const k of BONE_KEYS) if (map[k] === bone) return k;
    return null;
  }
  function segmentList(bones, map) {
    const segs = [], a = new THREE.Vector3(), b = new THREE.Vector3();
    const skip = bone => /(end|tip|finger|thumb|toe)/i.test(bone.userData.sourceName || bone.name || '');
    bones.forEach((bone, index) => {
      if (skip(bone)) return;
      bone.getWorldPosition(a);
      const kids = bone.children.filter(c => c.isBone && bones.includes(c) && !skip(c));
      if (kids.length) {
        for (const kid of kids) { kid.getWorldPosition(b); segs.push({ index, bone, key: boneKeyOf(bone, map), a: a.clone(), b: b.clone() }); }
      } else {
        const dir = new THREE.Vector3(0, 1, 0);
        if (bone.parent && bone.parent.isBone) {
          bone.parent.getWorldPosition(b); dir.subVectors(a, b);
          if (dir.lengthSq() < 1e-8) dir.set(0, 1, 0); else dir.normalize();
        }
        segs.push({ index, bone, key: boneKeyOf(bone, map), a: a.clone(), b: a.clone().addScaledVector(dir, 0.07) });
      }
    });
    return segs;
  }
  function distSegSq(p, a, b) {
    const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
    const apx = p.x - a.x, apy = p.y - a.y, apz = p.z - a.z;
    const den = abx * abx + aby * aby + abz * abz;
    const t = den > 1e-12 ? clamp((apx * abx + apy * aby + apz * abz) / den, 0, 1) : 0;
    const dx = apx - abx * t, dy = apy - aby * t, dz = apz - abz * t;
    return dx * dx + dy * dy + dz * dz;
  }
  async function computeAutoWeights(mesh, bones, map, progress) {
    const pos = mesh.geometry.attributes.position;
    const count = pos.count;
    const idx = new Uint16Array(count * 4), wgt = new Float32Array(count * 4);
    const segs = segmentList(bones, map);
    const bounds = targetBounds(), center = bounds.getCenter(new THREE.Vector3());
    const keyY = {};
    for (const k of BONE_KEYS) if (map[k]) keyY[k] = map[k].getWorldPosition(new THREE.Vector3()).y;
    const leftSign = map.handL ? (Math.sign(map.handL.getWorldPosition(new THREE.Vector3()).x - center.x) || 1) : 1;
    const yNeck = keyY.neck !== undefined ? keyY.neck : (keyY.head !== undefined && keyY.chest !== undefined ? (keyY.head + keyY.chest) / 2 : undefined);
    const shoulderKey = BONE_KEYS.find(k => map[k] && /upper.?arm/i.test(k)) || BONE_KEYS.find(k => map[k] && /arm/i.test(k) && !/fore/i.test(k)) || BONE_KEYS.find(k => map[k] && /shoulder/i.test(k));
    const shoulderBone = shoulderKey ? map[shoulderKey] : null;
    const shoulderHalfX = shoulderBone ? Math.abs(shoulderBone.getWorldPosition(new THREE.Vector3()).x - center.x) : 0;
    const isArmKey = k => !!k && /(shoulder|arm|elbow|wrist|hand)/i.test(k);
    const v = new THREE.Vector3();
    mesh.updateWorldMatrix(true, false);
    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      const bestIdx = [0, 0, 0, 0], bestScore = [0, 0, 0, 0];
      const dxAxis = Math.abs(v.x - center.x);
      for (const s of segs) {
        const len = s.a.distanceTo(s.b);
        const radius = s.key === 'head' && shoulderHalfX ? Math.max(clamp(len * 0.55, 0.035, 0.16), shoulderHalfX * 0.9) : clamp(len * 0.55, 0.035, 0.16);
        const d2 = distSegSq(v, s.a, s.b);
        let score = 1 / (1 + Math.pow(d2 / (radius * radius), 2));
        const side = s.key && s.key.endsWith('L') ? leftSign : s.key && s.key.endsWith('R') ? -leftSign : 0;
        if (side && Math.abs(v.x - center.x) > 0.03 && Math.sign(v.x - center.x) !== side) score *= 0.12;
        if ((s.key === 'head' || s.key === 'neck') && keyY.chest !== undefined && v.y < keyY.chest - 0.05) score *= 0.05;
        if (yNeck !== undefined && v.y > yNeck) {
          if (isArmKey(s.key)) score *= 0.001;
          else if (s.key === 'head') score *= 4;
          else if (s.key === 'neck') score *= 0.35;
          else if (s.key === 'chest' || s.key === 'spine' || s.key === 'hips') score *= 0.02;
        } else if (isArmKey(s.key) && shoulderHalfX && dxAxis < shoulderHalfX) {
          const t = dxAxis / shoulderHalfX;
          score *= t < 0.55 ? 0.02 : 0.02 + (t - 0.55) / 0.45 * 0.98;
        }
        if (s.key && s.key.startsWith('foot') && keyY.legL !== undefined && v.y > keyY.legL + 0.08) score *= 0.05;
        if (s.key && (s.key.startsWith('upLeg') || s.key.startsWith('leg')) && keyY.hips !== undefined && v.y > keyY.hips + 0.02) score *= 0.03;
        if (['hips', 'spine', 'chest'].includes(s.key) && Math.abs(v.x - center.x) > 0.34) score *= 0.25;
        let slot = -1;
        for (let j = 0; j < 4; j++) if (bestIdx[j] === s.index) { slot = j; break; }
        if (slot >= 0) { if (score > bestScore[slot]) bestScore[slot] = score; continue; }
        let minSlot = 0;
        for (let j = 1; j < 4; j++) if (bestScore[j] < bestScore[minSlot]) minSlot = j;
        if (score > bestScore[minSlot]) { bestIdx[minSlot] = s.index; bestScore[minSlot] = score; }
      }
      const sum = bestScore.reduce((a, b) => a + b, 0) || 1;
      for (let j = 0; j < 4; j++) { idx[i * 4 + j] = bestIdx[j]; wgt[i * 4 + j] = bestScore[j] / sum; }
      if (progress && i % 6000 === 5999) { progress((i + 1) / count); await nextFrame(); }
    }
    return { idx, wgt };
  }
  function applyWeights(mesh, bones, weights) {
    let target = mesh;
    const geo = mesh.geometry.clone();
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(weights.idx, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights.wgt, 4));
    if (!mesh.isSkinnedMesh) {
      target = new THREE.SkinnedMesh(geo, mesh.material);
      target.name = mesh.name; target.position.copy(mesh.position); target.quaternion.copy(mesh.quaternion);
      target.scale.copy(mesh.scale); target.visible = mesh.visible; target.userData = { ...mesh.userData };
      target.castShadow = mesh.castShadow; target.receiveShadow = mesh.receiveShadow; target.renderOrder = mesh.renderOrder; target.layers.mask = mesh.layers.mask;
      if (mesh.morphTargetInfluences) target.morphTargetInfluences = mesh.morphTargetInfluences.slice();
      for (const child of mesh.children.slice()) target.add(child);
      target.frustumCulled = false;
      const parent = mesh.parent, at = parent ? parent.children.indexOf(mesh) : -1;
      if (parent) { parent.remove(mesh); parent.add(target); parent.children.splice(parent.children.indexOf(target), 1); parent.children.splice(at, 0, target); }
    } else {
      mesh.geometry = geo; mesh.frustumCulled = false;
    }
    return target;
  }
  async function autoSkin(meshes, bones, map, label) {
    const out = [];
    for (let i = 0; i < meshes.length; i++) {
      const weights = await computeAutoWeights(meshes[i], bones, map, f => {
        ctx.showLoading((label || 'Menempelkan rig ke mesh') + ' ' + Math.round(((i + f) / meshes.length) * 100) + '%…');
      });
      out.push(applyWeights(meshes[i], bones, weights));
    }
    S.holder.updateMatrixWorld(true);
    for (const m of out) m.bind(new THREE.Skeleton(bones));
    return out;
  }
  function transferWeights(mesh, oldData, bones, correspondence) {
    const pos = mesh.geometry.attributes.position, count = pos.count;
    const idx = new Uint16Array(count * 4), wgt = new Float32Array(count * 4);
    const oldIdx = oldData.index, oldWgt = oldData.weight;
    for (let i = 0; i < count; i++) {
      const combined = new Map();
      for (let j = 0; j < 4; j++) {
        const oldBone = oldData.bones[oldIdx[i * 4 + j]];
        const newBone = correspondence.get(oldBone) || bones[0];
        const ni = Math.max(0, bones.indexOf(newBone));
        combined.set(ni, (combined.get(ni) || 0) + (oldWgt ? oldWgt[i * 4 + j] : (j === 0 ? 1 : 0)));
      }
      const top = [...combined.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
      const sum = top.reduce((a, x) => a + x[1], 0) || 1;
      top.forEach((x, j) => { idx[i * 4 + j] = x[0]; wgt[i * 4 + j] = x[1] / sum; });
    }
    return { idx, wgt };
  }

  /* ---------------- Import rig ---------------- */
  function syncImportInfo() {
    const info = el('rigImportInfo'), apply = el('rigImportApply');
    if (!info) return;
    const hasRig = !!(S.rig && S.rig.bones.length);
    const hasSkin = modelMeshes().some(m => m.isSkinnedMesh && m.skeleton);
    document.querySelectorAll('[data-rig-import-mode]').forEach(b => {
      b.classList.toggle('on', b.dataset.rigImportMode === state.importMode);
      if (b.dataset.rigImportMode === 'add') b.disabled = !hasRig;
      const small = b.querySelector('small');
      if (small && b.dataset.rigImportMode === 'replace') small.textContent = hasRig ? 'Rig lama diganti rig dari file.' : 'Pasang rig ini ke model kosong.';
    });
    document.querySelectorAll('[data-rig-attach]').forEach(b => {
      b.classList.toggle('on', b.dataset.rigAttach === state.attachMode);
      if (b.dataset.rigAttach === 'transfer') b.disabled = !hasSkin;
      if (b.dataset.rigAttach === 'bones') b.disabled = state.importMode === 'replace' && hasSkin;
    });
    if (state.attachMode === 'transfer' && !hasSkin) state.attachMode = 'auto';
    if (state.attachMode === 'bones' && state.importMode === 'replace' && hasSkin) state.attachMode = 'transfer';
    document.querySelectorAll('[data-rig-scope]').forEach(b => b.classList.toggle('on', b.dataset.rigScope === state.scope));
    document.querySelectorAll('[data-rig-rot]').forEach(b => b.classList.toggle('on', +b.dataset.rigRot === state.rotation));
    if (!state.source) {
      info.innerHTML = hasRig
        ? 'Model ini sudah punya <b>' + S.rig.bones.length + ' tulang</b>. Pilih file rig, nanti ada preview hijau sebelum diterapkan.'
        : 'Model ini belum punya rig. Pilih file rig, nanti ada preview hijau sebelum diterapkan.';
      if (apply) apply.disabled = true;
      return;
    }
    const s = state.source;
    info.innerHTML = '<b>' + esc(state.sourceName) + '</b><br>' + s.kind + ' · ' + s.bones.length + ' tulang · ' +
      s.found.length + '/19 sendi terdeteksi' + (s.animations ? ' · ' + s.animations + ' klip di file (tidak ikut diimpor)' : '') +
      (s.missing.length ? '<br>Belum terdeteksi: ' + esc(s.missing.map(k => ctx.BONE_LABELS[k]).join(', ')) : '<br>Semua sendi utama ketemu.');
    if (apply) apply.disabled = false;
  }
  function syncImportStatus() {
    const box = el('rigImportStatus');
    if (!box) return;
    const canUndo = state.lastEntry && ctx.historyTop && ctx.historyTop() === state.lastEntry;
    box.classList.toggle('hidden', !state.lastBones.length);
    const undo = el('rigImportUndo'), reskin = el('rigReskin');
    if (undo) undo.disabled = !canUndo;
    if (reskin) reskin.disabled = !state.lastBones.some(b => inHolder(b));
  }
  async function loadRigFile(file) {
    if (!S.holder) { ctx.toast('Muat model dulu.'); return; }
    const ext = file.name.split('.').pop().toLowerCase();
    if (!['glb', 'gltf', 'fbx'].includes(ext)) { ctx.toast('File rig harus .glb atau .fbx.', 5000); return; }
    ctx.showLoading('Membaca rig ' + file.name + '…');
    try {
      const buf = await file.arrayBuffer();
      state.source = ext === 'fbx' ? await parseRigFBX(buf) : await parseRigGLB(buf, ctx.gltfLoader);
      state.sourceName = file.name;
      if (!(S.rig && S.rig.bones.length)) state.importMode = 'replace';
      if (state.source.found.length < 8) ctx.toast('Sendi yang terdeteksi cuma ' + state.source.found.length + '/19. Preview tetap ditampilkan, mapping bisa dibetulkan setelah import.', 6500);
      refreshPreview();
      el('rigImportPanel').classList.remove('hidden');
    } catch (err) {
      state.source = null; clearPreview(); syncImportInfo();
      ctx.toast('Gagal membaca rig: ' + (err && err.message ? err.message : err), 6500);
    } finally { ctx.hideLoading(); }
  }
  function correspondence(oldBones, oldMap, newBones, newMap) {
    const byName = new Map();
    for (const b of newBones) if (!byName.has(normName(b.userData.sourceName || b.name))) byName.set(normName(b.userData.sourceName || b.name), b);
    const out = new Map();
    const resolve = old => {
      if (!old) return newMap.hips || newBones[0];
      if (out.has(old)) return out.get(old);
      let found = byName.get(normName(old.name));
      if (!found) {
        const key = BONE_KEYS.find(k => oldMap[k] === old);
        if (key && newMap[key]) found = newMap[key];
      }
      if (!found && old.parent && old.parent.isBone) found = resolve(old.parent);
      found = found || newMap.hips || newBones[0];
      out.set(old, found);
      return found;
    };
    oldBones.forEach(resolve);
    return out;
  }
  async function applyImport() {
    if (!state.source || !S.holder || !S.rig) return;
    const hasRig = S.rig.bones.length > 0;
    const mode = hasRig ? state.importMode : 'replace';
    const meshesBefore = modelMeshes();
    const hasSkin = meshesBefore.some(m => m.isSkinnedMesh && m.skeleton);
    if (mode === 'replace' && hasSkin && state.attachMode === 'bones') {
      ctx.toast('Mode hanya tulang tidak bisa dipakai saat rig lama ditimpa dan mesh sudah punya skin. Pilih pindahkan weight atau tempel otomatis.', 6500);
      return;
    }
    ctx.prepareEditPose(); ctx.detachProps();
    const before = captureState();
    const oldBones = S.rig.bones.slice(), oldMap = { ...S.rig.map };
    const oldSkin = new Map();
    for (const m of meshesBefore) if (m.isSkinnedMesh && m.skeleton && m.geometry.attributes.skinIndex) {
      oldSkin.set(m, {
        bones: m.skeleton.bones.slice(),
        index: m.geometry.attributes.skinIndex.array.slice(),
        weight: m.geometry.attributes.skinWeight ? m.geometry.attributes.skinWeight.array.slice() : null
      });
    }
    const preserve = !el('rigImportPreserve') || el('rigImportPreserve').checked;
    const manualRoots = ctx.manualObjects().filter(o => !(o.parent && o.parent.userData && o.parent.userData.manual));
    const manualInfo = manualRoots.map(o => {
      let p = o.parent;
      while (p && !p.isBone) p = p.parent;
      return { obj: o, oldParentBone: p };
    });

    const used = new Set();
    if (mode === 'add' || preserve) S.holder.traverse(o => { if (o.name) used.add(o.name); });
    const allocateName = raw => {
      let name = String(raw || 'bone').trim() || 'bone';
      if (!used.has(name)) { used.add(name); return name; }
      let i = 2;
      while (used.has(name + '_' + i)) i++;
      name = name + '_' + i; used.add(name); return name;
    };
    const tree = fitTree(buildTree(state.source, state.scope, allocateName), state.source, S.holder);
    const corr = correspondence(oldBones, oldMap, tree.bones, tree.map);

    ctx.showLoading('Memasang rig…');
    try {
      if (!preserve) for (const o of manualRoots) if (o.parent) o.parent.remove(o);
      if (mode === 'replace' && oldBones.length) {
        const oldSet = new Set(oldBones);
        const pruneOld = old => {
          for (const child of old.children.slice()) {
            if (oldSet.has(child)) pruneOld(child);
            else { S.holder.attach(child); prune(child); }
          }
          if (old.parent) old.parent.remove(old);
        };
        const prune = node => {
          for (const child of node.children.slice()) {
            if (oldSet.has(child)) pruneOld(child);
            else prune(child);
          }
        };
        prune(S.holder);
      }
      S.holder.add(tree.wrapper);
      S.holder.updateMatrixWorld(true);

      if (preserve) {
        for (const info of manualInfo) {
          if (!inHolder(info.obj)) continue;
          const target = info.oldParentBone ? corr.get(info.oldParentBone) : null;
          if (target && info.obj.parent !== target) target.attach(info.obj);
        }
      }

      const meshes = modelMeshes();
      if (state.attachMode === 'auto') {
        await autoSkin(meshes, tree.bones, tree.map, 'Menempelkan rig ke mesh');
      } else if (state.attachMode === 'transfer') {
        const converted = [], needAuto = [];
        for (const m of meshes) {
          const data = oldSkin.get(m);
          if (data) converted.push(applyWeights(m, tree.bones, transferWeights(m, data, tree.bones, corr)));
          else needAuto.push(m);
        }
        if (needAuto.length) converted.push(...await autoSkin(needAuto, tree.bones, tree.map, 'Menempelkan mesh tanpa skin'));
        S.holder.updateMatrixWorld(true);
        for (const m of converted) m.bind(new THREE.Skeleton(tree.bones));
      }

      S.rig.collect();
      S.rig.map = { ...tree.map };
      S.rig.method = 'import rig ' + state.source.kind;
      S.rig.saveRest();
      state.lastBones = tree.bones.slice();
      ctx.setManualSel(tree.map.hips || tree.bones[0] || null);
      ctx.setManualParent(tree.map.hips || tree.bones[0] || S.holder);
      ctx.buildMarkers(); ctx.refreshMap(); ctx.refreshManual(); ctx.attachProps();
      const after = captureState();
      state.lastEntry = pushStateHistory('Import Rig ' + state.sourceName, before, after);
      clearPreview();
      el('rigImportPanel').classList.add('hidden');
      syncImportStatus();
      ctx.toast('Rig terpasang: ' + tree.bones.length + ' tulang, ' + Object.keys(tree.map).length + '/19 sendi terpetakan. Geser titiknya lewat Edit Rangka kalau belum pas.', 6500);
    } catch (err) {
      restoreState(before);
      ctx.toast('Import rig gagal, model dikembalikan seperti semula: ' + (err && err.message ? err.message : err), 7000);
    } finally { ctx.hideLoading(); }
  }
  async function reskin() {
    const bones = state.lastBones.filter(b => inHolder(b));
    if (!bones.length || !S.holder) { ctx.toast('Belum ada rig hasil import untuk ditempel ulang.'); return; }
    ctx.prepareEditPose(); ctx.detachProps();
    const before = captureState();
    ctx.showLoading('Menempel ulang rig ke mesh…');
    try {
      await autoSkin(modelMeshes(), bones, S.rig.map, 'Menempel ulang rig ke mesh');
      S.rig.collect(); S.rig.saveRest();
      ctx.buildMarkers(); ctx.refreshMap(); ctx.refreshManual(); ctx.attachProps();
      const after = captureState();
      state.lastEntry = pushStateHistory('Tempel Ulang Rig ke Mesh', before, after);
      syncImportStatus();
      ctx.toast('Rig ditempel ulang mengikuti posisi tulang sekarang.');
    } catch (err) {
      restoreState(before);
      ctx.toast('Tempel ulang gagal, model dikembalikan: ' + (err && err.message ? err.message : err), 6500);
    } finally { ctx.hideLoading(); }
  }

  /* ---------------- Export GLB ---------------- */
  function refreshAnimChoices() {
    const box = el('glbAnimList');
    if (!box) return;
    const choices = [];
    if (S.previewClip) choices.push({ id: '__preview', kind: 'clip', data: S.previewClip, label: 'Preview: ' + (S.previewClip.label || 'Clip'), group: 'Preview' });
    for (const c of S.library || []) choices.push({ id: c.id, kind: 'clip', data: c, label: c.label || c.id, group: 'Library Convert' });
    for (const p of ctx.presets || []) choices.push({ id: p.id, kind: 'preset', data: p, label: p.label || p.id, group: p.grup || 'Preset Prosedural' });
    state.animChoices = choices;
    if (!choices.length) { box.innerHTML = '<div class="hint">Belum ada animasi. Simpan clip ke library atau pakai preset prosedural.</div>'; return; }
    let lastGroup = '';
    box.innerHTML = choices.map((c, i) => {
      const head = c.group !== lastGroup ? '<div class="toolGroup">' + esc(c.group) + '</div>' : '';
      lastGroup = c.group;
      const checked = c.kind === 'clip' ? ' checked' : '';
      const dur = c.data.durasi ? ' · ' + Number(c.data.durasi).toFixed(1).replace('.', ',') + ' dtk' : '';
      return head + '<label class="toolCheck"><input type="checkbox" data-glb-anim="' + i + '"' + checked + '><span>' + esc(c.label) + '<small>' + esc(c.group + dur) + '</small></span></label>';
    }).join('');
  }
  function syncExportMode() {
    document.querySelectorAll('[data-glb-mode]').forEach(b => b.classList.toggle('on', b.dataset.glbMode === state.exportMode));
    const animBox = el('glbAnimBox');
    if (animBox) animBox.classList.toggle('hidden', !state.exportMode.includes('Anim'));
    const info = el('glbExportInfo');
    if (info) {
      const bones = S.rig ? S.rig.bones.length : 0, meshes = modelMeshes().length;
      const text = {
        modelRig: 'Model + rig, tanpa animasi. Cocok buat lanjut rigging atau pasang animasi di tempat lain.',
        modelRigAnim: 'Model + rig + animasi pilihan. Ini yang paling lengkap buat game.',
        rigOnly: 'Hanya skeleton, tanpa mesh. Cocok buat template rig.',
        rigAnim: 'Skeleton + animasi, tanpa mesh. Cocok buat file animasi yang nempel ke rig sama.'
      }[state.exportMode];
      info.innerHTML = '<b>' + bones + ' tulang · ' + meshes + ' mesh</b><br>' + text;
    }
  }
  function openExport(mode, onlyLabel) {
    if (!S.holder) { ctx.toast('Muat model dulu.'); return; }
    if (mode) state.exportMode = mode;
    const name = el('glbExportName');
    if (name && !name.value) name.value = cleanFile(S.modelName || 'karakter-bakso');
    refreshAnimChoices();
    if (onlyLabel) document.querySelectorAll('[data-glb-anim]').forEach(x => {
      x.checked = state.animChoices[+x.dataset.glbAnim].label === onlyLabel;
    });
    syncExportMode();
    el('glbExportPanel').classList.remove('hidden');
  }
  async function bakeChoice(choice) {
    const data = choice.data;
    const speed = choice.kind === 'clip' && data.kecepatan ? clamp(data.kecepatan, 0.1, 4) : 1;
    const duration = Math.max(0.1, (data.durasi || 4) / speed);
    const frames = clamp(Math.round(duration * 30) + 1, 2, 601);
    const times = [], tracks = {};
    for (const k of BONE_KEYS) if (S.rig.map[k]) tracks[k] = [];
    const hipsPos = [];
    ctx.stopAnimasi();
    ctx.setApose(choice.kind === 'preset');
    if (choice.kind === 'clip') ctx.animator.registerClip({ ...data, id: choice.id });
    if (!ctx.animator.setPose(choice.id, { blendDuration: 0 })) { ctx.setApose(false); S.rig.reset(); throw new Error('Animasi tidak ditemukan: ' + choice.label); }
    ctx.animator._blendT = 1;
    for (let i = 0; i < frames; i++) {
      const t = duration * i / (frames - 1);
      times.push(t);
      S.rig.reset();
      ctx.animator.time = t * speed;
      ctx.animator.update(0);
      for (const k in tracks) {
        const q = S.rig.map[k].quaternion;
        const arr = tracks[k], n = arr.length;
        const sign = n && (arr[n - 4] * q.x + arr[n - 3] * q.y + arr[n - 2] * q.z + arr[n - 1] * q.w) < 0 ? -1 : 1;
        arr.push(q.x * sign, q.y * sign, q.z * sign, q.w * sign);
      }
      if (S.rig.map.hips) {
        const p = S.rig.map.hips.position;
        hipsPos.push(p.x, p.y, p.z);
      }
      if (i % 120 === 119) await nextFrame();
    }
    ctx.stopAnimasi(); ctx.animator._blendT = 1; ctx.animator.update(0); ctx.setApose(false); S.rig.reset();
    return { choice, times, tracks, hipsPos };
  }
  async function exportGLB() {
    if (!S.holder || !S.rig) { ctx.toast('Belum ada model.'); return; }
    const mode = state.exportMode;
    const wantMesh = mode.startsWith('model');
    const wantAnim = mode.includes('Anim');
    if (!wantMesh && !S.rig.bones.length) { ctx.toast('Model ini belum punya rig. Import rig dulu.'); return; }
    const selected = wantAnim
      ? [...document.querySelectorAll('[data-glb-anim]:checked')].map(x => state.animChoices[+x.dataset.glbAnim]).filter(Boolean)
      : [];
    if (wantAnim && !selected.length) { ctx.toast('Pilih minimal satu animasi dulu.'); return; }
    if (wantAnim && !Object.keys(S.rig.map).length) { ctx.toast('Belum ada sendi terpetakan, animasi tidak bisa dibake.'); return; }

    const visibleProps = new Set();
    S.holder.traverse(o => { if (isProp(o) && o.visible) visibleProps.add(o.name); });
    ctx.showLoading('Menyiapkan GLB…');
    try {
      const baked = [];
      for (let i = 0; i < selected.length; i++) {
        ctx.showLoading('Bake animasi ' + (i + 1) + '/' + selected.length + ': ' + selected[i].label + '…');
        baked.push(await bakeChoice(selected[i]));
      }
      ctx.prepareEditPose(); ctx.detachProps();
      const includePropsEarly = el('glbIncludeProps') && el('glbIncludeProps').checked;
      if (includePropsEarly && visibleProps.size) {
        ctx.attachProps();
        S.holder.traverse(o => { if (isProp(o)) o.visible = visibleProps.has(o.name); });
      }
      S.holder.updateMatrixWorld(true);

      const originals = [], clones = [];
      S.holder.traverse(o => originals.push(o));
      const root = S.holder.clone(true);
      root.traverse(o => clones.push(o));
      const cloneOf = new Map(originals.map((o, i) => [o, clones[i]]));
      const includeManualMesh = !el('glbIncludeManual') || el('glbIncludeManual').checked;
      const includeProps = el('glbIncludeProps') && el('glbIncludeProps').checked;
      for (const o of clones.slice().reverse()) {
        if (o === root) continue;
        const remove = (isProp(o) && (!includeProps || !o.visible)) ||
          (!wantMesh && o.isMesh) ||
          (o.isMesh && o.userData && o.userData.manual && !includeManualMesh);
        if (remove && o.parent) o.parent.remove(o);
      }
      const seen = new Set();
      root.traverse(o => {
        if (!o.name) o.name = o.isBone ? 'bone' : 'node';
        if (seen.has(o.name)) {
          let i = 2;
          while (seen.has(o.name + '_' + i)) i++;
          o.name = o.name + '_' + i;
        }
        seen.add(o.name);
      });
      if (wantMesh) {
        root.traverse(o => {
          if (!o.isSkinnedMesh || !o.skeleton) return;
          const bones = o.skeleton.bones.map(b => cloneOf.get(b)).filter(Boolean);
          if (bones.length !== o.skeleton.bones.length) throw new Error('Ada tulang skin di luar model, export dibatalkan supaya GLB tidak rusak.');
          if (bones.length === o.skeleton.bones.length) {
            const inverses = o.skeleton.boneInverses.map(m => m.clone());
            o.bind(new THREE.Skeleton(bones, inverses), o.bindMatrix.clone());
          }
          o.frustumCulled = false;
        });
      }
      const animations = baked.map(b => {
        const tracks = [];
        for (const k in b.tracks) {
          const cloneBone = cloneOf.get(S.rig.map[k]);
          if (cloneBone) tracks.push(new THREE.QuaternionKeyframeTrack(cloneBone.name + '.quaternion', b.times, b.tracks[k]));
        }
        if (b.hipsPos.length && S.rig.map.hips) {
          const cloneHips = cloneOf.get(S.rig.map.hips);
          if (cloneHips) tracks.push(new THREE.VectorKeyframeTrack(cloneHips.name + '.position', b.times, b.hipsPos));
        }
        return new THREE.AnimationClip(b.choice.label || b.choice.id, b.times[b.times.length - 1] || 0, tracks);
      });

      const base = cleanFile(el('glbExportName') ? el('glbExportName').value : 'karakter');
      root.name = base;
      const suffix = { modelRig: '-model-rig', modelRigAnim: '-model-rig-animasi', rigOnly: '-rig', rigAnim: '-rig-animasi' }[mode];
      ctx.showLoading('Menulis file GLB…');
      const mod = await import('three/addons/exporters/GLTFExporter.js');
      const exporter = new mod.GLTFExporter();
      let result;
      if (exporter.parseAsync) result = await exporter.parseAsync(root, { binary: true, animations, trs: false });
      else result = await new Promise((res, rej) => exporter.parse(root, res, rej, { binary: true, animations, trs: false }));
      const blob = result instanceof ArrayBuffer ? new Blob([result], { type: 'model/gltf-binary' }) : new Blob([JSON.stringify(result)], { type: 'model/gltf+json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = base + suffix + '.glb';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      el('glbExportPanel').classList.add('hidden');
      ctx.attachProps();
      ctx.toast('GLB ter-export: ' + a.download + (animations.length ? ' · ' + animations.length + ' animasi' : ''), 5500);
    } catch (err) {
      ctx.attachProps();
      ctx.toast('Gagal export GLB: ' + (err && err.message ? err.message : err), 7000);
    } finally { ctx.hideLoading(); }
  }

  /* ---------------- Wiring UI ---------------- */
  function wire() {
    const file = el('rigImportFile');
    if (file) file.onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) loadRigFile(f); };
    const openImport = el('rigImportOpen');
    if (openImport) openImport.onclick = () => { syncImportInfo(); syncImportStatus(); refreshPreview(); el('rigImportPanel').classList.remove('hidden'); };
    const closeImport = el('rigImportClose');
    if (closeImport) closeImport.onclick = () => { clearPreview(); el('rigImportPanel').classList.add('hidden'); };
    const cancelImport = el('rigImportCancel');
    if (cancelImport) cancelImport.onclick = () => { state.source = null; clearPreview(); syncImportInfo(); el('rigImportPanel').classList.add('hidden'); };
    const apply = el('rigImportApply');
    if (apply) apply.onclick = applyImport;
    document.querySelectorAll('[data-rig-import-mode]').forEach(b => b.onclick = () => { state.importMode = b.dataset.rigImportMode; syncImportInfo(); });
    document.querySelectorAll('[data-rig-attach]').forEach(b => b.onclick = () => { state.attachMode = b.dataset.rigAttach; syncImportInfo(); });
    document.querySelectorAll('[data-rig-scope]').forEach(b => b.onclick = () => { state.scope = b.dataset.rigScope; refreshPreview(); syncImportInfo(); });
    document.querySelectorAll('[data-rig-rot]').forEach(b => b.onclick = () => { state.rotation = +b.dataset.rigRot; refreshPreview(); syncImportInfo(); });
    const fit = el('rigImportFit'); if (fit) fit.onchange = refreshPreview;
    const scale = el('rigImportScale');
    if (scale) scale.oninput = () => { el('rigImportScaleOut').textContent = scale.value + '%'; refreshPreview(); };
    const undo = el('rigImportUndo');
    if (undo) undo.onclick = () => {
      if (state.lastEntry && ctx.historyTop && ctx.historyTop() === state.lastEntry) ctx.undoHistory();
      else ctx.toast('Ada perubahan lain setelah import. Pakai Undo di Edit Rangka supaya urutannya aman.', 5500);
      syncImportStatus();
    };
    const reskinBtn = el('rigReskin');
    if (reskinBtn) reskinBtn.onclick = reskin;

    const openExportBtn = el('glbExportOpen');
    if (openExportBtn) openExportBtn.onclick = () => openExport('modelRigAnim');
    const closeExport = el('glbExportClose');
    if (closeExport) closeExport.onclick = () => el('glbExportPanel').classList.add('hidden');
    const cancelExport = el('glbExportCancel');
    if (cancelExport) cancelExport.onclick = () => el('glbExportPanel').classList.add('hidden');
    document.querySelectorAll('[data-glb-mode]').forEach(b => b.onclick = () => { state.exportMode = b.dataset.glbMode; syncExportMode(); });
    const all = el('glbAnimAll'), none = el('glbAnimNone'), clips = el('glbAnimClips');
    if (all) all.onclick = () => document.querySelectorAll('[data-glb-anim]').forEach(x => { x.checked = true; });
    if (none) none.onclick = () => document.querySelectorAll('[data-glb-anim]').forEach(x => { x.checked = false; });
    if (clips) clips.onclick = () => document.querySelectorAll('[data-glb-anim]').forEach(x => { x.checked = state.animChoices[+x.dataset.glbAnim].kind === 'clip'; });
    const doExport = el('glbExportDo');
    if (doExport) doExport.onclick = exportGLB;

    const oldExport = el('clipExportGLB');
    if (oldExport) oldExport.onclick = () => openExport('modelRigAnim');
    const editExport = el('clipEditExportGLB');
    if (editExport) editExport.onclick = () => openExport('modelRigAnim', el('clipEditName') ? el('clipEditName').value : '');
    syncImportInfo(); syncImportStatus(); syncExportMode();
  }
  wire();

  return {
    onModelChanged() {
      state.source = null; state.lastBones = []; state.lastEntry = null;
      clearPreview();
      const imp = el('rigImportPanel'), exp = el('glbExportPanel'), name = el('glbExportName');
      if (imp) imp.classList.add('hidden');
      if (exp) exp.classList.add('hidden');
      if (name) name.value = cleanFile(S.modelName || 'karakter-bakso');
      syncImportInfo(); syncImportStatus(); syncExportMode();
    },
    openExport, refresh: () => { syncImportInfo(); syncImportStatus(); syncExportMode(); }
  };
}
