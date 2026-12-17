// clip-tools.js — Phase 4: alat edit clip hasil convert (murni hitungan, tanpa THREE).
// Semua fungsi mengembalikan clip baru, clip asal tidak diubah.

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const round5 = v => Math.round(v * 100000) / 100000;
const PAIRS = ['shoulder', 'upperArm', 'foreArm', 'hand', 'upLeg', 'leg', 'foot'];

export function cloneClip(clip) {
  return JSON.parse(JSON.stringify(clip));
}

function qNorm(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [round5(q[0] / l), round5(q[1] / l), round5(q[2] / l), round5(q[3] / l)];
}
function qSlerp(a, b, t) {
  let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  let bb = b;
  if (dot < 0) { dot = -dot; bb = b.map(v => -v); }
  if (dot > 0.9995) return qNorm(a.map((v, i) => v + (bb[i] - v) * t));
  const th = Math.acos(clamp(dot, -1, 1)), s = Math.sin(th);
  const wa = Math.sin((1 - t) * th) / s, wb = Math.sin(t * th) / s;
  return qNorm(a.map((v, i) => v * wa + bb[i] * wb));
}
function sampleFrame(clip, t) {
  const frames = clip.frames;
  const dur = clip.durasi || frames[frames.length - 1].t;
  const tt = clamp(t, 0, dur);
  let lo = 0, hi = frames.length - 1;
  if (tt <= frames[0].t) { lo = hi = 0; }
  else if (tt >= frames[hi].t) { lo = hi; }
  else {
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (frames[mid].t <= tt) lo = mid; else hi = mid; }
  }
  const a = frames[lo], b = frames[hi];
  const span = Math.max(b.t - a.t, 1e-9);
  const k = lo === hi ? 0 : clamp((tt - a.t) / span, 0, 1);
  const q = {};
  const keys = new Set([...Object.keys(a.q || {}), ...Object.keys(b.q || {})]);
  for (const key of keys) {
    q[key] = qSlerp((a.q && a.q[key]) || [0, 0, 0, 1], (b.q && b.q[key]) || [0, 0, 0, 1], k);
  }
  const ha = a.hips || [0, 0, 0], hb = b.hips || [0, 0, 0];
  return { t: round5(tt), q, hips: ha.map((v, i) => round5(v + ((hb[i] || 0) - v) * k)) };
}
function finish(clip, frames, durasi) {
  const out = cloneClip(clip);
  out.frames = frames;
  out.durasi = round5(Math.max(durasi, 0.01));
  out.sendi = [...new Set(frames.flatMap(f => Object.keys(f.q || {})))];
  return out;
}

// Potong clip dari start sampai end (detik), frame batas diinterpolasi.
export function trimClip(clip, start, end) {
  const dur = clip.durasi || clip.frames[clip.frames.length - 1].t;
  let a = clamp(+start || 0, 0, dur), b = clamp(end === undefined ? dur : +end, 0, dur);
  if (b - a < 0.05) { b = Math.min(dur, a + 0.05); a = Math.max(0, b - 0.05); }
  const times = [a, ...clip.frames.map(f => f.t).filter(t => t > a + 1e-6 && t < b - 1e-6), b];
  const frames = times.map(t => {
    const f = sampleFrame(clip, t);
    f.t = round5(t - a);
    return f;
  });
  return finish(clip, frames, b - a);
}

// Putar terbalik.
export function reverseClip(clip) {
  const dur = clip.durasi || clip.frames[clip.frames.length - 1].t;
  const frames = [...clip.frames].reverse().map(f => {
    const c = cloneClip(f);
    c.t = round5(dur - f.t);
    return c;
  });
  frames.sort((a, b) => a.t - b.t);
  return finish(clip, frames, dur);
}

