# Rabbit Ears for Vega
The Fire TV app for [Rabbit Ears](https://github.com/rabbitears-media/server),
a self-hosted open-source media server, on Amazon's Vega OS. It is for anyone
who runs a Rabbit Ears server or is invited to one.

------------------------------------------------------------------------
## How It Works
- A React Native for Vega app in TypeScript, driven by the remote's D-pad.
- The app talks only to a Rabbit Ears server, through its REST API, using
  the server's JavaScript core package, `@rabbit-ears/core`: the typed API
  client generated from the server's spec, and the domain logic every
  JavaScript client shares. The app may assume the API of that package's
  version, the server release it is built against. `make core
  VERSION=<v>` pins that release's package.
- The app renders from a local SQLite replica of what the household may
  see, kept current by the server's sync API: a snapshot, then pages of
  changes on every start and on each ring of a long poll. A change the
  server can replay applies to the replica at once and queues until the
  server takes it. Other people are read only through views that show the
  active profile whom `account_visible` lets it see.
- `src/sync/` holds the replica and sync, behind a small database
  interface: expo-sqlite on the device, `node:sqlite` in the unit tests,
  which run in Node against the server's real snapshot of its test fixture
  (`test/resources/replica/`). `make generate` rebuilds that snapshot and
  `src/sync/shipped.ts`, the schema a launch holds the replica to, from the
  server's source; `make lint` fails when the two disagree.
- `Icon` draws the Lucide icons `src/ui/lucide-icons.json` lists, by name,
  from `src/ui/lucide.ts`, which `make icons` writes from the
  `lucide-static` version the list pins. An entry `<icon>`, then
  optionally `:filled`, `:mirrored` and `:wedge-N`, generates
  `<icon>-filled` and so on: every closed shape filled in the icon's
  color, the icon flipped across its middle, or a filled wedge over its
  first circle of the share a watch step of N leaves. The list is sorted
  by generated name; `make lint` fails when the list and
  module disagree, the list is unsorted, or an icon is named nowhere in
  `src/` or the core package's types.
- The Credits screen lists the open-source packages the app ships, from
  `generated/open-source.json`: the production dependency tree, read by
  `license-checker-rseidelsohn` through `scripts/open-source.sh`, and Lucide.
  `make open-source` writes it, and `make lint` and `make build` do first.
- The device's token is kept in encrypted MMKV.
- The app reports errors worth the server admin's attention to the server's
  Logs, through the core package's reporter.
- `make build` makes the package for `ARCH`: `aarch64`, the default, for
  the Virtual Device on Apple silicon, or `armv7` for a Fire TV.
- `make sim` builds the app, starts the Vega Virtual Device and runs it
  there; `make run` installs the last build on `DEVICE`, and `make
  screenshot` captures the Virtual Device's screen.
- The version is `M.m.N`: `M.m` from `manifest.toml`'s `version`, which only
  the owner raises, and `N`, the commit count, which `make build` passes as
  the build number and never commits. `make build` and `make lint` write it
  to `generated/version.json`, the version the app reports to the server.
- `make deploy` tags `origin/main` `v<M.m.N>` once CI is green there. The
  tag's release job builds and attaches
  `rabbit-ears-vega-<tag>-armv7.vpkg`, the package the Amazon Appstore
  takes, to the GitHub release, with the `changelog-vega.json` changes
  since the previous tag as its notes.

------------------------------------------------------------------------
## Requirements
- macOS with `make`, Node 24 and `sqlite3`.
- The Vega SDK and its Virtual Device, installed with Amazon's installer
  and moved from `~/vega` to `~/.vega`, with the paths in its config files
  and `env` changed to match, and `env` exporting
  `VEGA_CONFIG_FILE=$HOME/.vega/config.json`, without which the CLI looks
  in `~/vega`.
- `make generate`: Go.
- `make deps` installs the rest.

------------------------------------------------------------------------
## Repository
- `src/sync/` the replica, the sync engine and the action queue.
- `src/platform/` the device's SQLite, files and token storage.
- `src/app/` models: server, sign-in, profiles, Home.
- `src/ui/` the D-pad shell and its screens.
- `test/` Jest suites, run in Node.
- `scripts/` replica fixture, schema and release tooling.


------------------------------------------------------------------------
*End of README*
