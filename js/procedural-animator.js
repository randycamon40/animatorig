// procedural-animator.js — mesin animasi Bakso Boss (Phase 2 prosedural + Phase 3 clip + Phase 4 kecepatan per clip).
// Preset prosedural TIDAK di file ini, preset ada di ../preset-animasi.js (sejajar index.html).
// Clip hasil convert Phase 3 didaftarkan lewat registerClip() dengan bentuk:
//   { id, label, type:'clip', durasi, loop, inPlace, kecepatan (opsional, pengali),
//     frames:[{ t, q:{ hips:[x,y,z,w], ... }, hips:[x,y,z] }] }
// q adalah delta rotasi ruang-karakter relatif terhadap sendi induknya,
// hips adalah offset pinggul ternormalisasi terhadap tinggi pinggul sumber.
//
// Cara pakai:
//   const animator = new ProceduralAnimator(root, boneMap, {
//     presets: PRESET_ANIMASI,
//     applyQuaternion: (key, q) => { ... },   // q = {x,y,z,w} delta ruang-karakter
//     applyHipsOffset: ([x,y,z]) => { ... },  // offset pinggul dalam meter
//     getHipsScale: () => 0.95,               // tinggi pinggul target (meter)
//     getArmDropRad: () => 1.3,
//     getLowerSign: key => rig.lowerSign(key)
//   });
//   animator.setPose('walk', { blendDuration: 0.2 });
//   // tiap frame, setelah rig.reset():
//   animator.update(dt);

const ALIAS = { work: 'cook', celebrate: 'graduate' };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ---------- Quaternion kecil-kecilan (tanpa THREE, biar file ini mandiri) ---------- */
const qIdent = () => ({ x: 0, y: 0, z: 0, w: 1 });
function qAxis(ax, ay, az, rad) {
  const s = Math.sin(rad / 2);
  return { x: ax * s, y: ay * s, z: az * s, w: Math.cos(rad / 2) };
}
function qMul(a, b) { // a * b (b diterapkan dulu)
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z
  };
}
function qNorm(q) {
  const l = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  return { x: q.x / l, y: q.y / l, z: q.z / l, w: q.w / l };
}
function qFromEulerXYZChar(x, y, z) { // sama seperti Rig.apply: qDelta = qz * qx * qy
  return qMul(qAxis(0, 0, 1, z), qMul(qAxis(1, 0, 0, x), qAxis(0, 1, 0, y)));
}
function qFromArray(a) {
  if (!a) return qIdent();
  if (Array.isArray(a)) return qNorm({ x: a[0] || 0, y: a[1] || 0, z: a[2] || 0, w: a[3] === undefined ? 1 : a[3] });
  return qNorm({ x: a.x || 0, y: a.y || 0, z: a.z || 0, w: a.w === undefined ? 1 : a.w });
}
function qFromUnitVectors(a, b) {
  const d = clamp(a.x * b.x + a.y * b.y + a.z * b.z, -1, 1);
  if (d > 0.999999) return qIdent();
  if (d < -0.999999) {
    const ax = Math.abs(a.x) < 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
    const x = a.y * ax.z - a.z * ax.y, y = a.z * ax.x - a.x * ax.z, z = a.x * ax.y - a.y * ax.x;
    const l = Math.hypot(x, y, z) || 1;
    return qAxis(x / l, y / l, z / l, Math.PI);
  }
  return qNorm({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x, w: 1 + d });
}

function qSlerp(a, b, t) {
  let dot = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
  let bb = b;
  if (dot < 0) { dot = -dot; bb = { x: -b.x, y: -b.y, z: -b.z, w: -b.w }; }
  if (dot > 0.9995) {
    return qNorm({
      x: a.x + (bb.x - a.x) * t, y: a.y + (bb.y - a.y) * t,
      z: a.z + (bb.z - a.z) * t, w: a.w + (bb.w - a.w) * t
    });
  }
  const th = Math.acos(clamp(dot, -1, 1)), s = Math.sin(th);
  const wa = Math.sin((1 - t) * th) / s, wb = Math.sin(t * th) / s;
  return { x: a.x * wa + bb.x * wb, y: a.y * wa + bb.y * wb, z: a.z * wa + bb.z * wb, w: a.w * wa + bb.w * wb };
}

