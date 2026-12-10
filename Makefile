.PHONY: install check test build docs sync-shared

install:
	pnpm install --frozen-lockfile

check:
	pnpm lint
	pnpm test

test:
	pnpm test

build:
	pnpm build

docs:
	pnpm docs:build

sync-shared:
	./scripts/sync-shared
	mkdir -p .shared
	ref=$$(yq -r .ref .github/.shared-config.yaml); curl -fsSL "https://raw.githubusercontent.com/jr200-labs/github-action-templates/$$ref/shared/sync.sh" -o .shared/sync.sh
	bash .shared/sync.sh node
	pnpm run prepare
