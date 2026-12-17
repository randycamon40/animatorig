// clip-converter.js — Phase 3B: impor animasi FBX (Mixamo Without Skin) dan
// GLB beranimasi, retarget otomatis ke 19 sendi Bakso Boss, hasilkan clip
// yang bisa diputar ProceduralAnimator dan disimpan ke library.
//
// FBX dibaca dengan parser binary sendiri di file ini, jadi tidak butuh
// FBXLoader tambahan di vendor. Yang didukung: FBX binary (download Mixamo
// format FBX Binary), satu AnimationStack, tulang LimbNode.
// FBX ASCII dan BVH belum didukung.
// Phase 3B: parseFBXSource/parseGLBSource mengembalikan sumber yang bisa
// di-convert ulang berkali-kali dengan mapping manual {key: boneId}, tanpa
// membaca file lagi. Tebakan awal dari nama tulang, dilengkapi posisi 3D.
//
// Hasil convert per frame:
//   q[key] = delta rotasi ruang-karakter relatif terhadap sendi induk
//            (worldDelta[key] relatif worldDelta[parent]), quaternion [x,y,z,w]
//   hips   = offset pinggul dari rest, ternormalisasi tinggi pinggul sumber
// Dengan bentuk ini clip nempel ke model mana pun yang 19 sendinya terpetakan,
// tanpa peduli nama tulang atau rest pose lokal model tujuan.

import * as THREE from 'three';
import { BONE_KEYS } from './rig.js';

export const PARENT_KEY = {
  hips: null, spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck',
  shoulderL: 'chest', shoulderR: 'chest',
  upperArmL: 'shoulderL', upperArmR: 'shoulderR',
  foreArmL: 'upperArmL', foreArmR: 'upperArmR',
  handL: 'foreArmL', handR: 'foreArmR',
  upLegL: 'hips', upLegR: 'hips',
  legL: 'upLegL', legR: 'upLegR',
  footL: 'legL', footR: 'legR'
};

export function slugify(s) {
  return String(s || 'clip').toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'clip';
}

const round5 = v => Math.round(v * 100000) / 100000;

/* ---------- Pemetaan nama tulang sumber -> 19 sendi (logika sama seperti rig.js) ---------- */
function parseName(raw) {
  let s = String(raw || '').replace(/^.*[:|]/, '').replace(/^(mixamorig\d*|def|org|mch|tgt)[-_]?/i, '');
  let side = null, m;
  if (/left/i.test(s)) { side = 'L'; s = s.replace(/left/ig, ''); }
  else if (/right/i.test(s)) { side = 'R'; s = s.replace(/right/ig, ''); }
  else if ((m = s.match(/[._\-\s]([lr])(?=$|[._\-\s]|\d)/i))) { side = m[1].toUpperCase(); s = s.replace(m[0], ''); }
  else if ((m = s.match(/^([lr])[._\-\s]/i))) { side = m[1].toUpperCase(); s = s.slice(m[0].length); }
  else if ((m = s.match(/[a-z0-9]([LR])$/))) { side = m[1]; s = s.slice(0, -1); }
  return { side, base: s.toLowerCase().replace(/[^a-z0-9]/g, '') };
}
function classify(b) {
  if (/^(hips|pelvis)$/.test(b)) return 'hips';
  if (b === 'head') return 'head';
  if (/^neck\d*$/.test(b)) return 'neck';
  if (/^(spine\d*|abdomen|waist|torso)$/.test(b)) return 'spine*';
  if (/^(chest|upperchest|upperbody)\d*$/.test(b)) return 'chest*';
  if (/^(shoulder|clavicle|collar|collarbone)$/.test(b)) return 'shoulder';
  if (/^(upperarm|uparm|arm|armupper)$/.test(b)) return 'upperArm';
  if (/^(forearm|lowerarm|lowarm|armlower)$/.test(b)) return 'foreArm';
  if (/^(hand|wrist)$/.test(b)) return 'hand';
  if (/^(upleg|thigh|upperleg|legupper)$/.test(b)) return 'upLeg';
  if (/^(leg|shin|calf|lowerleg|leglower|knee)$/.test(b)) return 'leg';
  if (/^(foot|ankle)$/.test(b)) return 'foot';
  return null;
}
const PAIRS = ['shoulder', 'upperArm', 'foreArm', 'hand', 'upLeg', 'leg', 'foot'];