/* ---------- Preset prosedural ---------- */
function wave(pola, putaran) {
  const s = Math.sin(putaran * Math.PI * 2);
  if (pola === 'tekuk') return Math.max(0, s);
  if (pola === 'tahan') return clamp(s * 1.6, -1, 1);
  return s;
}
function nilaiTrack(track, t) {
  if (!track) return 0;
  const tetap = track.tetap || 0;
  if (!track.goyang) return tetap;
  return tetap + track.goyang * wave(track.pola, (track.kecepatan || 1) * t + (track.fase || 0));
}

export class ProceduralAnimator {
  constructor(root, boneMap, opts = {}) {
    this.root = root || null;
    this.boneMap = boneMap || {};
    this.opts = opts;
    this.presets = new Map();
    (opts.presets || []).forEach(p => this.registerPreset(p));
    this.current = null;      // preset/clip aktif
    this.time = 0;            // waktu preset aktif
    this.speed = 1;
    this.modifiers = { rokSarung: false, bungkukEyang: false, langkahPendek: false };
    this.pose = {};           // pose terakhir {key:{x,y,z,w}} delta quaternion
    this.hipsOffset = [0, 0, 0]; // offset pinggul meter
    this.pinggulY = 0;        // kompatibilitas lama
    this._from = null;        // snapshot pose sebelum blend
    this._fromHips = [0, 0, 0];
    this._blendT = 1;
    this._blendDur = 0.2;
  }

  registerPreset(preset) {
    if (!preset || !preset.id) return null;
    this.presets.set(preset.id, preset);
    return preset;
  }
  registerClip(clip) {
    if (!clip || !clip.id || clip.type !== 'clip' || !Array.isArray(clip.frames) || !clip.frames.length) return null;
    if (!(clip.durasi > 0) || !isFinite(clip.durasi)) return null;
    if (clip.frames.some(f => !f || !(f.t >= 0) || !isFinite(f.t) || !f.q || typeof f.q !== 'object')) return null;
    return this.registerPreset(clip);
  }
  unregisterPreset(id) {
    if (this.current && this.current.id === id) this.stop(0);
    this.presets.delete(id);
  }

  listPresets() { return [...this.presets.values()]; }
  get activeId() { return this.current ? this.current.id : null; }
  get blending() { return this._blendT < 1; }

  setModel(root, boneMap) { this.root = root || null; if (boneMap) this.boneMap = boneMap; this.stop(0); }
  setBoneMap(boneMap) { this.boneMap = boneMap || {}; }

  _snapshot() {
    const out = {};
    for (const k in this.pose) out[k] = { ...this.pose[k] };
    return out;
  }

  setPose(name, { blendDuration = 0.2 } = {}) {
    const id = ALIAS[name] || name;
    const preset = this.presets.get(id);
    if (!preset) return false;
    this._from = this._snapshot();
    this._fromHips = [...this.hipsOffset];
    this._blendT = blendDuration > 0 ? 0 : 1;
    this._blendDur = Math.max(blendDuration, 0.001);
    this.current = preset;
    this.time = 0;
    return true;
  }

  stop(blendDuration = 0.2) {
    if (!this.current && !this.blending) { this.pose = {}; this.hipsOffset = [0, 0, 0]; this.pinggulY = 0; return; }
    this._from = this._snapshot();
    this._fromHips = [...this.hipsOffset];
    this._blendT = blendDuration > 0 ? 0 : 1;
    this._blendDur = Math.max(blendDuration, 0.001);
    this.current = null;
    if (blendDuration <= 0) { this.pose = {}; this.hipsOffset = [0, 0, 0]; this.pinggulY = 0; }
  }

