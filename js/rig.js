// rig.js — kontrak tulang, deteksi hibrida (nama → posisi 3D), matematika rotasi anti-twist.
import * as THREE from 'three';

export const BONE_KEYS = ['hips','spine','chest','neck','head',
  'shoulderL','shoulderR','upperArmL','upperArmR','foreArmL','foreArmR','handL','handR',
  'upLegL','upLegR','legL','legR','footL','footR'];

export const BONE_LABELS = {
  hips:'Panggul', spine:'Perut/Pinggang', chest:'Dada', neck:'Leher', head:'Kepala',
  shoulderL:'Bahu Kiri', shoulderR:'Bahu Kanan',
  upperArmL:'Lengan Atas Kiri', upperArmR:'Lengan Atas Kanan',
  foreArmL:'Lengan Bawah Kiri', foreArmR:'Lengan Bawah Kanan',
  handL:'Tangan Kiri', handR:'Tangan Kanan',
  upLegL:'Paha Kiri', upLegR:'Paha Kanan',
  legL:'Betis/Lutut Kiri', legR:'Betis/Lutut Kanan',
  footL:'Telapak Kaki Kiri', footR:'Telapak Kaki Kanan'
};

const PAIRS = ['shoulder','upperArm','foreArm','hand','upLeg','leg','foot'];
const depth = b => { let d = 0; while (b.parent) { d++; b = b.parent; } return d; };

/* ---------- 1) Deteksi berdasarkan nama (Mixamo/Rigify/Tripo/umum) ---------- */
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
  if (/^(hips|pelvis)\d*$/.test(b)) return 'hips';
  if (/^head\d*$/.test(b)) return 'head';
  if (/^neck\d*$/.test(b)) return 'neck';
  if (/^(spine|abdomen|waist|torso)\d*$/.test(b)) return 'spine*';
  if (/^(chest|upperchest|upperbody)\d*$/.test(b)) return 'chest*';
  if (/^(shoulder|clavicle|collar|collarbone)\d*$/.test(b)) return 'shoulder';
  if (/^(upperarm|uparm|arm|armupper)\d*$/.test(b)) return 'upperArm';
  if (/^(forearm|lowerarm|lowarm|armlower)\d*$/.test(b)) return 'foreArm';
  if (/^(hand|wrist)\d*$/.test(b)) return 'hand';
  if (/^(upleg|thigh|upperleg|legupper)\d*$/.test(b)) return 'upLeg';
  if (/^(leg|shin|calf|lowerleg|leglower|knee)\d*$/.test(b)) return 'leg';
  if (/^(foot|ankle)\d*$/.test(b)) return 'foot';
  return null;
}

function detectByName(bones) {
  const cand = {}, spine = [], chest = [];
  for (const b of bones) {
    const { side, base } = parseName(b.name), t = classify(base);
    if (!t) continue;
    if (t === 'spine*') { spine.push(b); continue; }
    if (t === 'chest*') { chest.push(b); continue; }
    let key = t;
    if (PAIRS.includes(t)) { if (!side) continue; key = t + side; }
    (cand[key] = cand[key] || []).push(b);
  }
  const map = {};
  for (const k in cand) { cand[k].sort((a, b) => depth(a) - depth(b)); map[k] = cand[k][0]; }
  spine.sort((a, b) => depth(a) - depth(b)); chest.sort((a, b) => depth(a) - depth(b));
  const c = chest[0] || (spine.length > 1 ? spine[spine.length - 1] : null);
  const s = spine.find(x => x !== c) || null;
  if (s) map.spine = s;
  if (c) map.chest = c;
  return map;
}