// items: [{name, depth, ref}] -> { key: ref }
export function mapSourceBones(items) {
  const cand = {}, spine = [], chest = [];
  for (const it of items) {
    const { side, base } = parseName(it.name), t = classify(base);
    if (!t) continue;
    if (t === 'spine*') { spine.push(it); continue; }
    if (t === 'chest*') { chest.push(it); continue; }
    let key = t;
    if (PAIRS.includes(t)) { if (!side) continue; key = t + side; }
    (cand[key] = cand[key] || []).push(it);
  }
  const map = {};
  for (const k in cand) { cand[k].sort((a, b) => a.depth - b.depth); map[k] = cand[k][0].ref; }
  spine.sort((a, b) => a.depth - b.depth); chest.sort((a, b) => a.depth - b.depth);
  const c = chest[0] || (spine.length > 1 ? spine[spine.length - 1] : null);
  const s = spine.find(x => x !== c) || null;
  if (s) map.spine = s.ref;
  if (c) map.chest = c.ref;
  return map;
}


/* ---------- Mapping manual Phase 3B ---------- */
// Nama tampil: buang namespace "mixamorig:" dsb, sisanya apa adanya.
export function cleanBoneName(raw) {
  return String(raw || '').split('\x00')[0].replace(/^.*[:|]/, '').trim() || '(tanpa nama)';
}
// Sidik jari rig sumber dari nama + induknya. Profil mapping disimpan
// berdasarkan ini, jadi file lain dari rig yang sama langsung cocok.
export function rigSignature(bones) {
  const byId = new Map(bones.map(b => [b.id, b]));
  const text = bones.map(b => {
    const par = b.parentId != null ? byId.get(b.parentId) : null;
    return (par ? par.name : '') + '>' + b.name;
  }).sort().join('|');
  let h1 = 5381, h2 = 52711;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = ((h1 * 33) ^ c) >>> 0;
    h2 = ((h2 * 31) + c) >>> 0;
  }
  return 'rig-' + bones.length + '-' + h1.toString(16) + h2.toString(16);
}
// Tebakan dari posisi 3D rest, buat nama tulang generik (Bone_1, joint12...).
// Hanya mengisi sendi yang belum ketemu dari nama. items: {id,name,depth,ref,pos,parentId}
function mapByGeometry(items, existing) {
  const out = {};
  const byId = new Map(items.map(it => [it.id, it]));
  const kids = new Map(items.map(it => [it.id, []]));
  for (const it of items) if (it.parentId != null && kids.has(it.parentId)) kids.get(it.parentId).push(it);
  const cnt = new Map();
  const countDesc = it => {
    if (cnt.has(it.id)) return cnt.get(it.id);
    let n = 0;
    for (const k of kids.get(it.id) || []) n += 1 + countDesc(k);
    cnt.set(it.id, n);
    return n;
  };
  for (const it of items) countDesc(it);
  const withPos = items.filter(it => it.pos);
  if (!withPos.length) return out;
  let minY = Infinity, maxY = -Infinity;
  for (const it of withPos) { minY = Math.min(minY, it.pos.y); maxY = Math.max(maxY, it.pos.y); }
  const H = Math.max(maxY - minY, 1e-6), y0 = minY;
  const rel = it => (it.pos.y - y0) / H;
  let hips = existing.hips ? items.find(it => it.ref === existing.hips) : null;
  if (!hips) {
    for (const it of withPos) {
      const r = rel(it);
      if (r < 0.25 || r > 0.72) continue;
      if (!hips || cnt.get(it.id) > cnt.get(hips.id) ||
        (cnt.get(it.id) === cnt.get(hips.id) && it.pos.y < hips.pos.y)) hips = it;
    }
  }
  if (!hips) return out;
  out.hips = hips;
  const cx = hips.pos.x, dx = it => it.pos.x - cx;
  const isDesc = (a, b) => { for (let o = byId.get(b.parentId); o; o = byId.get(o.parentId)) if (o === a) return true; return false; };
  // Rantai ke atas: spine, chest, neck, head
  const chain = [], chainSet = new Set([hips.id]);
  let cur = hips;
  for (;;) {
    const c = (kids.get(cur.id) || [])
      .filter(k => k.pos && Math.abs(dx(k)) <= 0.035 * H && k.pos.y > cur.pos.y + 1e-4 && rel(k) < 0.93)
      .sort((a, b) => Math.abs(dx(a)) - Math.abs(dx(b)) || cnt.get(b.id) - cnt.get(a.id))[0];
    if (!c) break;
    chain.push(c); chainSet.add(c.id); cur = c;
  }
  const L = chain.length;
  if (L >= 1) out.head = chain[L - 1];
  if (L >= 4) { out.neck = chain[L - 2]; out.chest = chain[L - 3]; out.spine = chain[0]; }
  else if (L === 3) { out.chest = chain[1]; out.spine = chain[0]; }
  else if (L === 2) { out.spine = chain[0]; }
  // Arah hadap dari offset kepala terhadap leher/dada. Hadap +Z (Mixamo,
  // glTF) berarti kiri karakter di +X. Tanpa offset jelas, anggap +Z.
  const headIt = out.head, refIt = out.neck || out.chest || hips;
  const facing = headIt && refIt && headIt.pos.z - refIt.pos.z < -0.015 * H ? -1 : 1;
  const sideOf = it => (dx(it) * facing > 0 ? 'L' : 'R');
  // Kaki
  const lowY = hips.pos.y - 0.015 * H, legStart = {};
  for (const it of withPos) {
    if (it === hips || !isDesc(hips, it) || it.pos.y >= lowY) continue;
    const par = byId.get(it.parentId);
    if (par && par.pos && par.pos.y < lowY) continue;
    if (Math.abs(dx(it)) < 0.02 * H) continue;
    const side = sideOf(it);
    if (!legStart[side] || cnt.get(it.id) > cnt.get(legStart[side].id)) legStart[side] = it;
  }
  for (const side of ['L', 'R']) {
    const st = legStart[side];
    if (!st) continue;
    const path = [st];
    let c = st;
    while (path.length < 3) {
      const k = (kids.get(c.id) || []).filter(x => x.pos).sort((a, b) => a.pos.y - b.pos.y)[0];
      if (!k) break;
      path.push(k); c = k;
    }
    out['upLeg' + side] = path[0];
    if (path[1]) out['leg' + side] = path[1];
    if (path[2]) out['foot' + side] = path[2];
  }
  // Lengan
  const armStart = {};
  for (const it of withPos) {
    if (it.pos.y <= hips.pos.y || Math.abs(dx(it)) <= 0.08 * H || !isDesc(hips, it)) continue;
    const par = byId.get(it.parentId);
    if (!par || !par.pos || Math.abs(dx(par)) > 0.08 * H) continue;
    const side = sideOf(it);
    if (!armStart[side] || cnt.get(it.id) > cnt.get(armStart[side].id)) armStart[side] = it;
  }
  const dist = (a, b) => a.pos.distanceTo(b.pos);
  for (const side of ['L', 'R']) {
    const st = armStart[side];
    if (!st) continue;
    const path = [st];
    let c = st;
    while (path.length < 4) {
      const k = (kids.get(c.id) || []).slice().sort((a, b) => cnt.get(b.id) - cnt.get(a.id))[0];
      if (!k) break;
      path.push(k); c = k;
    }
    let off = 0;
    if (path.length >= 4 && path[0].pos && path[1].pos && path[2].pos && dist(path[0], path[1]) < 0.6 * dist(path[1], path[2])) {
      out['shoulder' + side] = path[0]; off = 1;
    } else {
      const par = byId.get(st.parentId);
      if (par && !chainSet.has(par.id) && par !== hips) out['shoulder' + side] = par;
    }
    out['upperArm' + side] = path[off];
    if (path[off + 1]) out['foreArm' + side] = path[off + 1];
    if (path[off + 2]) out['hand' + side] = path[off + 2];
  }
  return out;
}
// Gabung tebakan nama + posisi. Hasil: {autoMap:{key:boneId}, autoMethod:{key:'nama'|'posisi'}}
function autoMapBones(items) {
  const byName = mapSourceBones(items);
  const autoMap = {}, autoMethod = {}, used = new Set();
  const itemOf = ref => items.find(it => it.ref === ref);
  for (const k of BONE_KEYS) {
    if (!byName[k]) continue;
    const it = itemOf(byName[k]);
    if (it && !used.has(it.id)) { autoMap[k] = it.id; autoMethod[k] = 'nama'; used.add(it.id); }
  }
  const byGeo = mapByGeometry(items, byName);
  for (const k of BONE_KEYS) {
    if (autoMap[k] || !byGeo[k] || used.has(byGeo[k].id)) continue;
    autoMap[k] = byGeo[k].id; autoMethod[k] = 'posisi'; used.add(byGeo[k].id);
  }
  return { autoMap, autoMethod };
}
// Bersihkan mapping dari UI/profil: hanya key dikenal, boneId yang ada.
function cleanMapping(mapping, bones) {
  const ids = new Set(bones.map(b => b.id));
  const out = {};
  for (const k of BONE_KEYS) {
    const v = mapping ? mapping[k] : null;
    if (v != null && v !== '' && ids.has(String(v))) out[k] = String(v);
  }
  return out;
}
function mappingReport(mapping) {
  const found = BONE_KEYS.filter(k => mapping[k]);
  const byBone = {};
  for (const k of found) (byBone[mapping[k]] = byBone[mapping[k]] || []).push(k);
  const duplicates = Object.keys(byBone).filter(id => byBone[id].length > 1)
    .map(id => ({ boneId: id, keys: byBone[id] }));
  return { found: found.length, missing: BONE_KEYS.filter(k => !mapping[k]), duplicates };
}
function mappingNames(mapping, bones) {
  const byId = new Map(bones.map(b => [b.id, b]));
  const out = {};
  for (const k of BONE_KEYS) if (mapping[k] && byId.has(mapping[k])) out[k] = byId.get(mapping[k]).name;
  return out;
}
// Bungkus sumber hasil parse jadi objek yang dipakai app.
function makeSource({ kind, labelBase, bones, autoMap, autoMethod, convertWithMap }) {
  const signature = rigSignature(bones);
  return {
    kind, labelBase, bones, autoMap, autoMethod, signature,
    convert(mapping, opts = {}) {
      const clean = cleanMapping(mapping || autoMap, bones);
      const report = mappingReport(clean);
      if (!clean.hips) {
        return { clips: [], report: { ...report, error: 'Pilih dulu tulang sumber buat Panggul (hips) di Mapping Tulang, baru preview bisa jalan.' } };
      }
      const byId = new Map(bones.map(b => [b.id, b]));
      const mapItems = {};
      for (const k of BONE_KEYS) if (clean[k]) mapItems[k] = byId.get(clean[k]);
      const clips = convertWithMap(mapItems, { ...opts, mappingNames: mappingNames(clean, bones), signature });
      return { clips, report: { ...report, durasi: clips.length ? clips[0].durasi : 0 } };
    }
  };
}

