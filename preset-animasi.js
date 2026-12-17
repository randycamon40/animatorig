// preset-animasi.js — daftar preset animasi prosedural Bakso Boss.
// File ini sejajar dengan index.html. Ini file yang paling sering diedit:
// gerakan kurang bagus -> ubah angkanya di sini. Mau preset baru -> copy satu blok, ganti id + label.
// Tombol di tab Animasi dibuat otomatis dari daftar ini, tidak perlu edit app.js / index.html.
//
// Aturan:
// - id JANGAN diganti setelah dipakai (id = state di game). label bebas diganti.
// - Satuan rotasi radian. Karakter menghadap +Z, kiri karakter di +X.
// - spine/chest/neck/head: x positif = bungkuk/menunduk ke depan, x negatif = tegak ke belakang.
// - upLeg: x negatif = paha maju, x positif = paha mundur.
// - leg: x positif = lutut menekuk (betis ke belakang).
// - upperArm: y negatif untuk kiri dan y positif untuk kanan = lengan maju.
// - foreArm: y negatif untuk kiri dan y positif untuk kanan = siku menekuk ke depan.
// - upperArm z: kiri positif / kanan negatif = lengan menjauh dari badan atau naik.
//   Kiri negatif / kanan positif = lengan masuk, turun, atau menyilang.
// - upperArm.x dan foreArm.x adalah twist, bukan angkat lengan atau tekuk siku.
// - tetap = posisi dasar sendi. goyang = besar ayunan. kecepatan = ritme (putaran/detik).
// - fase = geser ritme 0..1 (kaki kiri-kanan beda fase 0.5 biar bergantian).
// - pola: 'sin' (ayun dua arah, default), 'tekuk' (cuma satu arah, buat lutut / lompat kecil),
//   'tahan' (gerak lalu berhenti sebentar, buat sendok ke mulut / kasir).
// - pinggulY = naik-turun panggul dalam unit (tinggi model 1.65). Negatif = turun (duduk).
// - props = benda yang muncul di tangan: bowl, spoon, ladle, tray, notepad, pencil,
//   receipt, cloth, broom, cane.
// - Kunci tulang: hips, spine, chest, neck, head, shoulderL/R, upperArmL/R,
//   foreArmL/R, handL/R, upLegL/R, legL/R, footL/R.
// - Nilai z lengan di preset ini relatif terhadap posisi A-pose (slider Turunkan Lengan).