/* ---------- 2) Deteksi berdasarkan posisi 3D (rig generik Bone_1...) ---------- */
function detectByGeometry(rig) {
  const bones = rig.bones;
  if (!bones.length) return {};
  const savedQ = bones.map(b => b.quaternion.clone());
  const restoreQ = () => { for (let i = 0; i < bones.length; i++) bones[i].quaternion.copy(savedQ[i]); rig.root.updateMatrixWorld(true); };
  rig.reset(); rig.root.updateMatrixWorld(true);
  const pos = new Map(), box = new THREE.Box3();
  for (const b of bones) { const v = b.getWorldPosition(new THREE.Vector3()); pos.set(b, v); box.expandByPoint(v); }
  const H = Math.max(box.max.y - box.min.y, 1e-6), y0 = box.min.y;
  const kids = b => b.children.filter(c => c.isBone);
  const cnt = new Map();
  for (const b of bones) { let n = 0; const st = [b]; while (st.length) { const o = st.pop(); for (const c of kids(o)) { n++; st.push(c); } } cnt.set(b, n); }
  const rel = b => (pos.get(b).y - y0) / H;
  // Hips: tinggi 25–72% dengan descendants terbanyak
  let hips = null;
  for (const b of bones) {
    const r = rel(b); if (r < 0.25 || r > 0.72) continue;
    if (!hips || cnt.get(b) > cnt.get(hips) || (cnt.get(b) === cnt.get(hips) && pos.get(b).y < pos.get(hips).y)) hips = b;
  }
  if (!hips) { restoreQ(); return {}; }
  const hp = pos.get(hips), cx = hp.x, dx = b => pos.get(b).x - cx;
  const map = { hips };
  // Rantai ke atas: spine → chest → neck → head
  const chain = [], chainSet = new Set([hips]); let cur = hips;
  for (;;) {
    const c = kids(cur).filter(k => Math.abs(dx(k)) <= 0.035 * H && pos.get(k).y > pos.get(cur).y + 1e-4 && rel(k) < 0.93)
      .sort((a, b) => Math.abs(dx(a)) - Math.abs(dx(b)) || cnt.get(b) - cnt.get(a))[0];
    if (!c) break; chain.push(c); chainSet.add(c); cur = c;
  }
  const L = chain.length;
  if (L >= 1) map.head = chain[L - 1];
  if (L >= 2) map.neck = chain[L - 2];
  if (L >= 3) map.spine = chain[0];
  if (L >= 4) map.chest = chain[L - 3];
  const facingRef = map.neck || map.chest || hips;
  const facing = map.head && pos.get(map.head).z - pos.get(facingRef).z < -0.015 * H ? -1 : 1;
  const sideOf = b => dx(b) * facing > 0 ? 'L' : 'R';
  const isDesc = (a, b) => { for (let o = b.parent; o; o = o.parent) if (o === a) return true; return false; };
  // Kaki: di bawah hips, pisah X (<cx kiri, ≥cx kanan)
  const lowY = hp.y - 0.015 * H, legStart = {};
  for (const b of bones) {
    if (b === hips || !isDesc(hips, b) || pos.get(b).y >= lowY) continue;
    const p = b.parent; if (p && p.isBone && pos.get(p).y < lowY) continue;
    if (Math.abs(dx(b)) < 0.02 * H) continue;
    const s = sideOf(b);
    if (!legStart[s] || cnt.get(b) > cnt.get(legStart[s])) legStart[s] = b;
  }
  for (const s of ['L', 'R']) {
    const st = legStart[s]; if (!st) continue;
    const p = [st]; let c = st;
    while (p.length < 3) { const k = kids(c).sort((a, b) => pos.get(a).y - pos.get(b).y)[0]; if (!k) break; p.push(k); c = k; }
    map['upLeg' + s] = p[0]; if (p[1]) map['leg' + s] = p[1]; if (p[2]) map['foot' + s] = p[2];
  }
  // Lengan: lateral |x-cx| > 8% tinggi
  const armStart = {};
  for (const b of bones) {
    if (pos.get(b).y <= hp.y || Math.abs(dx(b)) <= 0.08 * H || !isDesc(hips, b)) continue;
    const p = b.parent; if (!p || !p.isBone || Math.abs(dx(p)) > 0.08 * H) continue;
    const s = sideOf(b);
    if (!armStart[s] || cnt.get(b) > cnt.get(armStart[s])) armStart[s] = b;
  }
  const d = (a, b) => pos.get(a).distanceTo(pos.get(b));
  for (const s of ['L', 'R']) {
    const st = armStart[s]; if (!st) continue;
    const p = [st]; let c = st;
    while (p.length < 4) { const k = kids(c).sort((a, b) => cnt.get(b) - cnt.get(a))[0]; if (!k) break; p.push(k); c = k; }
    let off = 0;
    if (p.length >= 4 && d(p[0], p[1]) < 0.6 * d(p[1], p[2])) { map['shoulder' + s] = p[0]; off = 1; }
    else if (st.parent && st.parent.isBone && !chainSet.has(st.parent) && st.parent !== hips) map['shoulder' + s] = st.parent;
    map['upperArm' + s] = p[off]; if (p[off + 1]) map['foreArm' + s] = p[off + 1]; if (p[off + 2]) map['hand' + s] = p[off + 2];
  }
  restoreQ();
  return map;
}

