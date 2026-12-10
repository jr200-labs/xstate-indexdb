import assert from 'node:assert/strict'
import { test } from 'node:test'
import { forceCloseDatabase, IDBFactory } from 'fake-indexeddb'
import { createIndexedDb, IndexedDbConnectionError } from '../dist/index.js'

function fixture() {
  const factory = new IDBFactory()
  const open = factory.open.bind(factory)
  let database!: IDBDatabase
  let opens = 0
  factory.open = (...args) => {
    opens++
    const request = open(...args)
    request.addEventListener('success', () => {
      database = request.result
    })
    return request
  }
  const store = createIndexedDb({
    name: 'notes',
    version: 1,
    factory,
    upgrade: (db) => {
      db.createObjectStore('notes')
    },
  })
  const read = () =>
    store.transaction<string>('notes', 'readonly', (tx, result) => {
      const request = tx.objectStore('notes').get('draft')
      request.onsuccess = () => result(request.result)
    })
  const write = (value: string) =>
    store.transaction('notes', 'readwrite', (tx) => {
      tx.objectStore('notes').put(value, 'draft')
    })
  return { factory, store, read, write, database: () => database, opens: () => opens }
}

test('concurrent reads share a reopen after browser termination and keep saved records', async (t) => {
  const { store, write, read, database, opens } = fixture()
  t.after(store.dispose)
  await write('saved draft')
  forceCloseDatabase(database())
  assert.deepEqual(await Promise.all([read(), read(), read()]), Array(3).fill('saved draft'))
  assert.equal(opens(), 2)
})

test('a stale handle with no close event is replaced before invoking a transaction callback', async (t) => {
  const { store, database, opens, write, read } = fixture()
  t.after(store.dispose)
  await write('first draft')
  database().close()
  let writes = 0
  await Promise.all([
    store.transaction('notes', 'readwrite', (tx) => {
      writes++
      tx.objectStore('notes').put('updated draft', 'draft')
    }),
    read(),
  ])
  assert.equal(writes, 1)
  assert.equal(opens(), 2)
  assert.equal(await read(), 'updated draft')
})

test('a write that has started is never replayed after termination', async (t) => {
  const { store, database, opens, write, read } = fixture()
  t.after(store.dispose)
  await write('saved draft')
  let writes = 0
  await assert.rejects(
    store.transaction('notes', 'readwrite', (tx) => {
      writes++
      tx.objectStore('notes').put('interrupted draft', 'draft')
      // The fixture's force-close helper waits for transactions to finish.
      // Abort explicitly to exercise the browser's interrupted-write outcome.
      tx.abort()
      forceCloseDatabase(database())
    }),
    { name: 'AbortError' },
  )
  assert.equal(writes, 1)
  assert.equal(opens(), 1)
  assert.equal(await read(), 'saved draft')
})

test('a blocked upgrade shares one open request until the other connection closes', async (t) => {
  const { factory, store, database, write, opens } = fixture()
  t.after(store.dispose)
  await write('saved draft')
  // This connection represents an older tab that ignores versionchange.
  database().onversionchange = null
  const upgraded = createIndexedDb({ name: 'notes', version: 2, factory })
  t.after(upgraded.dispose)
  const read = () =>
    upgraded.transaction<string>('notes', 'readonly', (tx, result) => {
      const request = tx.objectStore('notes').get('draft')
      request.onsuccess = () => result(request.result)
    })
  const blocker = database()
  await assert.rejects(read(), { name: 'IndexedDbConnectionError', state: 'blocked' })
  await assert.rejects(read(), { name: 'IndexedDbConnectionError', state: 'blocked' })
  assert.equal(opens(), 2)
  const ready = new Promise<void>((resolve) => {
    const subscription = upgraded.subscribe((state) => {
      if (state !== 'ready') return
      subscription.unsubscribe()
      resolve()
    })
  })
  blocker.close()
  await ready
  assert.equal(await read(), 'saved draft')
})

test('a schema change closes the old handle and requires reloading the caller', async (t) => {
  const { factory, store, write, read, opens } = fixture()
  t.after(store.dispose)
  await write('saved draft')
  const upgraded = createIndexedDb({ name: 'notes', version: 2, factory })
  t.after(upgraded.dispose)
  await upgraded.transaction('notes', 'readonly', () => {})
  assert.equal(store.getState(), 'reloadRequired')
  await assert.rejects(
    read(),
    (error: IndexedDbConnectionError) => error.state === 'reloadRequired',
  )
  assert.equal(opens(), 2)
})

test('disposing rejects further transactions without opening the database', async () => {
  const { store, read, opens } = fixture()
  store.dispose()
  await assert.rejects(read(), { name: 'IndexedDbConnectionError', state: 'disposed' })
  assert.equal(opens(), 0)
})