export const PRESET_ANIMASI = [
  // ---------- Dasar ----------
  { id: 'idle', label: 'Idle', grup: 'Dasar', loop: true, props: [],
    pinggulY: { tetap: 0, goyang: 0.008, kecepatan: 0.5 },
    tulang: {
      spine: { x: { tetap: 0.02, goyang: 0.02, kecepatan: 0.25 } },
      chest: { x: { tetap: 0.03, goyang: 0.035, kecepatan: 0.25 } },
      head: { y: { goyang: 0.08, kecepatan: 0.12 } },
      upperArmL: { z: { tetap: 0.06, goyang: 0.03, kecepatan: 0.25 } },
      upperArmR: { z: { tetap: -0.06, goyang: -0.03, kecepatan: 0.25 } },
      foreArmL: { y: { tetap: -0.18, goyang: -0.04, kecepatan: 0.25 } },
      foreArmR: { y: { tetap: 0.18, goyang: 0.04, kecepatan: 0.25 } },
      hips: { y: { goyang: 0.03, kecepatan: 0.12 } }
    } },
  { id: 'walk', label: 'Jalan', grup: 'Dasar', loop: true, props: [],
    pinggulY: { tetap: -0.02, goyang: 0.03, kecepatan: 1.6 },
    tulang: {
      upLegL: { x: { goyang: 0.55, kecepatan: 0.8, fase: 0 } },
      upLegR: { x: { goyang: 0.55, kecepatan: 0.8, fase: 0.5 } },
      legL: { x: { tetap: 0.08, goyang: 0.6, kecepatan: 0.8, fase: 0.35, pola: 'tekuk' } },
      legR: { x: { tetap: 0.08, goyang: 0.6, kecepatan: 0.8, fase: 0.85, pola: 'tekuk' } },
      footL: { x: { goyang: 0.25, kecepatan: 0.8, fase: 0.1 } },
      footR: { x: { goyang: 0.25, kecepatan: 0.8, fase: 0.6 } },
      upperArmL: { y: { goyang: -0.45, kecepatan: 0.8, fase: 0 }, z: { tetap: 0.08 } },
      upperArmR: { y: { goyang: 0.45, kecepatan: 0.8, fase: 0.5 }, z: { tetap: -0.08 } },
      foreArmL: { y: { tetap: -0.35, goyang: -0.15, kecepatan: 0.8, fase: 0 } },
      foreArmR: { y: { tetap: 0.35, goyang: 0.15, kecepatan: 0.8, fase: 0.5 } },
      hips: { y: { goyang: 0.06, kecepatan: 0.8 }, z: { goyang: 0.04, kecepatan: 1.6 } },
      chest: { y: { goyang: -0.05, kecepatan: 0.8 }, x: { tetap: 0.05 } },
      head: { x: { tetap: 0.03 } }
    } },
  { id: 'sit', label: 'Duduk', grup: 'Dasar', loop: true, props: [],
    pinggulY: { tetap: -0.34, goyang: 0.004, kecepatan: 0.25 },
    tulang: {
      upLegL: { x: { tetap: -1.35 } }, upLegR: { x: { tetap: -1.35 } },
      legL: { x: { tetap: 1.3 } }, legR: { x: { tetap: 1.3 } },
      footL: { x: { tetap: 0.05 } }, footR: { x: { tetap: 0.05 } },
      spine: { x: { tetap: 0.08 } },
      chest: { x: { tetap: 0.04, goyang: 0.03, kecepatan: 0.25 } },
      head: { x: { tetap: 0.05 }, y: { goyang: 0.06, kecepatan: 0.12 } },
      upperArmL: { y: { tetap: -0.35 }, z: { tetap: 0.12 } },
      upperArmR: { y: { tetap: 0.35 }, z: { tetap: -0.12 } },
      foreArmL: { y: { tetap: -0.35 } }, foreArmR: { y: { tetap: 0.35 } }
    } },
  { id: 'eat', label: 'Makan', grup: 'Dasar', loop: true, props: ['bowl', 'spoon'],
    pinggulY: { tetap: -0.34 },
    tulang: {
      upLegL: { x: { tetap: -1.35 } }, upLegR: { x: { tetap: -1.35 } },
      legL: { x: { tetap: 1.3 } }, legR: { x: { tetap: 1.3 } },
      footL: { x: { tetap: 0.05 } }, footR: { x: { tetap: 0.05 } },
      spine: { x: { tetap: 0.12 } }, chest: { x: { tetap: 0.08 } },
      head: { x: { tetap: 0.18, goyang: 0.06, kecepatan: 0.35, pola: 'tahan' } },
      upperArmL: { y: { tetap: -0.45 }, z: { tetap: 0.25 } },
      foreArmL: { y: { tetap: -1.3 } },
      upperArmR: { y: { tetap: 0.45, goyang: 0.35, kecepatan: 0.35, pola: 'tahan' }, z: { tetap: -0.15 } },
      foreArmR: { y: { tetap: 1.2, goyang: 0.75, kecepatan: 0.35, pola: 'tahan' } }
    } },
  { id: 'talk', label: 'Ngobrol', grup: 'Dasar', loop: true, props: [],
    pinggulY: { goyang: 0.006, kecepatan: 1 },
    tulang: {
      head: { y: { goyang: 0.18, kecepatan: 0.5 }, x: { goyang: 0.06, kecepatan: 1 } },
      chest: { y: { goyang: 0.05, kecepatan: 0.5 }, x: { tetap: 0.04 } },
      upperArmL: { y: { tetap: -0.3, goyang: -0.18, kecepatan: 0.7, fase: 0 }, z: { tetap: 0.12 } },
      upperArmR: { y: { tetap: 0.3, goyang: 0.18, kecepatan: 0.7, fase: 0.5 }, z: { tetap: -0.12 } },
      foreArmL: { y: { tetap: -0.7, goyang: -0.25, kecepatan: 0.7, fase: 0.25 } },
      foreArmR: { y: { tetap: 0.7, goyang: 0.25, kecepatan: 0.7, fase: 0.75 } },
      handL: { y: { goyang: -0.2, kecepatan: 1.4 } },
      handR: { y: { goyang: 0.2, kecepatan: 1.4, fase: 0.5 } }
    } },
  { id: 'happy', label: 'Senang', grup: 'Dasar', loop: true, props: [],
    pinggulY: { tetap: 0, goyang: 0.07, kecepatan: 1.6, pola: 'tekuk' },
    tulang: {
      upperArmL: { z: { tetap: -0.7, goyang: -0.25, kecepatan: 1.6 } },
      upperArmR: { z: { tetap: 0.7, goyang: 0.25, kecepatan: 1.6 } },
      foreArmL: { y: { tetap: -0.4 } }, foreArmR: { y: { tetap: 0.4 } },
      head: { z: { goyang: 0.08, kecepatan: 0.8 }, x: { tetap: -0.05 } },
      hips: { z: { goyang: 0.06, kecepatan: 0.8 } },
      chest: { x: { tetap: -0.04 } }
    } },
  { id: 'angry', label: 'Marah', grup: 'Dasar', loop: true, props: [],
    pinggulY: { tetap: -0.02 },
    tulang: {
      spine: { x: { tetap: 0.18 } }, chest: { x: { tetap: 0.12 } },
      head: { x: { tetap: 0.15 }, y: { goyang: 0.12, kecepatan: 1.2 } },
      upperArmL: { y: { tetap: -0.2 }, z: { tetap: 0.35 } },
      upperArmR: { y: { tetap: 0.2 }, z: { tetap: -0.35 } },
      foreArmL: { y: { tetap: -1.0, goyang: -0.12, kecepatan: 2 } },
      foreArmR: { y: { tetap: 1.0, goyang: 0.12, kecepatan: 2, fase: 0.5 } },
      upLegL: { z: { tetap: 0.08 } }, upLegR: { z: { tetap: -0.08 } }
    } },

  // ---------- Staf warung bakso ----------
  { id: 'take_order', label: 'Catat Pesanan', grup: 'Staf', loop: true, props: ['notepad', 'pencil'],
    tulang: {
      spine: { x: { tetap: 0.08 } }, head: { x: { tetap: 0.22 }, y: { goyang: 0.05, kecepatan: 0.4 } },
      upperArmL: { y: { tetap: -0.3 }, z: { tetap: 0.2 } },
      foreArmL: { y: { tetap: -1.3 } },
      upperArmR: { y: { tetap: 0.25 }, z: { tetap: -0.15 } },
      foreArmR: { y: { tetap: 1.35, goyang: 0.18, kecepatan: 2.2 } },
      handR: { y: { goyang: 0.15, kecepatan: 2.2 } }
    } },
  { id: 'cook', label: 'Masak', grup: 'Staf', loop: true, props: ['ladle'],
    pinggulY: { goyang: 0.008, kecepatan: 1.1 },
    tulang: {
      spine: { x: { tetap: 0.16 } }, chest: { x: { tetap: 0.1 } }, head: { x: { tetap: 0.2 } },
      upperArmR: { y: { tetap: 0.55, goyang: 0.2, kecepatan: 1.1 }, z: { tetap: -0.15 } },
      foreArmR: { y: { tetap: 0.85, goyang: 0.3, kecepatan: 1.1, fase: 0.25 } },
      upperArmL: { y: { tetap: -0.4 }, z: { tetap: 0.2 } },
      foreArmL: { y: { tetap: -0.9 } },
      hips: { z: { goyang: 0.03, kecepatan: 0.55 } }
    } },
  { id: 'serve', label: 'Antar', grup: 'Staf', loop: true, props: ['tray'],
    pinggulY: { tetap: -0.015, goyang: 0.02, kecepatan: 1.6 },
    tulang: {
      upLegL: { x: { goyang: 0.35, kecepatan: 0.8, fase: 0 } },
      upLegR: { x: { goyang: 0.35, kecepatan: 0.8, fase: 0.5 } },
      legL: { x: { tetap: 0.06, goyang: 0.4, kecepatan: 0.8, fase: 0.35, pola: 'tekuk' } },
      legR: { x: { tetap: 0.06, goyang: 0.4, kecepatan: 0.8, fase: 0.85, pola: 'tekuk' } },
      upperArmL: { y: { tetap: -0.3 }, z: { tetap: 0.25 } },
      foreArmL: { y: { tetap: -1.3 } },
      upperArmR: { y: { goyang: 0.3, kecepatan: 0.8, fase: 0.5 }, z: { tetap: -0.08 } },
      foreArmR: { y: { tetap: 0.3 } },
      chest: { x: { tetap: 0.04 } }, head: { x: { tetap: 0.02 } }
    } },
  { id: 'cashier', label: 'Kasir', grup: 'Staf', loop: true, props: ['receipt'],
    tulang: {
      spine: { x: { tetap: 0.06 } },
      head: { x: { tetap: 0.15 }, y: { goyang: 0.1, kecepatan: 0.6 } },
      upperArmR: { y: { tetap: 0.4, goyang: 0.2, kecepatan: 0.6, pola: 'tahan' }, z: { tetap: -0.12 } },
      foreArmR: { y: { tetap: 0.95 } },
      upperArmL: { y: { tetap: -0.3 }, z: { tetap: 0.15 } },
      foreArmL: { y: { tetap: -0.8 } }
    } },
  { id: 'clean', label: 'Lap Meja', grup: 'Staf', loop: true, props: ['cloth'],
    tulang: {
      spine: { x: { tetap: 0.35 } }, chest: { x: { tetap: 0.2 } }, head: { x: { tetap: 0.25 } },
      upperArmR: { y: { tetap: 0.55, goyang: 0.3, kecepatan: 1.4 }, z: { tetap: -0.1 } },
      foreArmR: { y: { tetap: 0.65, goyang: 0.15, kecepatan: 1.4, fase: 0.25 } },
      upperArmL: { y: { tetap: -0.35 }, z: { tetap: 0.15 } },
      foreArmL: { y: { tetap: -0.7 } },
      hips: { y: { goyang: 0.05, kecepatan: 0.7 } }
    } },
  { id: 'sweep', label: 'Sapu', grup: 'Staf', loop: true, props: ['broom'],
    pinggulY: { tetap: -0.02 },
    tulang: {
      spine: { x: { tetap: 0.3 } }, chest: { x: { tetap: 0.15 }, y: { goyang: 0.1, kecepatan: 0.7 } },
      head: { x: { tetap: 0.25 } },
      upperArmL: { y: { tetap: -0.5, goyang: -0.2, kecepatan: 0.7 }, z: { tetap: 0.2 } },
      upperArmR: { y: { tetap: 0.5, goyang: 0.2, kecepatan: 0.7 }, z: { tetap: -0.2 } },
      foreArmL: { y: { tetap: -0.55 } }, foreArmR: { y: { tetap: 0.55 } },
      hips: { y: { goyang: 0.12, kecepatan: 0.7 } },
      upLegL: { x: { tetap: -0.08 } }, upLegR: { x: { tetap: 0.08 } }
    } },
  { id: 'rest', label: 'Istirahat', grup: 'Staf', loop: true, props: [],
    pinggulY: { tetap: -0.03, goyang: 0.005, kecepatan: 0.18 },
    tulang: {
      spine: { x: { tetap: 0.12 } },
      chest: { x: { tetap: 0.06, goyang: 0.025, kecepatan: 0.18 } },
      head: { x: { tetap: 0.18 }, z: { tetap: 0.12 } },
      upperArmL: { z: { tetap: 0.12 } }, upperArmR: { z: { tetap: -0.12 } },
      foreArmL: { y: { tetap: -0.25 } }, foreArmR: { y: { tetap: 0.25 } }
    } },
  { id: 'strike', label: 'Mogok', grup: 'Staf', loop: true, props: [],
    pinggulY: { tetap: -0.02 },
    tulang: {
      spine: { x: { tetap: 0.22 } }, chest: { x: { tetap: 0.15 } },
      head: { x: { tetap: 0.3 }, y: { tetap: 0.25 } },
      upperArmL: { y: { tetap: -0.35 }, z: { tetap: -0.5 } },
      upperArmR: { y: { tetap: 0.35 }, z: { tetap: 0.5 } },
      foreArmL: { y: { tetap: -1.2 } }, foreArmR: { y: { tetap: 1.2 } },
      hips: { z: { tetap: 0.05 }, y: { goyang: 0.01, kecepatan: 0.08 } }
    } },

  // ---------- Khusus ----------
  { id: 'surprised', label: 'Kaget', grup: 'Khusus', loop: false, durasi: 0.8, props: [],
    pinggulY: { tetap: 0.03, goyang: 0.04, kecepatan: 1.25, pola: 'tekuk' },
    tulang: {
      spine: { x: { tetap: -0.08 } }, chest: { x: { tetap: -0.05 } },
      head: { x: { tetap: -0.18 } },
      upperArmL: { z: { tetap: -1.0 } }, upperArmR: { z: { tetap: 1.0 } },
      foreArmL: { y: { tetap: -0.3 } }, foreArmR: { y: { tetap: 0.3 } },
      upLegL: { x: { tetap: -0.1 } }, upLegR: { x: { tetap: 0.1 } }
    } },
  { id: 'graduate', label: 'Wisuda', grup: 'Khusus', loop: true, props: ['receipt'],
    pinggulY: { tetap: 0, goyang: 0.06, kecepatan: 1.5, pola: 'tekuk' },
    tulang: {
      upperArmL: { z: { tetap: -1.2, goyang: -0.2, kecepatan: 1.5 } },
      upperArmR: { z: { tetap: 1.2, goyang: 0.2, kecepatan: 1.5 } },
      foreArmL: { y: { tetap: -0.25 } }, foreArmR: { y: { tetap: 0.25 } },
      head: { x: { tetap: -0.08 }, z: { goyang: 0.06, kecepatan: 0.75 } },
      chest: { x: { tetap: -0.05 } },
      hips: { z: { goyang: 0.05, kecepatan: 0.75 } }
    } },
  { id: 'cane_idle', label: 'Eyang Diam', grup: 'Khusus', loop: true, props: ['cane'],
    pinggulY: { tetap: -0.02, goyang: 0.004, kecepatan: 0.2 },
    tulang: {
      spine: { x: { tetap: 0.18 } }, chest: { x: { tetap: 0.1 } }, head: { x: { tetap: 0.12 } },
      upperArmR: { y: { tetap: 0.35 }, z: { tetap: -0.1 } },
      foreArmR: { y: { tetap: 0.55 } },
      upperArmL: { y: { tetap: -0.1 }, z: { tetap: 0.15 } },
      foreArmL: { y: { tetap: -0.25 } },
      hips: { z: { tetap: 0.04 } },
      upLegL: { x: { tetap: -0.05 } }, upLegR: { x: { tetap: 0.05 } }
    } },
  { id: 'cane_walk', label: 'Eyang Jalan', grup: 'Khusus', loop: true, props: ['cane'],
    pinggulY: { tetap: -0.03, goyang: 0.015, kecepatan: 1.1 },
    tulang: {
      spine: { x: { tetap: 0.18 } }, chest: { x: { tetap: 0.1 } }, head: { x: { tetap: 0.12 } },
      upLegL: { x: { goyang: 0.28, kecepatan: 0.55, fase: 0 } },
      upLegR: { x: { goyang: 0.28, kecepatan: 0.55, fase: 0.5 } },
      legL: { x: { tetap: 0.05, goyang: 0.3, kecepatan: 0.55, fase: 0.35, pola: 'tekuk' } },
      legR: { x: { tetap: 0.05, goyang: 0.3, kecepatan: 0.55, fase: 0.85, pola: 'tekuk' } },
      upperArmR: { y: { tetap: 0.35, goyang: 0.06, kecepatan: 0.55 }, z: { tetap: -0.1 } },
      foreArmR: { y: { tetap: 0.55 } },
      upperArmL: { y: { goyang: -0.2, kecepatan: 0.55, fase: 0 }, z: { tetap: 0.15 } },
      foreArmL: { y: { tetap: -0.3 } },
      hips: { y: { goyang: 0.04, kecepatan: 0.55 }, z: { goyang: 0.03, kecepatan: 1.1 } }
    } }
];