/* ---------- Bangun clip dari sampel world quaternion ---------- */
// samples: [{t, worldQ:{key:THREE.Quaternion}, hipsPos:THREE.Vector3}]
// restQ: {key:Quaternion}, restHipsPos: Vector3
function buildClip({ id, label, sumber, durasi, loop, inPlace, samples, restQ, restHipsPos, mapping, rigSignature }) {
  const keys = BONE_KEYS.filter(k => restQ[k]);
  const hipsScale = Math.abs(restHipsPos.y) > 0.05 ? restHipsPos.y : 1;
  const frames = samples.map(sm => {
    const worldDelta = {};
    for (const k of keys) {
      worldDelta[k] = sm.worldQ[k].clone().multiply(restQ[k].clone().invert());
    }
    const q = {};
    for (const k of keys) {
      // Induk terdekat yang terpetakan: kalau bahu kosong, lengan atas
      // relatif ke dada, bukan dobel menghitung delta dada.
      let parent = PARENT_KEY[k];
      while (parent && !worldDelta[parent]) parent = PARENT_KEY[parent];
      let rel = worldDelta[k];
      if (parent && worldDelta[parent]) rel = worldDelta[parent].clone().invert().multiply(worldDelta[k]);
      rel.normalize();
      q[k] = [round5(rel.x), round5(rel.y), round5(rel.z), round5(rel.w)];
    }
    const hp = sm.hipsPos || restHipsPos;
    return {
      t: round5(sm.t),
      q,
      hips: [
        round5((hp.x - restHipsPos.x) / hipsScale),
        round5((hp.y - restHipsPos.y) / hipsScale),
        round5((hp.z - restHipsPos.z) / hipsScale)
      ]
    };
  });
  return {
    id, label, type: 'clip', grup: 'Library Convert',
    durasi: round5(durasi), loop: loop !== false, inPlace: !!inPlace,
    sumber: sumber || '', sendi: keys, frames,
    mapping: mapping || {}, rigSignature: rigSignature || ''
  };
}

