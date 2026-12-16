export interface IndexedDbOptions {
  name: string
  version: number
  upgrade?: (database: IDBDatabase, transaction: IDBTransaction, previousVersion: number) => void
  factory?: IDBFactory
}

export interface IndexedDbTransactionOptions {
  /** Retry once after a recognized browser interruption rolls back the transaction. */
  retryOnInterruption?: boolean
  /** Prevent a new attempt after cancellation. An attempt already running can finish. */
  signal?: AbortSignal
  /** Receives the first abort just before a retry. Runs outside the transaction. */
  onRetry?: (error: DOMException) => void
}

export type ConnectionEvent =
  | { type: 'open' | 'closed' | 'blocked' | 'versionChanged' | 'dispose' }
  | { type: 'opened'; database: IDBDatabase }
  | { type: 'failed'; error: unknown }

export type IndexedDbState =
  'idle' | 'opening' | 'ready' | 'blocked' | 'failed' | 'reloadRequired' | 'disposed'

export class IndexedDbConnectionError extends Error {
  readonly state: 'blocked' | 'reloadRequired' | 'disposed'
  constructor(state: IndexedDbConnectionError['state']) {
    super(
      {
        blocked: 'Close other tabs using this database and retry.',
        reloadRequired: 'The local database changed. Reload to use it again.',
        disposed: 'The local database connection was disposed.',
      }[state],
    )
    this.name = 'IndexedDbConnectionError'
    this.state = state
  }
}
