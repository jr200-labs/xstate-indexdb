import { createActor, waitFor } from 'xstate'
import {
  IndexedDbConnectionError,
  type IndexedDbOptions,
  type IndexedDbState,
  type IndexedDbTransactionOptions,
} from './lib/types.js'
import { indexedDbInterruptionReason } from './lib/interruption.js'
import { connection } from './machines/connection.js'

export { IndexedDbConnectionError } from './lib/types.js'
export { indexedDbInterruptionReason } from './lib/interruption.js'
export type { IndexedDbOptions, IndexedDbState, IndexedDbTransactionOptions } from './lib/types.js'

export function createIndexedDb(options: IndexedDbOptions) {
  const actor = createActor(connection, { input: options })
  actor.start()

  function state(snapshot = actor.getSnapshot()): IndexedDbState {
    const value = snapshot.value
    return typeof value === 'string' ? value : value.connected
  }

  async function getDatabase(signal?: AbortSignal): Promise<IDBDatabase> {
    // Waiters share one native open request. After a failed attempt, the next
    // call may try again. A version change requires newer caller code.
    actor.send({ type: 'open' })
    const snapshot = await waitFor(
      actor,
      (current) => {
        const value = state(current)
        return value !== 'opening' && value !== 'idle'
      },
      { signal },
    )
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
    { retryOnInterruption = false, signal, onRetry }: IndexedDbTransactionOptions = {},
  ): Promise<T> {
    type Outcome = { value: T } | { error: DOMException }
    const start = (database: IDBDatabase): Promise<Outcome> => {
      const tx = database.transaction(stores, mode)
      return new Promise((resolve, reject) => {
        let value: T
        tx.oncomplete = () => resolve({ value })
        tx.onabort = () =>
          resolve({
            error: tx.error ?? new DOMException('IndexedDB transaction aborted', 'AbortError'),
          })
        try {
          work(tx, (result) => {
            value = result
          })
        } catch (error) {
          // An exception from the caller is distinct from a browser abort.
          reject(error)
          tx.abort()
        }
      })
    }

    const run = async (): Promise<Outcome> => {
      signal?.throwIfAborted()
      const database = await getDatabase(signal)
      signal?.throwIfAborted()
      try {
        // Start the transaction and schedule the caller's requests in the same turn.
        return start(database)
      } catch (error) {
        // A close can race transaction creation before any caller work runs.
        if (!(error instanceof DOMException) || error.name !== 'InvalidStateError') throw error
        if (actor.getSnapshot().context.database === database) actor.send({ type: 'closed' })
        const reopened = await getDatabase(signal)
        signal?.throwIfAborted()
        return start(reopened)
      }
    }

    const first = await run()
    if ('value' in first) return first.value
    if (!retryOnInterruption || !indexedDbInterruptionReason(first.error)) throw first.error

    signal?.throwIfAborted()
    onRetry?.(first.error)
    const second = await run()
    if ('error' in second) throw second.error
    return second.value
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
