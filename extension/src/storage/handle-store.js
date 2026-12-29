let connection

function open() {
  return connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('guanghe-batch-helper', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('queue')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
}

// Resolve writes only after commit, before the shell reloads.
async function access(value) {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('queue', value ? 'readwrite' : 'readonly')
    const store = tx.objectStore('queue')
    const request = value ? store.put(value, 'current') : store.get('current')
    tx.oncomplete = () => resolve(request.result)
    tx.onabort = () => reject(tx.error || new Error('进度保存失败'))
  })
}

export const loadQueue = () => access()
export const saveQueue = ({ handle, completed, config, rootName }) =>
  access({ handle, completed, config, rootName })

export async function canRead(handle, userGesture = false) {
  if (!handle) return false
  const options = { mode: 'read' }
  if (await handle.queryPermission(options) === 'granted') return true
  return userGesture && await handle.requestPermission(options) === 'granted'
}