// Cermin kiri-kanan: tukar sendi L/R dan cerminkan rotasinya.
// Refleksi bidang sagital (x -> -x) mengubah quaternion (x,y,z,w) jadi (x,-y,-z,w).
export function mirrorClip(clip) {
  const mirrorQ = q => qNorm([q[0], -q[1], -q[2], q[3]]);
  const frames = clip.frames.map(f => {
    const q = {};
    for (const key in (f.q || {})) {
      let target = key;
      for (const p of PAIRS) {
        if (key === p + 'L') target = p + 'R';
        else if (key === p + 'R') target = p + 'L';
      }
      q[target] = mirrorQ(f.q[key]);
    }
    const hips = f.hips ? [round5(-f.hips[0]), f.hips[1], f.hips[2]] : [0, 0, 0];
    return { t: f.t, q, hips };
  });
  return finish(clip, frames, clip.durasi);
}

// Maju lalu mundur, enak buat gerakan yang loop-nya patah.
export function pingpongClip(clip) {
  const dur = clip.durasi || clip.frames[clip.frames.length - 1].t;
  const back = [...clip.frames].reverse()
    .filter(f => f.t > 1e-6 && f.t < dur - 1e-6)
    .map(f => {
      const c = cloneClip(f);
      c.t = round5(dur + (dur - f.t));
      return c;
    });
  const frames = [...cloneClip(clip.frames), ...back, (() => {
    const c = cloneClip(clip.frames[0]);
    c.t = round5(dur * 2);
    return c;
  })()];
  frames.sort((a, b) => a.t - b.t);
  const out = finish(clip, frames, dur * 2);
  out.loop = true;
  return out;
}

// Haluskan sambungan loop: frame di jendela terakhir dibaur ke frame pertama.
export function smoothLoopClip(clip, blendSec) {
  const dur = clip.durasi || clip.frames[clip.frames.length - 1].t;
  const blend = clamp(blendSec || 0.25, 0.05, Math.max(dur / 2, 0.05));
  const first = clip.frames[0];
  const frames = clip.frames.map(f => {
    const c = cloneClip(f);
    if (f.t <= dur - blend) return c;
    const k = clamp((f.t - (dur - blend)) / blend, 0, 1);
    const eased = k * k * (3 - 2 * k);
    for (const key in c.q) {
      c.q[key] = qSlerp(c.q[key], (first.q && first.q[key]) || [0, 0, 0, 1], eased);
    }
    const fh = first.hips || [0, 0, 0];
    c.hips = (c.hips || [0, 0, 0]).map((v, i) => round5(v + ((fh[i] || 0) - v) * eased));
    return c;
  });
  const out = finish(clip, frames, dur);
  out.loop = true;
  return out;
}

// Statistik ringkas buat ditampilkan di editor.
export function clipStats(clip) {
  const frames = clip.frames || [];
  const dur = clip.durasi || (frames.length ? frames[frames.length - 1].t : 0);
  let travel = 0;
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1].hips || [0, 0, 0], b = frames[i].hips || [0, 0, 0];
    travel += Math.hypot(b[0] - a[0], b[2] - a[2]);
  }
  let seamDeg = 0;
  if (frames.length > 1) {
    const a = frames[0].q || {}, b = frames[frames.length - 1].q || {};
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const qa = a[key] || [0, 0, 0, 1], qb = b[key] || [0, 0, 0, 1];
      const dot = clamp(Math.abs(qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3]), 0, 1);
      seamDeg = Math.max(seamDeg, 2 * Math.acos(dot) * 180 / Math.PI);
    }
  }
  return {
    durasi: dur,
    frames: frames.length,
    sendi: clip.sendi ? clip.sendi.length : 0,
    jarakPinggul: travel,
    seamDeg
  };
}

// Export clip jadi file .js yang bisa langsung di-import game.
export function clipsToJS(clips, exportName) {
  const name = exportName || 'CLIP_ANIMASI';
  return '// clip-animasi.js — hasil export Animator Bakso Boss.\n' +
    '// Pakai: import { ' + name + ' } from \'./clip-animasi.js\';\n' +
    '// lalu daftarkan tiap clip ke ProceduralAnimator lewat animator.registerClip(clip).\n' +
    'export const ' + name + ' = ' + JSON.stringify(clips, null, 2) + ';\n';
}
