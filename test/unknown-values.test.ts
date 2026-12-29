// A replica of a newer server holds values of the server's enums this build
// doesn't know: each reader takes one as absent, or leaves its row out.
import {DetailModel} from '../src/app/detail';
import {readTitles} from '../src/app/library';
import {readEntries, readPlayOrder, readPlaylists} from '../src/app/lists';
import {readStations} from '../src/app/lists-stations';
import {household} from './lists-support';
import {world} from './detail-world';
import {FakeServer} from './support/fake-server';
import {Fixture, poke, sqlId, uid} from './support/fixture';
import {build as youtube} from './support/youtube-fixture';

let fixture: Fixture;
beforeEach(() => (fixture = new Fixture()));
afterEach(() => fixture.remove());

const lists = async () => {
  const replica = await fixture.v1(household);
  replica.profile = uid(1);
  return replica;
};

test('a playlist, or a station of one, of a kind a newer server adds is left out', async () => {
  const replica = await lists();
  await poke(replica, async (db) => {
    await db.run(`UPDATE playlist SET kind = 'podcasts' WHERE id = ${sqlId(31)}`);
    await db.run(
      'INSERT INTO station(id, account_id, playlist_id, name, shuffled, visibility, timing, ' +
        `owner_id, created_at, modified_at) VALUES (${sqlId(51)}, ${sqlId(1)}, ${sqlId(31)}, ` +
        `'Casts', 0, 'private', 'hour', ${sqlId(1)}, 0, 0)`,
    );
  });
  expect((await readPlaylists(replica, uid(1))).map((p) => p.name)).toEqual(['Alpha']);
  expect(await readStations(replica, uid(1))).toEqual([]);
});

test('a playlist’s title of a kind a newer server adds is left out of its rows and play order', async () => {
  const replica = await lists();
  await poke(replica, (db) => db.run(`UPDATE item SET kind = 'podcast' WHERE id = ${sqlId(22)}`));
  const entries = await readEntries(replica, uid(1), uid(31));
  expect(entries.map((e) => e.itemId)).not.toContain(uid(22));
  expect(entries.length).toBeGreaterThan(0);
  const order = await readPlayOrder(replica, uid(1), uid(31));
  expect(order.map((r) => r.itemId)).not.toContain(uid(22));
  expect(order.length).toBeGreaterThan(0);
});

test('an audience a newer server adds reads as none on a title, and as adults on a channel', async () => {
  const replica = await fixture.v1(world);
  replica.profile = uid(1);
  await poke(replica, (db) =>
    db.run(`UPDATE item SET audience = 'teens', shown_audience = 'teens' WHERE id = ${sqlId(11)}`),
  );
  const [title] = await readTitles(replica, uid(1), {ids: [uid(11)]});
  expect(title.audience).toBeUndefined();
  const page = new DetailModel({
    api: new FakeServer().api(),
    replica,
    profileId: uid(1),
    itemId: uid(11),
  });
  await page.load();
  expect(page.item).not.toHaveProperty('audience');
  expect(page.item).not.toHaveProperty('shownAudience');

  const other = new Fixture();
  const {model, replica: tube} = await youtube(other);
  await poke(tube, (db) =>
    db.run(`UPDATE item SET audience = 'teens', shown_audience = 'teens' WHERE id = ${sqlId(11)}`),
  );
  const channel = (await model.channels()).find((c) => c.id === uid(11));
  expect(channel).toMatchObject({shownAudience: 'adults'});
  expect(channel).not.toHaveProperty('audience');
  await other.remove();
});
