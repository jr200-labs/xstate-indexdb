import {assign, createActor, fromCallback, setup, waitFor} from "xstate";

export interface IndexedDbOptions {
  name: string;
  version: number;
  upgrade?: (database: IDBDatabase, transaction: IDBTransaction, previousVersion: number) => void;
  factory?: IDBFactory;
}

type ConnectionEvent =
  | {type: "open" | "closed" | "blocked" | "versionChanged" | "dispose"}
  | {type: "opened"; database: IDBDatabase}
  | {type: "failed"; error: unknown};

const openConnection = fromCallback<ConnectionEvent, IndexedDbOptions>(({input, sendBack}) => {
  let stopped = false;
  let database: IDBDatabase | undefined;
  let upgradeFailure: {error: unknown} | undefined;
  let request: IDBOpenDBRequest;
  const close = () => {
    stopped = true;
    database?.close();
  };
  try {
    request = (input.factory ?? globalThis.indexedDB).open(input.name, input.version);
  } catch (error) {
    sendBack({type: "failed", error});
    return close;
  }
  request.onblocked = () => sendBack({type: "blocked"});
  request.onupgradeneeded = event => {
    const transaction = request.transaction!;
    if (stopped) {
      transaction.abort();
      return;
    }
    try {
      input.upgrade?.(request.result, transaction, event.oldVersion);
    } catch (error) {
      upgradeFailure = {error};
      transaction.abort();
    }
  };
  request.onerror = () => {
    const error = upgradeFailure ? upgradeFailure.error : request.error;
    sendBack({type: !upgradeFailure && request.error?.name === "VersionError" ? "versionChanged" : "failed", error});
  };
  request.onsuccess = () => {
    database = request.result;
    if (stopped) {
      database.close();
      return;
    }
    database.onclose = () => sendBack({type: "closed"});
    database.onversionchange = () => sendBack({type: "versionChanged"});
    sendBack({type: "opened", database});
  };
  return close;
});

const connection = setup({
  types: {
    context: {} as {options: IndexedDbOptions; database: IDBDatabase | null; error: unknown},
    input: {} as IndexedDbOptions,
    events: {} as ConnectionEvent,
  },
  actors: {openConnection},
}).createMachine({
  context: ({input}) => ({options: input, database: null, error: undefined}),
  initial: "idle",
  on: {dispose: ".disposed"},
  states: {
    idle: {on: {open: "connected"}},
    connected: {
      invoke: {src: "openConnection", input: ({context}) => context.options},
      initial: "opening",
      exit: assign({database: null}),
      on: {
        closed: "idle",
        versionChanged: "reloadRequired",
        failed: {target: "failed", actions: assign({error: ({event}) => event.error})},
      },
      states: {
        opening: {
          on: {
            blocked: "blocked",
            opened: {target: "ready", actions: assign({database: ({event}) => event.database})},
          },
        },
        blocked: {
          on: {opened: {target: "ready", actions: assign({database: ({event}) => event.database})}},
        },
        ready: {},
      },
    },
    failed: {on: {open: "connected"}},
    reloadRequired: {},
    disposed: {type: "final"},
  },
});

export type IndexedDbState = "idle" | "opening" | "ready" | "blocked" | "failed" | "reloadRequired" | "disposed";

export class IndexedDbConnectionError extends Error {
  readonly state: "blocked" | "reloadRequired" | "disposed";
  constructor(state: IndexedDbConnectionError["state"]) {
    super({
      blocked: "Close other tabs using this database and retry.",
      reloadRequired: "The local database changed. Reload to use it again.",
      disposed: "The local database connection was disposed.",
    }[state]);
    this.name = "IndexedDbConnectionError";
    this.state = state;
  }
}

export function createIndexedDb(options: IndexedDbOptions) {
  const actor = createActor(connection, {input: options});
  actor.start();

  function state(snapshot = actor.getSnapshot()): IndexedDbState {
    const value = snapshot.value;
    return typeof value === "string" ? value : value.connected;
  }

  async function getDatabase(): Promise<IDBDatabase> {
    // Waiters share one native open request. After a failed attempt, the next
    // call may try again. A version change requires newer caller code.
    actor.send({type: "open"});
    const snapshot = await waitFor(actor, current => {
      const value = state(current);
      return value !== "opening" && value !== "idle";
    });
    const value = state(snapshot);
    if (value === "ready") return snapshot.context.database!;
    if (value === "blocked" || value === "reloadRequired" || value === "disposed") {
      throw new IndexedDbConnectionError(value);
    }
    throw snapshot.context.error;
  }

  async function transaction<T = void>(
    stores: string | string[],
    mode: "readonly" | "readwrite",
    work: (transaction: IDBTransaction, setResult: (value: T) => void) => void,
  ): Promise<T> {
    const database = await getDatabase();
    let tx: IDBTransaction;
    try {
      tx = database.transaction(stores, mode);
    } catch (error) {
      // A close can race transaction creation. Only this step may be retried.
      if (!(error instanceof DOMException) || error.name !== "InvalidStateError") throw error;
      if (actor.getSnapshot().context.database === database) actor.send({type: "closed"});
      tx = (await getDatabase()).transaction(stores, mode);
    }
    return new Promise((resolve, reject) => {
      let result: T;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error ?? new DOMException("IndexedDB transaction aborted", "AbortError"));
      try {
        work(tx, value => { result = value; });
      } catch (error) {
        reject(error);
        tx.abort();
        return;
      }
    });
  }

  return {
    transaction,
    getState: () => state(),
    subscribe(listener: (value: IndexedDbState) => void) {
      return actor.subscribe(snapshot => listener(state(snapshot)));
    },
    dispose: () => actor.send({type: "dispose"}),
  };
}
