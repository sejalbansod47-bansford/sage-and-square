import type { Project } from './art'

export type Draft = { repository: string; project: Project }

let connection: Promise<IDBDatabase> | undefined
function open() {
  return connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('sage-square-draft', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('draft')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => { connection = undefined; reject(request.error) }
  })
}

async function transaction<T>(action: (store: IDBObjectStore) => IDBRequest<T>, mode: IDBTransactionMode = 'readonly') {
  const db = await open()
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction('draft', mode)
    const request = action(transaction.objectStore('draft'))
    transaction.oncomplete = () => resolve(request.result)
    transaction.onabort = () => reject(transaction.error)
  })
}

const key = 'current'
export const readDraft = () => transaction<Draft | undefined>(store => store.get(key))
export const writeDraft = (draft: Draft) => transaction(store => store.put(draft, key), 'readwrite')
export const clearDraft = () => transaction(store => store.delete(key), 'readwrite')

export function readLocal<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem('sage-square-' + key) ?? 'null') as T ?? fallback }
  catch { return fallback }
}

export function writeLocal<T>(key: string, value: T) {
  localStorage.setItem('sage-square-' + key, JSON.stringify(value))
}
