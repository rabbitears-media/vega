// The replica the YouTube tests read, for Avery (1, an adult) and Kit (2, a
// kid): Workbench (11) with three videos, Quiet (12) with one, and Hidden
// (13), a channel for adults only.
import {YouTubeModel} from '../../src/app/youtube';
import {ActionQueue} from '../../src/sync/queue';
import {FakeServer} from './fake-server';
import {Fixture, account, sqlId, uid} from './fixture';

export const DAY = 86_400_000;
export const JAN1 = Date.UTC(2026, 0, 1);

export async function build(fixture: Fixture, profile = 1) {
  const replica = await fixture.v1(async (db) => {
    await db.run("UPDATE server_info SET metadata_source = 'local'");
    await account(db, 1, 'Avery');
    await account(db, 2, 'Kit', 'kid');
    await db.run(`INSERT INTO library VALUES (${sqlId(100)}, 'Tube', 'youtube')`);
    const item = (
      n: number,
      parent: number | null,
      kind: string,
      title: string,
      audience?: string,
    ) =>
      db.run(
        'INSERT INTO item(id, library_id, parent_id, kind, parsed_title, added_at, audience, shown_audience) ' +
          `VALUES (${sqlId(n)}, ${sqlId(100)}, ${parent ? sqlId(parent) : 'NULL'}, ?, ?, ?, ?, ?)`,
        [kind, title, n, audience ?? null, audience ?? 'adults'],
      );
    await item(11, null, 'channel', 'Workbench', 'everyone');
    await item(12, null, 'channel', 'Quiet', 'everyone');
    await item(13, null, 'channel', 'Hidden', 'adults');
    await item(21, 11, 'video', 'Dovetails', undefined);
    await item(22, 11, 'video', 'Chisels', undefined);
    await item(23, 11, 'video', 'Vises', undefined);
    await item(24, 12, 'video', 'Hush', undefined);
    await item(25, 13, 'video', 'Secret', undefined);
    const published = async (n: number, days: number, ms?: number) => {
      await db.run(
        'INSERT INTO item_metadata(item_id, source, status, overview, published_at) ' +
          `VALUES (${sqlId(n)}, 'local', 'matched', ?, ?)`,
        [`About ${n}`, JAN1 + days * DAY],
      );
      if (ms) {
        await db.run(`INSERT INTO media_file(id, duration_ms) VALUES (${sqlId(1000 + n)}, ?)`, [
          ms,
        ]);
        await db.run(`INSERT INTO edition(id, item_id) VALUES (${sqlId(2000 + n)}, ${sqlId(n)})`);
        await db.run(`INSERT INTO edition_file VALUES (${sqlId(2000 + n)}, ${sqlId(1000 + n)})`);
      }
    };
    await published(21, 1, 600_000);
    await published(22, 2, 1_200_000);
    await published(23, 3, 60_000);
    await published(24, 4);
    await published(25, 5);
    await db.run(
      'INSERT INTO watch_state(account_id, item_id, position_ms, watched, play_count, changed_at) ' +
        `VALUES (${sqlId(1)}, ${sqlId(21)}, 0, 1, 1, 5), (${sqlId(1)}, ${sqlId(
          22,
        )}, 300000, 0, 0, 5)`,
    );
  });
  const server = new FakeServer();
  const queue = new ActionQueue({
    replica,
    api: server.api(),
    debounce: () => new Promise(() => {}),
    now: () => JAN1,
  });
  return {
    replica,
    server,
    queue,
    model: new YouTubeModel({api: server.api(), replica, queue, profileId: uid(profile)}),
  };
}
