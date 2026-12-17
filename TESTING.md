# Pengujian Phase 1
1. Buka lewat HTTP: placeholder muncul, overlay hilang, konsol tanpa error. Buka lewat `file://` → muncul pesan jelas.
2. Panel → Rangka: placeholder terdeteksi 19/19 (metode: nama tulang).
3. Muat GLB Anda (Draco/Meshopt/biasa): tinggi 1,65, berdiri di lantai, di tengah. File > 5 MB → toast peringatan.
4. Rangka → "Kosongkan Pemetaan" → "Deteksi Ulang Otomatis" → hitung sendi terpetakan.
5. Rename semua bone ke `Bone_1…` di model uji lain → deteksi harus jatuh ke "posisi 3D".
6. 🎯 Klik 3D: banner biru muncul, titik biru terlihat, ketuk tubuh/titik → dropdown berubah.
7. Tes Sendi: 12 tombol; sendi yang bergoyang harus sesuai labelnya (jika terbalik kiri/kanan → "Tukar Kiri ↔ Kanan").
8. Pose A/T + slider 0–95°: kedua lengan turun simetris. Kamera Depan/Iso/Samping/Reset, Putar (turntable).
9. Uji di Android Chrome + iOS Safari: semua tombol ≥ 44 px, panel tidak menutup model sepenuhnya.
