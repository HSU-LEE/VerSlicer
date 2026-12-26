// What the page remembers on this device. Nothing here is ever sent anywhere.
const DB = 'verslicer', STORE = 'kv';
let opened = null;

function open() {
  opened ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { opened = null; reject(req.error); };
  });
  return opened;
}

async function run(mode, action, again = true) {
  const db = await open();
  let tx;
  // Browsers close a database by themselves: site data deleted, Safari in the background.
  try { tx = db.transaction(STORE, mode); } catch (e) { opened = null; if (again) return run(mode, action, false); throw e; }
  return new Promise((resolve, reject) => {
    const req = action(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

// Private windows may refuse storage: the app then simply forgets.
export const store = {
  get: (key) => run('readonly', (s) => s.get(key)).catch(() => undefined),
  set: (key, value) => run('readwrite', (s) => s.put(value, key)).catch(() => false),
  /** make: the value kept until now → the new one. In one go, so that two tabs do not overwrite each other. */
  update: (key, make) => run('readwrite', (s) => { const old = s.get(key); old.onsuccess = () => s.put(make(old.result), key); }).catch(() => false),
  keys: () => run('readonly', (s) => s.getAllKeys()).then((list) => list ?? []).catch(() => []),
  remove: (key) => run('readwrite', (s) => s.delete(key)).catch(() => false),
};

export const prefs = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(`vs.${key}`)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(`vs.${key}`, JSON.stringify(value)); } catch { /* storage refused */ } },
};
