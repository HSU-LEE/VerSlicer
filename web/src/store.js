// What the page remembers on this device. Nothing here is ever sent anywhere.
const DB = 'verslicer', STORE = 'kv';
let opened = null;

function open() {
  opened ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return opened;
}

async function run(mode, action) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = action(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

// Private windows may refuse storage: the app then simply forgets.
export const store = {
  get: (key) => run('readonly', (s) => s.get(key)).catch(() => undefined),
  set: (key, value) => run('readwrite', (s) => s.put(value, key)).catch(() => false),
  remove: (key) => run('readwrite', (s) => s.delete(key)).catch(() => false),
};

export const prefs = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(`vs.${key}`)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(`vs.${key}`, JSON.stringify(value)); } catch { /* storage refused */ } },
};
