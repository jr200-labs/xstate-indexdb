import { fromCallback } from 'xstate'
import type { ConnectionEvent, IndexedDbOptions } from '../lib/types.js'

export const openConnection = fromCallback<ConnectionEvent, IndexedDbOptions>(
  ({ input, sendBack }) => {
    let stopped = false
    let database: IDBDatabase | undefined
    let upgradeFailure: { error: unknown } | undefined
    let request: IDBOpenDBRequest
    const close = () => {
      stopped = true
      database?.close()
    }
    try {
      request = (input.factory ?? globalThis.indexedDB).open(input.name, input.version)
    } catch (error) {
      sendBack({ type: 'failed', error })
      return close
    }
    request.onblocked = () => sendBack({ type: 'blocked' })
    request.onupgradeneeded = (event) => {
      const transaction = request.transaction!
      if (stopped) {
        transaction.abort()
        return
      }
      try {
        input.upgrade?.(request.result, transaction, event.oldVersion)
      } catch (error) {
        upgradeFailure = { error }
        transaction.abort()
      }
    }
    request.onerror = () => {
      const error = upgradeFailure ? upgradeFailure.error : request.error
      sendBack({
        type:
          !upgradeFailure && request.error?.name === 'VersionError' ? 'versionChanged' : 'failed',
        error,
      })
    }
    request.onsuccess = () => {
      database = request.result
      if (stopped) {
        database.close()
        return
      }
      database.onclose = () => sendBack({ type: 'closed' })
      database.onversionchange = () => sendBack({ type: 'versionChanged' })
      sendBack({ type: 'opened', database })
    }
    return close
  },
)
