import { useState, useSyncExternalStore } from 'react'
import { closeDemoConnection, countOpens, notes, readNote, saveNote } from './database'

const subscribe = (notify: () => void) => {
  const subscription = notes.subscribe(notify)
  return () => subscription.unsubscribe()
}

export function App() {
  const state = useSyncExternalStore(subscribe, notes.getState)
  const [draft, setDraft] = useState('This note survives a closed connection.')
  const [busy, setBusy] = useState(false)
  const [closed, setClosed] = useState(false)
  const [activity, setActivity] = useState<string[]>([])

  function report(message: string) {
    setActivity((rows) => [...rows.slice(-7), message])
  }

  async function run(operation: () => Promise<string>) {
    setBusy(true)
    try {
      report(await operation())
      setClosed(false)
    } catch (error) {
      report(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main>
      <header>
        <h1>IndexedDB connection demo</h1>
        <p>Save a note, close its database connection, then read it three times in parallel.</p>
      </header>
      <div className="state">
        <span>
          Actor state <strong>{state}</strong>
        </span>
        <span>
          Connections opened <strong>{countOpens()}</strong>
        </span>
      </div>
      <label htmlFor="note">Example note</label>
      <textarea
        id="note"
        rows={3}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
      <div className="actions">
        <button
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await saveNote(draft)
              return 'Saved locally.'
            })
          }
        >
          Save note
        </button>
        <button
          disabled={busy || closed || state !== 'ready'}
          onClick={() => {
            closeDemoConnection()
            setClosed(true)
            report('Closed the browser handle. Try reading the note now.')
          }}
        >
          Close connection
        </button>
        <button
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const before = countOpens()
              const reads = await Promise.all([readNote(), readNote(), readNote()])
              if (!reads.every((value) => value === reads[0]))
                throw new Error('Reads returned different notes.')
              const opened = countOpens() - before
              return `Three reads, ${opened} new connection${opened === 1 ? '' : 's'}. Result: ${reads[0] ?? 'No saved note'}`
            })
          }
        >
          Read three times
        </button>
      </div>
      <ol aria-label="Activity" aria-live="polite">
        {activity.map((message, index) => (
          <li key={index}>{message}</li>
        ))}
      </ol>
    </main>
  )
}
