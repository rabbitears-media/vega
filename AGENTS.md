@~/.agents/instructions/agents.md
@./README.md
@./memory.md
@../server/AGENTS.md

- Red-green: write the failing test first, then the minimum code. Judge
  coverage by the defects caught at seams: the API boundary, the replica
  against the server's real snapshot, the device's SQLite.
- Comments explain intent, invariants and side effects of non-obvious code.
  Never what the code does, never history or rationale.
- No Markdown beyond `README.md`, `AGENTS.md`, `memory.md` and
  `docs/manual-checks.md`. No ADRs, no decision logs.
- Never edit `src/sync/shipped.ts`, `test/resources/replica/` or
  `test/resources/replay-surface.json`; `make generate` writes the first
  two, `make replay-surface` the last, from the core package's spec.
  `test/resources/possessive.json` is the server's
  `fixtures/possessive.json`; `make possessive-cases` copies it.
- The app may assume the API of the core package's version, which
  `API_VERSION` in `src/sync/version.ts` repeats and `make core` sets.
- Each batch of queued actions claims `REPLAY_VERSION` instead: the oldest
  server release whose spec has the same requests as this build for
  `replaySyncActions` and every operation in `QUEUED_OPERATIONS`
  (`src/sync/queue.ts`). A server older than it refuses every queued change.
  `REPLAY_FINGERPRINT` hashes those requests; when a unit test says one
  changed, set `REPLAY_VERSION` to the core package's version and
  `REPLAY_FINGERPRINT` to the hash it prints. Raise it for nothing else.
- A server release that changes the sync schema needs `make generate` run
  against that server.
- Replica reads bind an id with `ID` and read one with `uuid()` from
  `src/sync/db.ts`: the device's SQLite driver garbles BLOBs and cannot bind
  them, and the unit tests' driver refuses them the same way.
- Only `src/sync/people.ts` names the tables behind the people views
  (`unfiltered_*`); a unit test fails on any other reference.
- Only the owner raises `M.m`, in `manifest.toml`'s `version`; the build
  number is stamped by `make build` and never committed.
- Store temporal values as UTC instants.