  _speedFactor() {
    let f = this.speed;
    if (this.current && this.current.type === 'clip' && this.current.kecepatan) {
      f *= clamp(this.current.kecepatan, 0.1, 4);
    }
    const id = this.current && this.current.id;
    const jalan = id === 'walk' || id === 'serve' || id === 'cane_walk';
    if (jalan && this.modifiers.rokSarung) f *= 0.65;
    if (jalan && this.modifiers.langkahPendek) f *= 0.75;
    return f;
  }

  _evaluateProcedural(p, t) {
    const euler = {};
    const tt = p.loop === false && p.durasi ? Math.min(t, p.durasi) : t;
    const pinggulY = nilaiTrack(p.pinggulY, tt);
    for (const key in (p.tulang || {})) {
      const tr = p.tulang[key] || {};
      euler[key] = { x: nilaiTrack(tr.x, tt), y: nilaiTrack(tr.y, tt), z: nilaiTrack(tr.z, tt) };
    }
    const m = this.modifiers;
    if (m.bungkukEyang) {
      euler.spine = euler.spine || { x: 0, y: 0, z: 0 }; euler.spine.x += 0.18;
      euler.chest = euler.chest || { x: 0, y: 0, z: 0 }; euler.chest.x += 0.08;
      euler.head = euler.head || { x: 0, y: 0, z: 0 }; euler.head.x -= 0.1;
    }
    if (m.langkahPendek && (p.id === 'walk' || p.id === 'serve')) {
      for (const k of ['upLegL', 'upLegR', 'legL', 'legR']) if (euler[k]) euler[k].x *= 0.6;
    }
    if (m.rokSarung) {
      for (const k of ['upLegL', 'upLegR']) if (euler[k]) euler[k].x = clamp(euler[k].x, -0.28, 0.28);
      for (const k of ['legL', 'legR']) if (euler[k]) euler[k].x = clamp(euler[k].x, -0.35, 0.35);
    }
    // Turunkan lengan T-Pose: nilai z preset relatif terhadap A-pose.
    const drop = this.opts.getArmDropRad ? this.opts.getArmDropRad() : 0;
    if (drop) {
      for (const k of ['upperArmL', 'upperArmR']) {
        euler[k] = euler[k] || { x: 0, y: 0, z: 0 };
        const sign = this.opts.getLowerSign ? this.opts.getLowerSign(k) : (k.endsWith('L') ? 1 : -1);
        euler[k].z += drop * sign;
      }
    }
    const pose = {};
    for (const k in euler) pose[k] = qFromEulerXYZChar(euler[k].x, euler[k].y, euler[k].z);
    return { pose, hipsOffset: [0, pinggulY, 0] };
  }

