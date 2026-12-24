// The replica shows its people only through the views src/sync/people.ts
// makes over them, which show the active profile no one account_visible does
// not pair with it. Only that file names the tables behind them.
import fs from 'node:fs';
import path from 'node:path';
import {DERIVED, FILTERS} from '../src/sync/people';
import {shipped} from '../src/sync/replica';

const src = path.join(__dirname, '..', 'src');
const writer = path.join(src, 'sync', 'people.ts');

const sources = (dir: string): string[] =>
  fs.readdirSync(dir, {withFileTypes: true}).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? sources(p) : /\.tsx?$/.test(e.name) ? [p] : [];
  });

/** The columns of shipped `table` that hold a person's id. */
function personColumns(table: string, columns: string[]): string[] {
  const ids = new Set([
    'account_id',
    'profile_id',
    'owner_id',
    'from_id',
    'to_id',
    'a_id',
    'b_id',
    'adult_id',
  ]);
  const people = new Set(['account', 'account_card', 'friend_card']);
  return columns.filter(
    (c) => ids.has(c) || c.endsWith('_by') || (c === 'id' && people.has(table)),
  );
}

test('every shipped column holding a person is filtered or derived', () => {
  const v1 = fs.readFileSync(path.join(__dirname, 'resources', 'replica', 'v1.sql'), 'utf8');
  const views = new Set([...v1.matchAll(/CREATE VIEW (\w+)/g)].map((m) => m[1]));
  const unguarded: string[] = [];
  for (const [name, columns] of shipped) {
    const people = personColumns(name, columns);
    if (!people.length) continue;
    const filter = FILTERS[name];
    if (views.has(name)) {
      if (!(name in DERIVED)) unguarded.push(name);
    } else if (filter) {
      const covered = new Set([
        ...(filter.rows ?? []),
        ...(filter.blank ?? []),
        ...(filter.zero ?? []),
      ]);
      unguarded.push(
        ...people
          .filter((c) => !covered.has(c) && !filter.only?.startsWith(`${c} = `))
          .map((c) => `${name}.${c}`),
      );
    } else unguarded.push(name);
  }
  expect(shipped.size).toBeGreaterThan(60);
  expect(unguarded).toEqual([]);
  const tables = [...shipped.keys()].filter((n) => !views.has(n));
  // Only a table can be moved behind a view, and only a view is derived.
  expect(Object.keys(FILTERS).filter((t) => !tables.includes(t))).toEqual([]);
  expect(Object.keys(DERIVED).filter((v) => !views.has(v))).toEqual([]);
});

test('only the sync writer names the private people tables', () => {
  const files = sources(src);
  expect(files.length).toBeGreaterThan(50);
  expect(files).toContain(writer);
  const read = (f: string) => fs.readFileSync(f, 'utf8');
  expect(
    files
      .filter((f) => f !== writer && /unfiltered_/i.test(read(f)))
      .map((f) => path.relative(src, f)),
  ).toEqual([]);
  // Only sync reaches the private names.
  expect(
    files
      .filter((f) => f !== writer && /\bstored\(/.test(read(f)))
      .map((f) => path.relative(src, f))
      .sort(),
  ).toEqual(['sync/engine.ts', 'sync/replica.ts']);
});
