// Item files are computed here from the replica's tables. The server's views of
// them still ship, so each result must equal its view's on the server's
// snapshot of its test fixture and on fixtures that reach what that snapshot
// does not.
import {ITEM_FILE} from '../src/app/item-file';
import {uuid} from '../src/sync/db';
import type {Replica} from '../src/sync/replica';
import {Fixture} from './support/fixture';

let fixture: Fixture;
beforeEach(() => (fixture = new Fixture()));
afterEach(() => fixture.remove());

const snapshot = async () => {
  const replica = await fixture.open();
  await replica.adopt(fixture.served());
  return replica;
};

const all = (replica: Replica, sql: string, args: (string | number)[] = []) =>
  replica.read((db) => db.all(sql, args));

test('an item’s files are those item_file holds', async () => {
  const replica = await snapshot();
  const files = (from: string) =>
    all(
      replica,
      `SELECT ${uuid('item_id')} AS i, ${uuid('edition_id')} AS e, ${uuid('media_file_id')} AS f ` +
        `FROM ${from} ORDER BY 1, 2, 3`,
    );
  const shipped = await files('item_file');
  expect(shipped.length).toBeGreaterThan(5);
  expect(await files(ITEM_FILE)).toEqual(shipped);
});
