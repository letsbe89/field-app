// IndexedDB `eims-field-file`: kv(base, inspector), queue(keyPath id = 설비 단위 저장 입력)
// 포탈 안의 기존 field.html(`eims-field`)과 같은 출처에 올라가도 섞이지 않게 이름을 달리한다.
let dbp;
function open() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const r = indexedDB.open('eims-field-file', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
        if (!d.objectStoreNames.contains('queue')) d.createObjectStore('queue', { keyPath: 'id' });
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  return dbp;
}

async function run(store, mode, fn) {
  const d = await open();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('저장 공간이 부족하거나 저장이 취소되었습니다'));
  });
}

export const getKV = (k) => run('kv', 'readonly', (s) => s.get(k));
export const setKV = (k, v) => run('kv', 'readwrite', (s) => s.put(v, k));
export const allQueue = () => run('queue', 'readonly', (s) => s.getAll());
export const putQueue = (item) => run('queue', 'readwrite', (s) => s.put(item));
export const getQueue = (id) => run('queue', 'readonly', (s) => s.get(id));
export const delQueue = (id) => run('queue', 'readwrite', (s) => s.delete(id));
