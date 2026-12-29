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
- Client/server compatibility, as `../server/AGENTS.md` defines it:
  - Tolerate what a newer server adds: unknown fields, replica tables and
    columns are ignored; an unknown enum value reads as absent or leaves
    its row out (`known` in `src/app/known.ts`). An absent optional field
    means its documented default.
  - Send something new only to a server whose `Health.features` lists it:
    `hasFeature` in `src/app/features.ts`, which declares each feature with
    the server release that introduced it. Gate by a field's presence or by
    `features`, never by version; `REPLAY_VERSION` is the only comparison.
  - A part of an answer that can't be read turns off only what needs it
    and is reported through the model's `Reporter`. Launch and sign-in need
    only a `Me` with one usable profile; they never fail, sign out or show
    a global error for more.
  - `test/resources/contract/` holds the server's recorded answers and
    snapshots, never edited by hand: `0.60.0`, the oldest server supported,
    and `current` and `future` from the
    `rabbit-ears-contract-fixtures-v<version>.tar.gz` a server release
    attaches (`make -C server fixtures` in a server checkout records the
    same). `test/contract.test.ts` reads each set through the app. When
    `REPLAY_VERSION` rises, the floor's set is replaced with one recorded
    from that server release.