function sampleTimes(durasi, fpsWanted) {
  let fps = fpsWanted || 30;
  const maxFrames = 600;
  if (durasi * fps > maxFrames) fps = Math.max(8, Math.floor(maxFrames / durasi));
  const n = Math.max(2, Math.round(durasi * fps));
  const times = [];
  for (let i = 0; i <= n; i++) times.push((i / n) * durasi);
  return times;
}

/* =====================================================================
   FBX binary parser (subset untuk animasi Mixamo Without Skin)
   ===================================================================== */
const FBX_TIME = 46186158000; // satuan KTime per detik

async function inflateZlib(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Browser ini tidak punya DecompressionStream buat membuka data FBX terkompresi.');
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function parseFBXBinary(buffer) {
  const data = new Uint8Array(buffer);
  const head = new TextDecoder().decode(data.slice(0, 21));
  if (!head.startsWith('Kaydara FBX Binary')) {
    throw new Error('Ini bukan FBX binary. Download ulang dari Mixamo dengan format FBX Binary, atau pakai GLB beranimasi.');
  }
  const dv = new DataView(buffer);
  const version = dv.getUint32(23, true);
  const wide = version >= 7500;
  const td = new TextDecoder();

  async function readProp(pos) {
    const type = String.fromCharCode(data[pos]); pos += 1;
    switch (type) {
      case 'Y': return { value: dv.getInt16(pos, true), pos: pos + 2 };
      case 'C': return { value: data[pos] !== 0, pos: pos + 1 };
      case 'I': return { value: dv.getInt32(pos, true), pos: pos + 4 };
      case 'F': return { value: dv.getFloat32(pos, true), pos: pos + 4 };
      case 'D': return { value: dv.getFloat64(pos, true), pos: pos + 8 };
      case 'L': return { value: Number(dv.getBigInt64(pos, true)), pos: pos + 8 };
      case 'R': case 'S': {
        const len = dv.getUint32(pos, true); pos += 4;
        const bytes = data.slice(pos, pos + len);
        return { value: type === 'S' ? td.decode(bytes) : bytes, pos: pos + len };
      }
      case 'f': case 'd': case 'l': case 'i': case 'b': {
        const len = dv.getUint32(pos, true);
        const encoding = dv.getUint32(pos + 4, true);
        const clen = dv.getUint32(pos + 8, true);
        pos += 12;
        let raw = data.slice(pos, pos + clen); pos += clen;
        if (encoding === 1) raw = await inflateZlib(raw);
        const rdv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
        const values = new Array(len);
        for (let i = 0; i < len; i++) {
          if (type === 'f') values[i] = rdv.getFloat32(i * 4, true);
          else if (type === 'd') values[i] = rdv.getFloat64(i * 8, true);
          else if (type === 'l') values[i] = Number(rdv.getBigInt64(i * 8, true));
          else if (type === 'i') values[i] = rdv.getInt32(i * 4, true);
          else values[i] = rdv.getInt8(i);
        }
        return { value: values, pos };
      }
      default: throw new Error('Tipe data FBX tidak dikenal: ' + type);
    }
  }

  async function readNode(pos) {
    let end, nProps;
    if (wide) { end = Number(dv.getBigUint64(pos, true)); nProps = Number(dv.getBigUint64(pos + 8, true)); pos += 24; }
    else { end = dv.getUint32(pos, true); nProps = dv.getUint32(pos + 4, true); pos += 12; }
    if (end === 0) return { node: null, pos: pos + 1 };
    const nameLen = data[pos]; pos += 1;
    const name = td.decode(data.slice(pos, pos + nameLen)); pos += nameLen;
    const props = [];
    for (let i = 0; i < nProps; i++) { const r = await readProp(pos); props.push(r.value); pos = r.pos; }
    const children = [];
    while (pos < end) {
      const isNull = wide ? dv.getBigUint64(pos, true) === 0n : dv.getUint32(pos, true) === 0;
      if (isNull) { pos += wide ? 25 : 13; break; }
      const r = await readNode(pos);
      if (r.node) children.push(r.node);
      pos = r.pos;
    }
    return { node: { name, props, children }, pos: end };
  }

  const roots = [];
  let pos = 27;
  while (pos < data.length - 25) {
    const r = await readNode(pos);
    if (!r.node) break;
    roots.push(r.node);
    pos = r.pos;
  }
  return { version, roots };
}

export function props70(node) {
  const out = {};
  const p70 = node.children.find(c => c.name === 'Properties70');
  if (p70) for (const p of p70.children) if (p.name === 'P' && p.props.length) out[p.props[0]] = p.props.slice(4);
  return out;
}

// Urutan Euler FBX kebalikan dari urutan Euler THREE: FBX 'XYZ' berarti
// putar X lalu Y lalu Z (q = qz*qy*qx), sedangkan THREE 'XYZ' q = qx*qy*qz.
// Jadi nama order-nya dibalik. Ini krusial buat bahu Mixamo yang
// PreRotation-nya besar di tiga sumbu sekaligus.
const ROT_ORDERS = ['ZYX', 'YZX', 'ZXY', 'XZY', 'YXZ', 'XYZ'];
function eulerDegToQuat(x, y, z, orderIdx) {
  const order = ROT_ORDERS[orderIdx || 0] || 'ZYX';
  return new THREE.Quaternion().setFromEuler(new THREE.Euler(
    THREE.MathUtils.degToRad(x || 0), THREE.MathUtils.degToRad(y || 0), THREE.MathUtils.degToRad(z || 0), order));
}
export function localQuat(model, rotDeg) {
  const pre = model.props['PreRotation'];
  const q = pre ? eulerDegToQuat(pre[0], pre[1], pre[2], 0) : new THREE.Quaternion();
  const order = model.props['RotationOrder'] ? model.props['RotationOrder'][0] : 0;
  q.multiply(eulerDegToQuat(rotDeg[0], rotDeg[1], rotDeg[2], order));
  return q;
}

function sampleChannel(ch, t, fallback) {
  if (!ch || !ch.times.length) return fallback;
  const { times, values } = ch;
  if (t <= times[0]) return values[0];
  if (t >= times[times.length - 1]) return values[values.length - 1];
  let lo = 0, hi = times.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (times[mid] <= t) lo = mid; else hi = mid; }
  const span = Math.max(times[hi] - times[lo], 1e-9);
  const k = (t - times[lo]) / span;
  let d = values[hi] - values[lo];
  if (ch.angle) { while (d > 180) d -= 360; while (d < -180) d += 360; }
  return values[lo] + d * k;
}

