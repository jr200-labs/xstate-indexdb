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

const lostTransaction = () =>
  new DOMException(
    'Attempt to delete range from database without an in-progress transaction',
    'UnknownError',
  )

function abortAfterWrite(tx: IDBTransaction, value: string, error: DOMException) {
  const request = tx.objectStore('notes').put(value, 'draft')
  request.onsuccess = () => {
    Object.defineProperty(tx, 'error', { value: error })
    tx.abort()
  }
}

test('opted-in writes retry a confirmed browser abort in a fresh transaction', async (t) => {
  const { store, write, read } = fixture()
  t.after(store.dispose)
  await write('saved draft')
  const txs: IDBTransaction[] = []
  const error = lostTransaction()
  const retry: DOMException[] = []
  const result = await store.transaction<string>(
    'notes',
    'readwrite',
    (tx, resolve) => {
      txs.push(tx)
      if (txs.length === 1) {
        abortAfterWrite(tx, 'rolled back', error)
        resolve('discarded')
      } else {
        const notes = tx.objectStore('notes')
        const current = notes.get('draft')
        current.onsuccess = () => {
          assert.equal(current.result, 'saved draft')
          notes.put('recovered draft', 'draft')
          resolve('committed')
        }
      }
    },
    { retryOnInterruption: true, onRetry: (error) => retry.push(error) },
  )
  assert.equal(txs.length, 2)
  assert.notEqual(txs[0], txs[1])
  assert.deepEqual(retry, [error])
  assert.equal(result, 'committed')
  assert.equal(await read(), 'recovered draft')
})

for (const scenario of ['default', 'repeated', 'cancelled', 'quota', 'callback'] as const) {
  test(`write recovery respects ${scenario} failure semantics`, async (t) => {
    const { store, write, read } = fixture()
    t.after(store.dispose)
    await write('saved draft')
    const controller = new AbortController()
    const error =
      scenario === 'quota'
        ? new DOMException('Storage quota exceeded', 'QuotaExceededError')
        : lostTransaction()
    let attempts = 0
    let retries = 0
    await assert.rejects(
      store.transaction(
        'notes',
        'readwrite',
        (tx) => {
          attempts++
          if (scenario === 'callback') throw error
          abortAfterWrite(tx, 'rolled back', error)
        },
        scenario === 'default'
          ? undefined
          : {
              retryOnInterruption: true,
              signal: controller.signal,
              onRetry() {
                retries++
                if (scenario === 'cancelled') controller.abort()
              },
            },
      ),
      scenario === 'cancelled' ? { name: 'AbortError' } : error,
    )
    assert.equal(attempts, scenario === 'repeated' ? 2 : 1)
    assert.equal(retries, scenario === 'repeated' || scenario === 'cancelled' ? 1 : 0)
    assert.equal(await read(), 'saved draft')
  })
}

test('cancelling an open wait does not cancel a concurrent caller', async (t) => {
  const { store, factory, opens } = fixture()
  t.after(store.dispose)
  const open = factory.open.bind(factory)
  let release!: () => void
  factory.open = (name, version) => {
    const delayed = {} as IDBOpenDBRequest
    release = () => {
      const request = open(name, version)
      for (const key of ['onblocked', 'onupgradeneeded', 'onerror', 'onsuccess'] as const) {
        request.addEventListener(key.slice(2), (event) => {
          Object.defineProperties(delayed, {
            result: { configurable: true, get: () => request.result },
            error: { configurable: true, get: () => request.error },
            transaction: { configurable: true, get: () => request.transaction },
          })
          delayed[key]?.call(delayed, event as IDBVersionChangeEvent)
        })
      }
    }
    return delayed
  }
  const controller = new AbortController()
  const cancelled = store.transaction(
    'notes',
    'readonly',
    () => assert.fail('cancelled callback'),
    {
      signal: controller.signal,
    },
  )
  const successful = store.transaction<string>('notes', 'readonly', (_, result) => result('opened'))
  controller.abort()
  // Keeping the open held proves the wait settles before the browser finishes opening.
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    await assert.rejects(
      Promise.race([
        cancelled,
        new Promise((_, reject) => {
          timeout = setTimeout(() => reject(new Error('Cancelled caller is still waiting')), 100)
        }),
      ]),
      { name: 'AbortError' },
    )
  } finally {
    clearTimeout(timeout)
    release()
    await Promise.allSettled([cancelled, successful])
  }
  assert.equal(await successful, 'opened')
  assert.equal(opens(), 1)
})
