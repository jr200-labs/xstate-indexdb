import { createActor, waitFor } from 'xstate'
import {
  IndexedDbConnectionError,
  type IndexedDbOptions,
  type IndexedDbState,
} from './lib/types.js'
import { connection } from './machines/connection.js'

export { IndexedDbConnectionError } from './lib/types.js'
export type { IndexedDbOptions, IndexedDbState } from './lib/types.js'

export function createIndexedDb(options: IndexedDbOptions) {
  const actor = createActor(connection, { input: options })
  actor.start()

  function state(snapshot = actor.getSnapshot()): IndexedDbState {
    const value = snapshot.value
    return typeof value === 'string' ? value : value.connected
  }

  async function getDatabase(): Promise<IDBDatabase> {
    // Waiters share one native open request. After a failed attempt, the next
    // call may try again. A version change requires newer caller code.
    actor.send({ type: 'open' })
    const snapshot = await waitFor(actor, (current) => {
      const value = state(current)
      return value !== 'opening' && value !== 'idle'
    })
    const value = state(snapshot)
    if (value === 'ready') return snapshot.context.database!
    if (value === 'blocked' || value === 'reloadRequired' || value === 'disposed') {
      throw new IndexedDbConnectionError(value)
    }
    throw snapshot.context.error
  }

  async function transaction<T = void>(
    stores: string | string[],
    mode: 'readonly' | 'readwrite',
    work: (transaction: IDBTransaction, setResult: (value: T) => void) => void,
  ): Promise<T> {
    const database = await getDatabase()
    let tx: IDBTransaction
    try {
      tx = database.transaction(stores, mode)
    } catch (error) {
      // A close can race transaction creation. Only this step may be retried.
      if (!(error instanceof DOMException) || error.name !== 'InvalidStateError') throw error
      if (actor.getSnapshot().context.database === database) actor.send({ type: 'closed' })
      tx = (await getDatabase()).transaction(stores, mode)
    }
    return new Promise((resolve, reject) => {
      let result: T
      tx.oncomplete = () => resolve(result)
      tx.onabort = () =>
        reject(tx.error ?? new DOMException('IndexedDB transaction aborted', 'AbortError'))
      try {
        work(tx, (value) => {
          result = value
        })
      } catch (error) {
        reject(error)
        tx.abort()
        return
      }
    })
  }

  return {
    transaction,
    getState: () => state(),
    subscribe(listener: (value: IndexedDbState) => void) {
      return actor.subscribe((snapshot) => listener(state(snapshot)))
    },
    dispose: () => actor.send({ type: 'dispose' }),
  }
}