export async function parseFBXSource(buffer, opts = {}) {
  const { roots } = await parseFBXBinary(buffer);
  const objectsNode = roots.find(r => r.name === 'Objects');
  const connectionsNode = roots.find(r => r.name === 'Connections');
  if (!objectsNode || !connectionsNode) throw new Error('Struktur FBX tidak lengkap (Objects/Connections tidak ada).');

  let unitScale = 0.01; // FBX satuan dasar cm
  const gs = roots.find(r => r.name === 'GlobalSettings');
  if (gs) {
    const p = props70(gs);
    if (p['UnitScaleFactor']) unitScale = p['UnitScaleFactor'][0] / 100;
    const up = p['UpAxis'] ? p['UpAxis'][0] : 1;
    if (up !== 1) throw new Error('FBX ini UpAxis-nya bukan Y. Export ulang dengan Y-up (standar Mixamo).');
  }

  const byId = new Map();
  for (const o of objectsNode.children) if (o.props.length) byId.set(o.props[0], o);

  // Model tulang
  const models = new Map();
  for (const o of objectsNode.children) {
    if (o.name !== 'Model') continue;
    const rawName = String(o.props[1] || '').split('\x00')[0];
    models.set(o.props[0], {
      id: o.props[0], name: rawName, type: o.props[2], props: props70(o),
      parent: null, children: [], channels: {}
    });
  }
  if (!models.size) throw new Error('FBX ini tidak punya tulang (Model).');

  // Koneksi: hierarki + channel animasi
  let durasi = 0;
  for (const o of objectsNode.children) {
    if (o.name === 'AnimationStack') {
      const p = props70(o);
      if (p['LocalStop']) durasi = Math.max(durasi, p['LocalStop'][0] / FBX_TIME);
    }
  }
  for (const c of connectionsNode.children) {
    if (c.name !== 'C' || c.props.length < 3) continue;
    const [kind, childId, parentId, propName] = c.props;
    if (kind === 'OO' && models.has(childId) && models.has(parentId)) {
      models.get(childId).parent = models.get(parentId);
      models.get(parentId).children.push(models.get(childId));
    } else if (kind === 'OP' && models.has(parentId) &&
      (propName === 'Lcl Rotation' || propName === 'Lcl Translation')) {
      const curveNode = byId.get(childId);
      if (!curveNode) continue;
      const defaults = props70(curveNode);
      const ch = {};
      for (const axis of ['X', 'Y', 'Z']) {
        ch[axis] = { times: [], values: [], angle: propName === 'Lcl Rotation', def: defaults['d|' + axis] ? defaults['d|' + axis][0] : 0 };
      }
      models.get(parentId).channels[propName] = ch;
      // Curve -> CurveNode
      for (const c2 of connectionsNode.children) {
        if (c2.name !== 'C' || c2.props.length < 4) continue;
        if (c2.props[0] !== 'OP' || c2.props[2] !== childId) continue;
        const axis = String(c2.props[3]).split('|')[1];
        if (!ch[axis]) continue;
        const curve = byId.get(c2.props[1]);
        if (!curve) continue;
        const kt = curve.children.find(n => n.name === 'KeyTime');
        const kv = curve.children.find(n => n.name === 'KeyValueFloat');
        if (kt && kv) {
          ch[axis].times = kt.props[0].map(v => v / FBX_TIME);
          ch[axis].values = kv.props[0].slice();
          if (ch[axis].times.length) durasi = Math.max(durasi, ch[axis].times[ch[axis].times.length - 1]);
        }
      }
    }
  }
  if (!(durasi > 0)) throw new Error('FBX ini tidak punya animasi (durasi 0). Pastikan download animasinya, bukan T-pose saja.');

  // Dummy hierarchy buat hitung world transform
  const depthOf = m => { let d = 0; for (let p = m.parent; p; p = p.parent) d++; return d; };
  for (const m of models.values()) {
    m.obj = new THREE.Object3D();
    m.obj.name = m.name;
    const t = m.props['Lcl Translation'] || [0, 0, 0];
    m.restPos = new THREE.Vector3(t[0] * unitScale, t[1] * unitScale, t[2] * unitScale);
    m.obj.position.copy(m.restPos);
    const r = m.props['Lcl Rotation'] || [0, 0, 0];
    m.restRotDeg = r;
    m.obj.quaternion.copy(localQuat(m, r));
    m.restLocalPos = m.obj.position.clone();
    m.restLocalQuat = m.obj.quaternion.clone();
  }
  const scene = new THREE.Object3D();
  for (const m of models.values()) {
    if (m.parent) m.parent.obj.add(m.obj); else scene.add(m.obj);
  }
  const resetRest = () => {
    for (const m of models.values()) {
      m.obj.position.copy(m.restLocalPos);
      m.obj.quaternion.copy(m.restLocalQuat);
    }
    scene.updateMatrixWorld(true);
  };
  resetRest();

  // Kandidat tulang buat dropdown mapping: LimbNode + Null penopang rangka.
  // Mesh/kamera/lampu dibuang biar daftarnya tidak penuh sampah.
  const isCandidate = m => m.type === 'LimbNode' || m.type === 'Null' || !m.type;
  const candModels = [...models.values()].filter(isCandidate);
  if (!candModels.length) throw new Error('FBX ini tidak punya tulang (LimbNode).');
  const candSet = new Set(candModels);
  const nearestCandParent = m => { for (let p = m.parent; p; p = p.parent) if (candSet.has(p)) return p; return null; };
  const items = candModels.map(m => {
    const par = nearestCandParent(m);
    return {
      id: String(m.id), name: m.name, depth: depthOf(m), ref: m,
      parentId: par ? String(par.id) : null,
      pos: m.obj.getWorldPosition(new THREE.Vector3())
    };
  });
  const { autoMap, autoMethod } = autoMapBones(items);
  const bones = items.map(it => ({ id: it.id, name: it.name, depth: it.depth, parentId: it.parentId, ref: it.ref }));

  return makeSource({
    kind: 'FBX', labelBase: opts.name || 'Clip FBX', bones, autoMap, autoMethod,
    convertWithMap(mapItems, copts) {
      resetRest();
      const found = BONE_KEYS.filter(k => mapItems[k]);
      const restQ = {}, restHipsPos = new THREE.Vector3();
      for (const k of found) restQ[k] = mapItems[k].ref.obj.getWorldQuaternion(new THREE.Quaternion());
      mapItems.hips.ref.obj.getWorldPosition(restHipsPos);
      const times = sampleTimes(durasi, copts.fps);
      const samples = times.map(t => {
        for (const m of models.values()) {
          const rc = m.channels['Lcl Rotation'];
          if (rc) {
            m.obj.quaternion.copy(localQuat(m, [
              sampleChannel(rc.X, t, rc.X.def), sampleChannel(rc.Y, t, rc.Y.def), sampleChannel(rc.Z, t, rc.Z.def)
            ]));
          }
          const tc = m.channels['Lcl Translation'];
          if (tc) {
            m.obj.position.set(
              sampleChannel(tc.X, t, tc.X.def) * unitScale,
              sampleChannel(tc.Y, t, tc.Y.def) * unitScale,
              sampleChannel(tc.Z, t, tc.Z.def) * unitScale);
          }
        }
        scene.updateMatrixWorld(true);
        const worldQ = {};
        for (const k of found) worldQ[k] = mapItems[k].ref.obj.getWorldQuaternion(new THREE.Quaternion());
        return { t, worldQ, hipsPos: mapItems.hips.ref.obj.getWorldPosition(new THREE.Vector3()) };
      });
      resetRest();
      const label = copts.label || copts.name || 'Clip FBX';
      return [buildClip({
        id: slugify(label), label, sumber: 'FBX', durasi,
        loop: copts.loop, inPlace: copts.inPlace, samples, restQ, restHipsPos,
        mapping: copts.mappingNames, rigSignature: copts.signature
      })];
    }
  });
}

