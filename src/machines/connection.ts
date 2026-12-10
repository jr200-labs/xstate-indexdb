import { assign, setup } from 'xstate'
import { openConnection } from '../actors/open-connection.js'
import type { ConnectionEvent, IndexedDbOptions } from '../lib/types.js'

export const connection = setup({
  types: {
    context: {} as { options: IndexedDbOptions; database: IDBDatabase | null; error: unknown },
    input: {} as IndexedDbOptions,
    events: {} as ConnectionEvent,
  },
  actors: { openConnection },
}).createMachine({
  context: ({ input }) => ({ options: input, database: null, error: undefined }),
  initial: 'idle',
  on: { dispose: '.disposed' },
  states: {
    idle: { on: { open: 'connected' } },
    connected: {
      invoke: { src: 'openConnection', input: ({ context }) => context.options },
      initial: 'opening',
      exit: assign({ database: null }),
      on: {
        closed: 'idle',
        versionChanged: 'reloadRequired',
        failed: { target: 'failed', actions: assign({ error: ({ event }) => event.error }) },
      },
      states: {
        opening: {
          on: {
            blocked: 'blocked',
            opened: {
              target: 'ready',
              actions: assign({ database: ({ event }) => event.database }),
            },
          },
        },
        blocked: {
          on: {
            opened: {
              target: 'ready',
              actions: assign({ database: ({ event }) => event.database }),
            },
          },
        },
        ready: {},
      },
    },
    failed: { on: { open: 'connected' } },
    reloadRequired: {},
    disposed: { type: 'final' },
  },
})
