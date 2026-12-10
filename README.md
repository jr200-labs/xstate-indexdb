# @jr200-labs/xstate-indexdb

A browser IndexedDB connection manager with an XState lifecycle. Concurrent
operations share an open request. If the browser closes the connection, the
next operation can reopen it and use the existing records.

```sh
pnpm add @jr200-labs/xstate-indexdb
```

- [Getting started](docs/getting-started.qmd)
- [Connection states and transaction guarantees](docs/reference.qmd)
- [Interactive recovery demo](docs/demo.qmd)

## Development

Use the Node.js version in `.node-version` and the pnpm version in
`package.json`. Install Cocogitto for the shared Conventional Commits hook.

```sh
pnpm install --frozen-lockfile
make sync-shared
make check
pnpm demo:dev
pnpm docs:build
```

The demo runs in the browser with real IndexedDB. Quarto builds the same demo
into the documentation site. Husky formats staged source files and runs lint
and tests. Its commit-message hook delegates to the canonical GAT hook.
Run `pnpm run prepare` after a direct shared sync to re-enable Husky.

## Publishing

GAT's Release Please workflow opens release PRs. Merging a release PR triggers
the shared npm publisher. The repository needs access to the org's npm publish
secret. The GitHub repository can stay private while publishing the compiled npm
package. The shared Quarto workflow builds and publishes the documentation and
demo via the repository's Pages configuration.

## License

[MIT](LICENSE).