  _evaluateClip(p, t) {
    const frames = p.frames;
    const dur = Math.max(p.durasi || frames[frames.length - 1].t || 0, 0.001);
    let tt = t;
    if (p.loop === false) tt = Math.min(tt, dur);
    else tt = ((tt % dur) + dur) % dur;
    // Cari segmen frame (binary search).
    let lo = 0, hi = frames.length - 1;
    if (tt <= frames[0].t) { lo = hi = 0; }
    else if (tt >= frames[hi].t) { lo = hi; }
    else {
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (frames[mid].t <= tt) lo = mid; else hi = mid; }
    }
    const a = frames[lo], b = frames[hi];
    const span = Math.max(b.t - a.t, 1e-6);
    const k = lo === hi ? 0 : clamp((tt - a.t) / span, 0, 1);
    const pose = {};
    const keys = new Set([...Object.keys(a.q || {}), ...Object.keys(b.q || {})]);
    for (const key of keys) pose[key] = qSlerp(qFromArray(a.q && a.q[key]), qFromArray(b.q && b.q[key]), k);
    // Clip itu delta dari rest sumber (Mixamo T-pose). Arah rest tulang
    // model tujuan bisa beda (A-pose, siku nekuk, lengan agak ke depan),
    // jadi koreksi arah rest-nya ke arah rest sumber dulu. Kalau tidak,
    // delta clip ditumpuk di atas rest yang sudah beda dan posenya aneh.
    if (this.opts.getRestDir) {
      for (const k of ['upperArmL', 'upperArmR', 'foreArmL', 'foreArmR']) {
        if (!pose[k]) continue;
        const dir = this.opts.getRestDir(k);
        if (!dir) continue;
        const arm = k.startsWith('upperArm') || k.startsWith('foreArm');
        const sign = this.opts.getLowerSign ? this.opts.getLowerSign(k) : (k.endsWith('L') ? 1 : -1);
        const src = arm ? { x: -sign, y: 0, z: 0 } : { x: 0, y: -1, z: 0 };
        pose[k] = qMul(pose[k], qFromUnitVectors(dir, src));
      }
    }
    const ha = a.hips || [0, 0, 0], hb = b.hips || [0, 0, 0];
    const scale = this.opts.getHipsScale ? this.opts.getHipsScale() : 1;
    let hx = (ha[0] + (hb[0] - ha[0]) * k) * scale;
    const hy = (ha[1] + (hb[1] - ha[1]) * k) * scale;
    let hz = (ha[2] + (hb[2] - ha[2]) * k) * scale;
    if (p.inPlace) { hx = 0; hz = 0; }
    return { pose, hipsOffset: [hx, hy, hz] };
  }

  _evaluate(t) {
    const p = this.current;
    if (!p) return { pose: {}, hipsOffset: [0, 0, 0] };
    return p.type === 'clip' ? this._evaluateClip(p, t) : this._evaluateProcedural(p, t);
  }

  update(dt) {
    dt = clamp(dt || 0, 0, 0.1);
    if (this.current) this.time += dt * this._speedFactor();
    const target = this._evaluate(this.time);
    if (this.blending) {
      this._blendT = Math.min(1, this._blendT + dt / this._blendDur);
      const k = this._blendT * this._blendT * (3 - 2 * this._blendT);
      const keys = new Set([...Object.keys(this._from || {}), ...Object.keys(target.pose)]);
      const pose = {};
      for (const key of keys) {
        pose[key] = qSlerp((this._from && this._from[key]) || qIdent(), target.pose[key] || qIdent(), k);
      }
      this.pose = pose;
      this.hipsOffset = [0, 1, 2].map(i => this._fromHips[i] + (target.hipsOffset[i] - this._fromHips[i]) * k);
    } else {
      this.pose = target.pose;
      this.hipsOffset = target.hipsOffset;
    }
    this.pinggulY = this.hipsOffset[1];
    if (this.opts.applyQuaternion) {
      for (const key in this.pose) {
        if (this.boneMap && !this.boneMap[key]) continue;
        this.opts.applyQuaternion(key, this.pose[key]);
      }
    } else if (this.opts.applyRotation) {
      // Fallback lama: delta quaternion diubah kasar ke Euler XYZ.
      for (const key in this.pose) {
        if (this.boneMap && !this.boneMap[key]) continue;
        const q = this.pose[key];
        const x = Math.atan2(2 * (q.w * q.x + q.y * q.z), 1 - 2 * (q.x * q.x + q.y * q.y));
        const y = Math.asin(clamp(2 * (q.w * q.y - q.z * q.x), -1, 1));
        const z = Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.y * q.y + q.z * q.z));
        this.opts.applyRotation(key, x, y, z);
      }
    }
    if (this.opts.applyHipsOffset) this.opts.applyHipsOffset(this.hipsOffset);
    else if (this.opts.applyHipsY) this.opts.applyHipsY(this.pinggulY);
    return { tulang: this.pose, pinggul: this.hipsOffset, pinggulY: this.pinggulY };
  }

  dispose() { this.stop(0); this.presets.clear(); this.root = null; this.boneMap = {}; }
}
