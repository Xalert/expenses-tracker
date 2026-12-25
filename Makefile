# Short names for the npm scripts and Docker commands of docs/DEVELOPMENT.md. `make` alone lists them.
# Two ways to run the app: `make demo` on the demo database `expenses_demo`, `make personal` on your own data
# (`expenses`). Every other dev target uses the demo database.

COMPOSE_DEV := docker compose -f compose.dev.yaml
DEMO_URL := postgres://expenses:expenses@localhost:5433/expenses_demo
# Database for `make psql` (DB=expenses for the real one).
DB ?= expenses_demo

# The address a phone on the same network reaches this machine at (next.config.ts allows it for dev scripts).
LAN_HOST ?= $(shell ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || hostname -I 2>/dev/null | awk '{print $$1}')
phone-hint = @if [ -n "$(LAN_HOST)" ]; then echo "Phone on the same network: open http://$(LAN_HOST):3000"; fi

.DEFAULT_GOAL := help
.PHONY: help install up down logs psql demo personal dev dev-real demo-reset reset-password check test test-e2e watch typecheck lint build migration docker-up docker-down docker-logs release

help:
	@echo "Run:        make demo      (demo data, seeded if missing; sign in as demo / demo-password)"
	@echo "            make personal  (your own data in the database expenses; import your files there)"
	@echo "            both: dev Postgres + dev server on :3000 (make dev / dev-real are the old names)"
	@echo "Dev:        make up | down | logs | psql [DB=expenses] | demo-reset | reset-password ID=demo"
	@echo "Checks:     make check   (typecheck + lint + tests)"
	@echo "            make test [FILE=tests/money.test.ts] [NAME=JPY] | watch | typecheck | lint"
	@echo "            make test-e2e [ARGS=\"e2e/auth.spec.ts --project=desktop\"]   (browser tests: own Postgres on 5434, build)"
	@echo "Build:      make build | migration | docker-up | docker-down | docker-logs"
	@echo "Release:    make release VERSION=x.y.z [DRY_RUN=1] [PUSH=1]   (from a clean, up-to-date main)"
	@echo "Details: docs/DEVELOPMENT.md"

## Setup ----------------------------------------------------------------------

# `npm install`, not `npm ci`: ci deletes node_modules first, which breaks anything using it meanwhile (a running
# dev server, or agent worktrees that symlink it). Only a changed lockfile triggers it, not an edited script.
node_modules: package-lock.json
	npm install
	@touch node_modules

install: node_modules

## Development database (compose.dev.yaml, 127.0.0.1:5433) -------------------

# Fails early, naming the container, when another one (e.g. billy's Postgres) already publishes 5433.
up:
	@holder=$$(docker ps --filter publish=5433 --format '{{.Names}}' | grep -vx expenses-tracker-dev-db-1 | head -1); \
	if [ -n "$$holder" ]; then echo "Port 5433 is taken by container $$holder. Stop it with: docker stop $$holder"; exit 1; fi
	npm run -s db:up

# Data stays in the expenses-dev-pg volume.
down:
	npm run -s db:down

logs:
	$(COMPOSE_DEV) logs -f db

psql:
	$(COMPOSE_DEV) exec db psql -U expenses -d $(DB)

## Dev server -----------------------------------------------------------------

# The demo database, seeded if needed. Sign in as demo / demo-password.
demo: node_modules up
	@echo "Demo data (database expenses_demo). Sign in as demo / demo-password."
	$(phone-hint)
	npm run dev:demo

# Your own data in `expenses`: register (or sign in) and import your files. Not touched by any demo target.
personal: node_modules up
	@echo "Your own data (database expenses). Back it up with the JSON export or pg_dump before trying risky changes."
	$(phone-hint)
	npm run dev

# The old names.
dev: demo
dev-real: personal

# expenses_demo back to the fresh demo state, no prompt.
demo-reset: node_modules up
	npm run -s demo:reset

# A new random password for a user of the demo database (prints it): make reset-password ID=demo
# The script refuses the real `expenses` database.
reset-password: node_modules up
	@if [ -z "$(ID)" ]; then echo "Usage: make reset-password ID=<user ID or email>"; exit 1; fi
	DATABASE_URL=$(DEMO_URL) node scripts/reset-password.mjs "$(ID)"

## Checks (no database needed: tests use PGlite) ------------------------------

check: node_modules
	npm run -s typecheck
	npm run -s lint
	npm test

# One file and/or the tests whose name matches: make test FILE=tests/users.test.ts NAME=changePassword
test: node_modules
	npx vitest run $(FILE) $(if $(NAME),-t "$(NAME)")

# End-to-end browser tests (e2e/, Playwright): a throwaway Postgres (compose.e2e.yaml, 127.0.0.1:5434, tmpfs), a
# production build, the tests, then everything torn down. Never touches the dev database. First time:
# `npx playwright install chromium firefox webkit`. ARGS go to `playwright test` (one browser:
# ARGS="--project=desktop-firefox"); E2E_SKIP_BUILD=1 reuses the last build.
test-e2e: node_modules
	npm run -s test:e2e -- $(ARGS)

watch: node_modules
	npx vitest $(FILE) $(if $(NAME),-t "$(NAME)")

typecheck: node_modules
	npm run -s typecheck

lint: node_modules
	npm run -s lint

## Build ----------------------------------------------------------------------

build: node_modules
	npm run build

# After editing src/db/schema.ts (drizzle-kit may prompt, so run it in a terminal).
migration: node_modules
	npm run db:generate

# The real deployment artefact, built from source (docker-compose.yml, :3000). Stop `make demo` / `make personal` first: same port.
docker-up:
	docker compose up -d --build

docker-down:
	docker compose down

docker-logs:
	docker compose logs -f

## Release ----------------------------------------------------------------------

# Checks (main, clean, = origin/main, newer than the last tag, typecheck + lint + tests), then bumps package.json,
# moves CHANGELOG.md's "Unreleased" into the release, commits and tags vX.Y.Z. DRY_RUN=1 changes nothing;
# only PUSH=1 pushes main and the tag (which publishes the image). See docs/DEVELOPMENT.md#releasing.
release: node_modules
	@if [ -z "$(VERSION)" ]; then echo "Usage: make release VERSION=x.y.z [DRY_RUN=1] [PUSH=1]"; exit 2; fi
	node scripts/release.mjs $(VERSION) $(if $(DRY_RUN),--dry-run) $(if $(filter 1,$(PUSH)),--push)
