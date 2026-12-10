# xstate-indexdb

A browser IndexedDB connection manager. It shares an open request across
concurrent callers and reopens a browser-terminated connection on demand.
XState tracks the connection lifecycle. IndexedDB schedules the transactions.

```ts
import {createIndexedDb} from "@jr200-labs/xstate-indexdb";

const notes = createIndexedDb({
  name: "notes",
  version: 1,
  upgrade(database) {
    database.createObjectStore("notes");
  },
});

const title = await notes.transaction<string>("notes", "readonly", (tx, result) => {
  const request = tx.objectStore("notes").get("title");
  request.onsuccess = () => result(request.result);
});
```

Set up requests synchronously inside the transaction callback. Use IndexedDB
request handlers to schedule dependent requests. The returned promise settles on
transaction completion or abort. If IndexedDB rejects transaction creation on
a closed handle, the manager tries once on a fresh handle before calling your
callback. A transaction that has started is never replayed.

`getState()` and `subscribe(listener)` expose connection state. A blocked
upgrade leaves one native open request pending, and operations report a typed
error until it finishes. If another tab requests a schema change, this manager
closes its handle and reports `reloadRequired`. Dispose the manager when its
owning view or application ends. Disposing closes connections without deleting
records.

Run `pnpm install --frozen-lockfile`, `pnpm test`, and `pnpm build`. After a
successful build, `npm pack` produces the archive for internal consumers.
