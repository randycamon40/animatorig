// library-store.js — simpan clip hasil convert Phase 3 di IndexedDB browser.
// Library ini lokal di browser/perangkat ini. Buat backup atau pindah perangkat,
// pakai exportJSON() lalu importJSON() di perangkat tujuan.

const DB_NAME = 'bakso-boss-anim-library';
const DB_VERSION = 2;
const STORE = 'clips';
const PROFILE_STORE = 'mappingProfiles';

function openDB() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) { reject(new Error('IndexedDB tidak tersedia di browser ini.')); return; }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(PROFILE_STORE)) db.createObjectStore(PROFILE_STORE, { keyPath: 'signature' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Gagal membuka IndexedDB.'));
    req.onblocked = () => reject(new Error('IndexedDB terblokir tab lain. Tutup tab aplikasi ini yang lain, lalu coba lagi.'));
  });
}

function tx(db, mode, run, storeName) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(storeName || STORE, mode);
    const store = t.objectStore(storeName || STORE);
    let result;
    try { result = run(store); } catch (e) { reject(e); return; }
    t.oncomplete = () => resolve(result && result._value !== undefined ? result._value : result);
    t.onerror = () => reject(t.error || new Error('Transaksi IndexedDB gagal.'));
    t.onabort = () => reject(t.error || new Error('Transaksi IndexedDB dibatalkan.'));
  });
}

function reqValue(req) {
  const box = { _value: undefined };
  req.onsuccess = () => { box._value = req.result; };
  return box;
}

export function isValidClip(c) {
  if (!c || typeof c !== 'object' || typeof c.id !== 'string' || !c.id.length ||
    c.type !== 'clip' || !Array.isArray(c.frames) || !c.frames.length ||
    typeof c.durasi !== 'number' || !isFinite(c.durasi) || c.durasi <= 0) return false;
  return c.frames.every(f => f && typeof f === 'object' &&
    typeof f.t === 'number' && isFinite(f.t) && f.t >= 0 &&
    f.q && typeof f.q === 'object' && !Array.isArray(f.q) &&
    Object.values(f.q).every(v => Array.isArray(v) && v.length === 4 &&
      v.every(n => typeof n === 'number' && isFinite(n))) &&
    (f.hips === undefined || (Array.isArray(f.hips) && f.hips.length === 3 &&
      f.hips.every(n => typeof n === 'number' && isFinite(n)))));
}
// validasi lama dihapus
// validasi lama dihapus
// validasi lama dihapus

export class LibraryStore {
  async list() {
    const db = await openDB();
    try {
      const all = await tx(db, 'readonly', store => reqValue(store.getAll()));
      return (all || []).filter(isValidClip).sort((a, b) => String(a.label || a.id).localeCompare(String(b.label || b.id)));
    } finally { db.close(); }
  }

  async get(id) {
    const db = await openDB();
    try { return await tx(db, 'readonly', store => reqValue(store.get(id))); }
    finally { db.close(); }
  }

  async put(clip) {
    if (!isValidClip(clip)) throw new Error('Clip tidak valid, tidak disimpan.');
    const db = await openDB();
    try { await tx(db, 'readwrite', store => { store.put(clip); }); return clip; }
    finally { db.close(); }
  }

  async remove(id) {
    const db = await openDB();
    try { await tx(db, 'readwrite', store => { store.delete(id); }); }
    finally { db.close(); }
  }

  /* ---------- Profil mapping manual per rig sumber ---------- */
  async getMappingProfile(signature) {
    if (!signature) return null;
    const db = await openDB();
    try {
      const p = await tx(db, 'readonly', store => reqValue(store.get(signature)), PROFILE_STORE);
      return p && p.mapping && typeof p.mapping === 'object' ? p : null;
    } finally { db.close(); }
  }

  async putMappingProfile(profile) {
    if (!profile || !profile.signature || !profile.mapping) return null;
    const clean = {
      signature: String(profile.signature),
      mapping: { ...profile.mapping },
      updatedAt: Date.now()
    };
    const db = await openDB();
    try { await tx(db, 'readwrite', store => { store.put(clean); }, PROFILE_STORE); return clean; }
    finally { db.close(); }
  }

  async removeMappingProfile(signature) {
    if (!signature) return;
    const db = await openDB();
    try { await tx(db, 'readwrite', store => { store.delete(signature); }, PROFILE_STORE); }
    finally { db.close(); }
  }

  async listMappingProfiles() {
    const db = await openDB();
    try {
      const all = await tx(db, 'readonly', store => reqValue(store.getAll()), PROFILE_STORE);
      return (all || []).filter(p => p && p.signature && p.mapping && typeof p.mapping === 'object');
    } finally { db.close(); }
  }

  async exportJSON() {
    const clips = await this.list();
    let mappingProfiles = [];
    try { mappingProfiles = await this.listMappingProfiles(); } catch (e) { mappingProfiles = []; }
    return JSON.stringify({ app: 'animator-bakso-boss', kind: 'clip-library', version: 2, clips, mappingProfiles }, null, 2);
  }

  async importJSON(text) {
    let data;
    try { data = JSON.parse(text); } catch (e) { throw new Error('File JSON tidak bisa dibaca.'); }
    const clips = Array.isArray(data) ? data : (data && data.clips);
    if (!Array.isArray(clips)) throw new Error('JSON ini bukan library animasi Bakso Boss.');
    const valid = clips.filter(isValidClip);
    const profiles = data && Array.isArray(data.mappingProfiles) ? data.mappingProfiles : [];
    if (!valid.length && !profiles.length) throw new Error('Tidak ada clip valid di JSON itu.');
    for (const c of valid) await this.put(c);
    for (const p of profiles) {
      if (p && p.signature && p.mapping && typeof p.mapping === 'object') {
        try { await this.putMappingProfile(p); } catch (e) { /* profil gagal tidak menggagalkan clip */ }
      }
    }
    return valid;
  }
}
