// The app reads people only through the views Replica lays over the rows sync
// writes, which show the active profile no one account_visible does not. Only
// src/sync/replica.ts, which lays them, may name the rows behind them: a
// private table, or the server's own view in `main`.
import fs from 'node:fs';
import path from 'node:path';
import {PEOPLE} from '../src/sync/replica';

const src = path.join(__dirname, '..', 'src');
const writer = path.join(src, 'sync', 'replica.ts');

const sources = (dir: string): string[] =>
  fs.readdirSync(dir, {withFileTypes: true}).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? sources(p) : /\.tsx?$/.test(e.name) ? [p] : [];
  });

test('only the sync writer names the rows behind the people views', () => {
  const files = sources(src);
  expect(files).toContain(writer);
  const behind = new RegExp(
    `\\bprivate_\\w|\\bmain\\s*\\.\\s*"?(?:${Object.keys(PEOPLE).join('|')})\\b`,
    'i',
  );
  const naming = files
    .filter((f) => f !== writer)
    .flatMap((f) =>
      fs
        .readFileSync(f, 'utf8')
        .split('\n')
        .flatMap((line, i) =>
          behind.test(line) ? [`${path.relative(src, f)}:${i + 1}: ${line.trim()}`] : [],
        ),
    );
  expect(naming).toEqual([]);
});