/* ---------- Rig: peta tulang + rest pose + rotasi ruang-karakter anti-twist ---------- */
const AX = new THREE.Vector3(1, 0, 0), AY = new THREE.Vector3(0, 1, 0), AZ = new THREE.Vector3(0, 0, 1);
const _qx = new THREE.Quaternion(), _qy = new THREE.Quaternion(), _qz = new THREE.Quaternion(), _qd = new THREE.Quaternion(), _ql = new THREE.Quaternion();

export class Rig {
  constructor(root) { this.root = root; this.bones = []; this.map = {}; this.rest = new Map(); this.method = ''; }
  collect() { this.bones = []; this.root.traverse(o => { if (o.isBone) this.bones.push(o); }); }
  saveRest() { // sekali saat load (model sudah dinormalisasi)
    this.root.updateMatrixWorld(true);
    const rq = this.root.getWorldQuaternion(new THREE.Quaternion()).invert();
    this.rest.clear();
    for (const b of this.bones) {
      const P = new THREE.Quaternion();
      if (b.parent) b.parent.getWorldQuaternion(P);
      P.premultiply(rq);
      this.rest.set(b, { q: b.quaternion.clone(), P, Pi: P.clone().invert(), wp: b.getWorldPosition(new THREE.Vector3()) });
    }
  }
  reset() { for (const [b, r] of this.rest) b.quaternion.copy(r.q); }
  // Rotasi sumbu ruang karakter (X=pitch, Y=yaw, Z=roll) → lokal parent. qDelta = qz*qx*qy
  apply(key, x, y, z) {
    const b = this.map[key], r = b && this.rest.get(b); if (!r) return;
    _qx.setFromAxisAngle(AX, x); _qy.setFromAxisAngle(AY, y); _qz.setFromAxisAngle(AZ, z);
    _qd.copy(_qz).multiply(_qx).multiply(_qy);
    _ql.copy(r.Pi).multiply(_qd).multiply(r.P);   // P⁻¹ · qDelta · P
    b.quaternion.premultiply(_ql);
  }
  // Arah putar roll-Z yang MENURUNKAN lengan (bergantung sisi X nyata, bukan label)
  lowerSign(key) {
    const b = this.map[key], r = b && this.rest.get(b), h = this.map.hips && this.rest.get(this.map.hips);
    if (!r) return 1;
    const dx = r.wp.x - (h ? h.wp.x : 0);
    if (Math.abs(dx) < 1e-4) return key.endsWith('L') ? 1 : -1;
    return dx > 0 ? -1 : 1;
  }
  detect() {
    const byName = detectByName(this.bones), n = Object.keys(byName).length;
    if (n >= 8) {
      const geo = detectByGeometry(this), used = new Set(Object.values(byName));
      this.map = byName;
      for (const k of BONE_KEYS) if (!this.map[k] && geo[k] && !used.has(geo[k])) { this.map[k] = geo[k]; used.add(geo[k]); }
      this.method = 'nama tulang' + (Object.keys(this.map).length > n ? ' + posisi 3D' : '');
    } else { this.map = detectByGeometry(this); this.method = 'posisi 3D'; }
    return this.count();
  }
  count() { return BONE_KEYS.filter(k => this.map[k]).length; }
  setBone(key, bone) { for (const k in this.map) if (this.map[k] === bone) delete this.map[k]; this.map[key] = bone; }
  swapLR() {
    for (const p of PAIRS) { const a = this.map[p + 'L'], b = this.map[p + 'R'];
      if (b) this.map[p + 'L'] = b; else delete this.map[p + 'L'];
      if (a) this.map[p + 'R'] = a; else delete this.map[p + 'R']; }
  }
  clear() { this.map = {}; this.method = 'dikosongkan'; }
}
