SHELL        := /bin/bash
# The Vega SDK's environment; make deps does not install the SDK.
VEGA_ENV     ?= $(HOME)/.vega/env
VEGA         := source "$(VEGA_ENV)" && KEPLER_CSAT_DISABLED=true
# The real binary, which `timeout` can run; a shell builtin named `command` is no program on Linux.
NPM          := $(shell command -v npm || echo npm)
DEVICE       ?= VirtualDevice
APP          := rabbit-ears-vega
COMPONENT    := enterprises.legitimate.rabbitears.main
# aarch64 runs on the Virtual Device on Apple silicon; armv7 on a Fire TV, and
# it is the one the Amazon Appstore takes.
ARCH         ?= aarch64
VPKG         := build/$(ARCH)-release/$(APP)_$(ARCH).vpkg
# N, the commit count, is stamped as the build number at build time and never committed.
N            := $(shell git rev-list --count HEAD 2>/dev/null || echo 0)
CORE_URL      = https://github.com/rabbitears-media/server/releases/download/v$(VERSION)/rabbit-ears-core-$(VERSION).tgz
SHOTS        ?= build/screenshots
OPEN_SOURCE  := generated/open-source.json
# The app's own version, M.m.N, which the app reports to the server.
APP_VERSION  := generated/version.json

.DEFAULT_GOAL := help
.PHONY: help deps core generate replay-surface possessive-cases icons open-source build run sim sims-up sims-down screenshot screenshots-tv test test-unit style lint drift format deploy release clean

help: ## Print this target list
	@grep -hE '^[a-z0-9-]+:.*##' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*## "}; {printf "  %-16s %s\n", $$1, $$2}'

deps: ## Install npm packages from the lockfile, the core package among them
	$(NPM) ci --no-audit --no-fund

core: ## Depend on the core package of server release VERSION (make core VERSION=0.52.0)
	@[ -n "$(VERSION)" ] || { echo "usage: make core VERSION=<server version>" >&2; exit 64; }
	$(NPM) install --no-audit --no-fund --save-exact "@rabbit-ears/core@$(CORE_URL)"
	sed -i '' "s/^export const API_VERSION = .*/export const API_VERSION = '$(VERSION)';/" src/sync/version.ts
	$(MAKE) --no-print-directory replay-surface possessive-cases

generate: ## Regenerate test/resources/replica/ and src/sync/shipped.ts from the server's seeded snapshot
	scripts/replica-schema.sh

replay-surface: ## Regenerate test/resources/replay-surface.json, the replayed requests in the core package's spec
	@mkdir -p build
	node scripts/replay-surface.mjs "$$(scripts/server-source.sh)/server/api/openapi.yaml" >build/replay-surface.json
	mv build/replay-surface.json test/resources/replay-surface.json

# A server release older than the cases keeps the copy there is.
possessive-cases: ## Copy test/resources/possessive.json, the possessive cases every client passes, from the core package's server release
	@src="$$(scripts/server-source.sh)" && [ -d "$$src" ] || exit 1; \
	if [ -f "$$src/fixtures/possessive.json" ]; then cp "$$src/fixtures/possessive.json" test/resources/possessive.json; \
	else echo "kept test/resources/possessive.json: $$src has no fixtures/possessive.json" >&2; fi

icons: ## Regenerate src/ui/lucide.ts from the Lucide icons src/ui/lucide-icons.json lists
	scripts/lucide-icons.sh

open-source: $(OPEN_SOURCE) ## Write the Credits screen's list of the open-source packages the app ships

# The packages are the production dependencies the lockfile pins, and Lucide at the pinned version.
$(OPEN_SOURCE): package-lock.json src/ui/lucide-icons.json scripts/open-source.sh scripts/open-source.jq
	scripts/open-source.sh . $@

# Written every run: N changes with each commit.
.PHONY: $(APP_VERSION)
$(APP_VERSION):
	@mkdir -p $(@D)
	@printf '{"version": "%s.%s"}\n' "$$(sed -nE 's/^version = "([0-9]+\.[0-9]+)\.[0-9]+"$$/\1/p' manifest.toml)" "$(N)" >$@

drift: ## Fail if src/sync/shipped.ts is stale against the snapshot in test/resources/replica/
	@mkdir -p build && gunzip -c test/resources/replica/snapshot.sqlite.gz >build/snapshot.sqlite
	@scripts/shipped.sh build/snapshot.sqlite | cmp -s - src/sync/shipped.ts || \
		{ echo "src/sync/shipped.ts is stale; run make generate" >&2; exit 1; }

build: $(OPEN_SOURCE) $(APP_VERSION) ## Release .vpkg for ARCH (aarch64 by default, armv7 for a Fire TV) in build/<ARCH>-release
	$(VEGA) timeout 900 $(NPM) run -s build:release -- --build-number $(N) --target $(ARCH)

run: ## Install the release build on DEVICE and launch it
	$(VEGA) timeout 180 vega run-app $(VPKG) $(COMPONENT) -d $(DEVICE)

sims-up: ## Start the Vega Virtual Device with a window, leaving a running one alone
	$(VEGA) timeout 30 vega virtual-device status | grep -q '"running":true' || { $(VEGA) timeout 420 vega virtual-device start --timeout 360; }

sims-down: ## Stop the Vega Virtual Device
	$(VEGA) timeout 120 vega virtual-device stop

sim: build sims-up ## Build, start the Virtual Device and run the app on it
	$(MAKE) --no-print-directory run DEVICE=VirtualDevice

screenshot: ## Capture the Virtual Device's screen into SHOTS (build/screenshots by default)
	@mkdir -p "$(SHOTS)"
	@# The console port is the Virtual Device's own, from its qemu's -ports flag.
	@port="$$($(VEGA) timeout 30 vega virtual-device status 2>/dev/null | jq -r '.process_ids.qemu // empty' \
		| xargs ps -o command= -p 2>/dev/null | sed -nE 's/.* -ports ([0-9]+),.*/\1/p')"; \
	[ -n "$$port" ] || { echo "the Virtual Device is not running" >&2; exit 1; }; \
	( echo "auth $$(cat ~/.emulator_console_auth_token)"; sleep 0.5; echo "screenrecord screenshot $(abspath $(SHOTS))"; sleep 2; echo quit ) \
		| timeout 10 nc 127.0.0.1 "$$port" >/dev/null
	@ls -t "$(SHOTS)" | head -1

# The store set under screenshots/tv, from the server .envrc.local names.
screenshots-tv: build ## TV store screenshots on the Virtual Device (ONLY=01,05 for some)
	scripts/screenshots.sh $(ONLY)

test: style lint test-unit build ## Every gate CI enforces

test-unit: ## Jest in Node: the replica and sync against the server's real snapshot, the models and screens
	timeout 600 $(NPM) test -s -- --ci

style: ## Prettier in checking mode
	$(NPM) run -s style

format: ## Prettier in place
	$(NPM) run -s format

lint: drift $(OPEN_SOURCE) $(APP_VERSION) ## Shipped schema drift, the Lucide icon list, type checking, then ESLint
	scripts/lucide-check.sh --unused
	$(NPM) run -s typecheck
	$(NPM) run -s lint

deploy: ## Tag origin/main v<version> once CI is green there, and push the tag
	scripts/cut-release.sh --yes

release: ## CI only, on a v* tag: build and attach the armv7 .vpkg and notes to TAG's GitHub release
	scripts/release.sh $(TAG)

clean: ## Remove build products and node_modules
	rm -rf build generated buildinfo.json node_modules
