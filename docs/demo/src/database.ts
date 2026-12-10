import { createIndexedDb } from '@jr200-labs/xstate-indexdb'

let current: IDBDatabase | undefined
let openCount = 0

const factory: IDBFactory = {
  open(name, version) {
    const request = indexedDB.open(name, version)
    request.addEventListener('success', () => {
      current = request.result
      openCount++
    })
    return request
  },
  deleteDatabase: (...args) => indexedDB.deleteDatabase(...args),
  cmp: (...args) => indexedDB.cmp(...args),
  databases: () => indexedDB.databases(),
}

export const notes = createIndexedDb({
  name: 'xstate-indexdb-demo',
  version: 1,
  factory,
  upgrade(database) {
    database.createObjectStore('notes')
  },
})

export function saveNote(note: string) {
  return notes.transaction('notes', 'readwrite', (tx) => {
    tx.objectStore('notes').put(note, 'example')
  })
}

export function readNote() {
  return notes.transaction<string | undefined>('notes', 'readonly', (tx, result) => {
    const request = tx.objectStore('notes').get('example')
    request.onsuccess = () => result(request.result)
  })
}

export function closeDemoConnection() {
  current?.close()
}

export function countOpens() {
  return openCount
}