// Kompatibilitas: convert langsung pakai tebakan otomatis.
export async function convertFBX(buffer, opts = {}) {
  const source = await parseFBXSource(buffer, opts);
  const hasil = source.convert(source.autoMap, opts);
  if (!hasil.clips.length) throw new Error(hasil.report.error || 'Tulang sumber tidak ketemu.');
  return { ...hasil, source };
}

/* =====================================================================
   GLB beranimasi
   ===================================================================== */
export async function parseGLBSource(buffer, gltfLoader, opts = {}) {
  const gltf = await new Promise((res, rej) => gltfLoader.parse(buffer, '', res, rej));
  const scene = gltf.scene;
  if (!gltf.animations || !gltf.animations.length) {
    throw new Error('GLB ini tidak punya klip animasi. Kalau ini model, muat lewat tab Model.');
  }
  const anims = gltf.animations.filter(a => a.duration > 0);
  if (!anims.length) throw new Error('Klip animasi di GLB ini durasinya 0 semua.');
  // Nama node yang kena track animasi, buat menangkap hips yang bukan Bone.
  const trackNames = new Set();
  for (const anim of anims) for (const tr of anim.tracks || []) {
    const nm = String(tr.name || '');
    const dot = nm.lastIndexOf('.');
    if (dot > 0) trackNames.add(nm.slice(0, dot));
  }
  const all = [];
  scene.traverse(o => { if (o !== scene) all.push(o); });
  const candObjs = all.filter(o => o.isBone || (trackNames.has(o.name) && !o.isMesh && !o.isCamera && !o.isLight));
  if (!candObjs.length) throw new Error('GLB ini tidak punya tulang (skeleton).');
  const candSet = new Set(candObjs);
  const depthOf = o => { let d = 0; for (let p = o.parent; p; p = p.parent) d++; return d; };
  const nearestCandParent = o => { for (let p = o.parent; p; p = p.parent) if (candSet.has(p)) return p; return null; };
  // Simpan rest lokal semua node, biar convert ulang selalu mulai dari rest.
  const restLocal = new Map();
  for (const o of all) restLocal.set(o, { p: o.position.clone(), q: o.quaternion.clone(), s: o.scale.clone() });
  const resetRest = () => {
    for (const [o, r] of restLocal) { o.position.copy(r.p); o.quaternion.copy(r.q); o.scale.copy(r.s); }
    scene.updateMatrixWorld(true);
  };
  resetRest();
  const items = candObjs.map((o, i) => {
    const par = nearestCandParent(o);
    return {
      id: 'g' + i, name: o.name || ('node' + i), depth: depthOf(o), ref: o,
      parentId: par ? 'g' + candObjs.indexOf(par) : null,
      pos: o.getWorldPosition(new THREE.Vector3())
    };
  });
  const { autoMap, autoMethod } = autoMapBones(items);
  const bones = items.map(it => ({ id: it.id, name: it.name, depth: it.depth, parentId: it.parentId, ref: it.ref }));
  const mixer = new THREE.AnimationMixer(scene);

  return makeSource({
    kind: 'GLB', labelBase: opts.name || 'Clip GLB', bones, autoMap, autoMethod,
    convertWithMap(mapItems, copts) {
      resetRest();
      const found = BONE_KEYS.filter(k => mapItems[k]);
      const restQ = {};
      for (const k of found) restQ[k] = mapItems[k].ref.getWorldQuaternion(new THREE.Quaternion());
      const restHipsPos = mapItems.hips.ref.getWorldPosition(new THREE.Vector3());
      const clips = [];
      for (const anim of anims) {
        const durasi = anim.duration;
        mixer.stopAllAction();
        const action = mixer.clipAction(anim);
        action.setLoop(THREE.LoopRepeat, Infinity);
        action.play();
        const times = sampleTimes(durasi, copts.fps);
        const samples = times.map(t => {
          action.time = Math.min(t, Math.max(0, durasi - 0.0001));
          mixer.update(0);
          scene.updateMatrixWorld(true);
          const worldQ = {};
          for (const k of found) worldQ[k] = mapItems[k].ref.getWorldQuaternion(new THREE.Quaternion());
          return { t, worldQ, hipsPos: mapItems.hips.ref.getWorldPosition(new THREE.Vector3()) };
        });
        action.stop();
        resetRest();
        const baseLabel = copts.label || copts.name || 'Clip GLB';
        const label = anims.length > 1 && anim.name ? baseLabel + ' - ' + anim.name : baseLabel;
        clips.push(buildClip({
          id: slugify(label), label, sumber: 'GLB', durasi,
          loop: copts.loop, inPlace: copts.inPlace, samples, restQ, restHipsPos,
          mapping: copts.mappingNames, rigSignature: copts.signature
        }));
      }
      mixer.stopAllAction();
      resetRest();
      return clips;
    }
  });
}

// Kompatibilitas: convert langsung pakai tebakan otomatis.
export async function convertGLB(buffer, gltfLoader, opts = {}) {
  const source = await parseGLBSource(buffer, gltfLoader, opts);
  const hasil = source.convert(source.autoMap, opts);
  if (!hasil.clips.length) throw new Error(hasil.report.error || 'Tulang sumber tidak ketemu.');
  return { ...hasil, source };
}
