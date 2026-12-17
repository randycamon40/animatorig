# Batasan yang diketahui (Phase 1)
- Impor `.gltf` hanya yang self-contained; gunakan `.glb`.
- Impor animasi (.glb/.fbx/.bvh), preset prosedural, props, ekspor, AI: belum ada (Fase 2–4), tombolnya belum ditampilkan.
- Slider "Turunkan Lengan" mengasumsikan model rest pose T-pose.
- Deteksi posisi 3D adalah heuristik; rig tak biasa (banyak tulang bantu, rig hewan) perlu dilengkapi via Klik 3D.
- Model tanpa skeleton bisa dilihat tetapi tidak bisa dianimasikan. Tidak ada auto-rig.
- Perilaku iOS Safari dengan model besar belum diuji di perangkat nyata.
