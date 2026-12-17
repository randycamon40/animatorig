# Animator Prosedural Bakso Boss (Phase 1)

## Cara menjalankan
```
cd bakso-boss
python -m http.server 8000
```
Buka `http://localhost:8000` (HP: `http://<IP-laptop>:8000`). **Jangan buka lewat `file://`** (import map & modul ES diblokir).

## Struktur
```
index.html
js/app.js  js/rig.js  js/placeholder.js
vendor/three/three.module.js
vendor/three/addons/{controls,loaders,exporters,utils,libs}/...
vendor/draco/{draco_decoder.js,draco_decoder.wasm,draco_wasm_wrapper.js}
vendor/retarget/index.mjs   (dipakai mulai Phase 3)
```
Semua library lokal, tanpa CDN, tanpa bundler.

## Fase 1 mencakup
Viewport + kamera cepat + turntable, impor GLB (Draco+Meshopt), normalisasi (tinggi 1,65, pusat XZ=0, kaki y=0),
deteksi tulang hibrida (nama → posisi 3D), Klik 3D, Tes Sendi, Pose A/T. Fase 2–4 menyusul.
