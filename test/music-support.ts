// A small music library in a replica, and a fake audio output.
import type {AudioOutput, AudioState} from '../src/app/music-player';
import type {Db} from '../src/sync/db';
import type {Replica} from '../src/sync/replica';
import {Fixture, account, sqlId, uid} from './support/fixture';

export const ids = {
  me: uid(1),
  kid: uid(2),
  library: uid(100),
  beta: uid(20),
  alpha: uid(21),
  zed: uid(30),
  abe: uid(31),
  moon: uid(32),
  one: uid(40),
  two: uid(41),
  disc2: uid(42),
  solo: uid(43),
  rude: uid(44),
  rock: uid(60),
};

interface Item {
  n: number;
  parent?: number;
  kind: 'artist' | 'album' | 'song';
  title: string;
  year?: number;
  disc?: number;
  track?: number;
  artist?: number;
  sort?: string;
  explicit?: number;
  added?: number;
  ms?: number;
}

// Beta Band (20): Zed (2001) and Abe (1999). Alpha (21, "The Alpha"): Moon (2010), on which Beta Band guests.
const ITEMS: Item[] = [
  {n: 20, kind: 'artist', title: 'Beta Band'},
  {n: 21, kind: 'artist', title: 'The Alpha', sort: 'Alpha'},
  {n: 30, parent: 20, kind: 'album', title: 'Zed', year: 2001, added: 3000},
  {n: 31, parent: 20, kind: 'album', title: 'Abe', year: 1999, added: 1000},
  {n: 32, parent: 21, kind: 'album', title: 'Moon', year: 2010, added: 2000},
  {n: 40, parent: 30, kind: 'song', title: 'One', disc: 1, track: 1, ms: 60000},
  {n: 41, parent: 30, kind: 'song', title: 'Two', disc: 1, track: 2, ms: 120000},
  {n: 42, parent: 30, kind: 'song', title: 'Disc Two Opener', disc: 2, track: 1, ms: 30000},
  {n: 43, parent: 32, kind: 'song', title: 'Solo', track: 1, artist: 20, ms: 90000},
  {n: 44, parent: 31, kind: 'song', title: 'Rude', track: 1, explicit: 1, ms: 45000},
];

export async function library(db: Db) {
  await account(db, 1, 'Avery');
  await account(db, 2, 'Kit', 'kid');
  await db.run(`INSERT INTO library VALUES (${sqlId(100)}, 'Music', 'music')`);
  await db.run(`INSERT INTO genre VALUES (${sqlId(60)}, 'Rock', NULL)`);
  for (const i of ITEMS) {
    await db.run(
      'INSERT INTO item(id, library_id, parent_id, kind, parsed_title, parsed_year, disc_number, ' +
        'track_number, artist_id, sort_title, added_at, explicit) VALUES ' +
        `(${sqlId(i.n)}, ${sqlId(100)}, ${i.parent ? sqlId(i.parent) : 'NULL'}, ?, ?, ?, ?, ?, ` +
        `${i.artist ? sqlId(i.artist) : 'NULL'}, ?, ?, ?)`,
      [
        i.kind,
        i.title,
        i.year ?? null,
        i.disc ?? null,
        i.track ?? null,
        i.sort ?? null,
        i.added ?? 0,
        i.explicit ?? 0,
      ],
    );
    if (i.ms) {
      await db.run(`INSERT INTO media_file(id, duration_ms) VALUES (${sqlId(200 + i.n)}, ?)`, [
        i.ms,
      ]);
      await db.run(`INSERT INTO edition(id, item_id) VALUES (${sqlId(300 + i.n)}, ${sqlId(i.n)})`);
      await db.run(`INSERT INTO edition_file VALUES (${sqlId(300 + i.n)}, ${sqlId(200 + i.n)})`);
    }
  }
  await db.run(`INSERT INTO item_genre VALUES (${sqlId(30)}, ${sqlId(60)}, 'remote')`);
  await db.run(
    'INSERT INTO watch_state(account_id, item_id, position_ms, watched, play_count, changed_at) VALUES ' +
      `(${sqlId(1)}, ${sqlId(41)}, 0, 1, 5, 0), (${sqlId(1)}, ${sqlId(40)}, 0, 1, 2, 0)`,
  );
}

export const musicReplica = (fixture: Fixture): Promise<Replica> => fixture.v1(library);

/** An output that does nothing but record, and says what a test tells it. */
export class FakeAudio implements AudioOutput {
  loaded: {url: string; startMs: number}[] = [];
  calls: string[] = [];
  /** Makes the next load reject, as a refused stream. */
  failLoad = false;
  private listeners = new Set<(s: AudioState) => void>();

  async load(url: string, startMs: number) {
    this.calls.push('load');
    if (this.failLoad) throw new Error('refused');
    this.loaded.push({url, startMs});
  }
  play() {
    this.calls.push('play');
  }
  pause() {
    this.calls.push('pause');
  }
  seek(ms: number) {
    this.calls.push(`seek ${ms}`);
  }
  async stop() {
    this.calls.push('stop');
  }
  subscribe(l: (s: AudioState) => void) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  emit(state: AudioState) {
    this.listeners.forEach((l) => l(state));
  }
}
