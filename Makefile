# Gestion commerciale — common tasks. Run `make` to list them.
SHELL := /bin/bash
DEV  := docker compose -f docker-compose.dev.yml
# with DOMAIN set in .env, production is also routed through Traefik
PROD := docker compose -f docker-compose.yml $(if $(shell grep -E '^DOMAIN=.' .env 2>/dev/null),-f docker-compose.traefik.yml)
# written in the image: /api/health and the first line of the logs tell what runs
export COMMIT := $(shell git describe --tags --always --dirty 2>/dev/null)

.DEFAULT_GOAL := help
.PHONY: help dev dev-up dev-down dev-logs dev-shell dev-backup dev-reset db-generate seed-demo audit \
        env prod prod-down prod-logs prod-restart prod-shell backup backups restore reset-password \
        install test screens typecheck build clean

help: ## Show this help
	@awk 'BEGIN {FS = ":.*##"; printf "\nUsage: make \033[1m<target>\033[0m\n"} /^[a-zA-Z_-]+:.*?##/ { printf "  \033[1m%-16s\033[0m %s\n", $$1, $$2 } /^##@/ { printf "\n\033[2m%s\033[0m\n", substr($$0, 5) }' $(MAKEFILE_LIST)

##@ Development (Docker, hot reload)
dev: ## Start the dev stack in the foreground (web: http://localhost:5173)
	$(DEV) up --build

dev-up: ## Start the dev stack in the background
	$(DEV) up --build -d
	@echo "→ http://localhost:$${WEB_PORT:-5173}  (admin / ADMIN_PASSWORD from .env, else admin1234)"

dev-down: ## Stop the dev stack
	$(DEV) down

dev-logs: ## Follow dev logs
	$(DEV) logs -f --tail=100

dev-shell: ## Shell in the dev API container
	$(DEV) exec api sh

db-generate: ## Generate a migration after changing a schema (NAME=add_stock)
	$(DEV) exec api npm -w api run db:generate -- $(if $(NAME),--name $(NAME),)

seed-demo: ## Load three years of random demo business into an empty dev database (SEED=1234 to replay one)
	$(DEV) exec $(if $(SEED),-e DEMO_SEED=$(SEED),) api npm -w api run db:seed

dev-backup: ## Back up the dev database to ./backups/dev
	$(DEV) exec api npx -w api tsx src/scripts/backup.ts

dev-reset: ## Delete the dev database (asks for confirmation)
	@read -p "Delete ./data/dev/commerce.db (dev only) ? [y/N] " a && [ "$$a" = "y" ]
	$(DEV) stop api
	rm -f data/dev/commerce.db data/dev/commerce.db-wal data/dev/commerce.db-shm
	$(DEV) start api

##@ Production
env: ## Create .env from .env.example if missing
	@test -f .env || (install -m 600 .env.example .env && echo "Created .env — edit ADMIN_PASSWORD before going live.")

prod: env ## Build and start production (http://localhost:8080)
	mkdir -p data backups
	$(PROD) up -d --build
	@domain=$$(sed -n 's/^DOMAIN=//p' .env); port=$$(sed -n 's/^APP_PORT=//p' .env | sed 's/.*://'); [ -n "$$domain" ] && echo "→ https://$$domain" || echo "→ http://localhost:$${port:-8080}"

prod-down: ## Stop production
	$(PROD) down

prod-logs: ## Follow production logs
	$(PROD) logs -f --tail=100

prod-restart: ## Restart the production app
	$(PROD) restart app

prod-shell: ## Shell in the production container
	$(PROD) exec -u node app sh

backup: ## Back up the production database now (to ./backups)
	$(PROD) exec -u node app node backup.js

backups: ## List backups
	@ls -lh backups/ 2>/dev/null || echo "No backups yet."

restore: ## Restore a backup: make restore FILE=commerce-2026-01-01-00-00-00.db
	@test -n "$(FILE)" || (echo "Usage: make restore FILE=<file in ./backups>"; exit 1)
	@read -p "Replace the production database with $(FILE)? [y/N] " a && [ "$$a" = "y" ]
	$(PROD) stop app backup
	@# a refused file leaves the database as it was: the app starts again either way
	$(PROD) run --rm --no-deps app node restore.js /backups/$(notdir $(FILE)); status=$$?; $(PROD) start app backup; exit $$status

reset-password: ## Reset a password: make reset-password LOGIN=admin PASS=newpassword
	@test -n "$(LOGIN)" -a -n "$(PASS)" || (echo "Usage: make reset-password LOGIN=<username> PASS=<password>"; exit 1)
	$(PROD) exec -u node app node reset-password.js "$(LOGIN)" "$(PASS)"

##@ Local (without Docker, needs Node 22)
install: ## Install dependencies locally
	npm ci

test: ## Run unit tests
	npm test

audit: ## Replay the daily-use audit and rewrite docs/audit/RESULTATS.md
	cd api && npx vitest run --config audit.config.ts

screens: ## Open every screen of a running instance in Chrome (URL=http://localhost:8080 APP_PASSWORD=…, reads only)
	node web/scripts/screens.mjs $(or $(URL),http://localhost:8080)

typecheck: ## Type-check every package
	npm run typecheck

build: ## Build the production image
	$(PROD) build

clean: ## Remove build outputs (keeps data and backups)
	rm -rf api/dist web/dist
