export interface IndexedDbOptions {
  name: string
  version: number
  upgrade?: (database: IDBDatabase, transaction: IDBTransaction, previousVersion: number) => void
  factory?: IDBFactory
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
