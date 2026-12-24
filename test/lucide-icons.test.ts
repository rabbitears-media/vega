// scripts/lucide-icons.sh in a throwaway tree holding a list and a stand-in lucide-static.
import {spawnSync} from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runInNewContext} from 'node:vm';

type Shape = [string, Record<string, string>];

const NODES: Record<string, Shape[]> = {
  // One of each closed shape and each open one, and a path closed in one subpath only.
  mark: [
    ['circle', {cx: '5', cy: '5', r: '2'}],
    ['rect', {width: '4', height: '4', x: '1', y: '1'}],
    ['ellipse', {cx: '5', cy: '5', rx: '2', ry: '1'}],
    ['polygon', {points: '1 1 4 1 4 4'}],
    ['path', {d: 'M1 1l4 4z'}],
    ['line', {x1: '1', x2: '9', y1: '1', y2: '1'}],
    ['polyline', {points: '1 1 4 4'}],
    ['path', {d: 'M1 1l4 4'}],
    ['path', {d: 'M1 1l4 4zM6 6l2 2'}],
  ],
  // Lucide's own: a ring and the half disc inside it.
  contrast: [
    ['circle', {cx: '12', cy: '12', r: '10'}],
    ['path', {d: 'M12 18a6 6 0 0 0 0-12z'}],
  ],
  // Lucide's own: a ring.
  circle: [['circle', {cx: '12', cy: '12', r: '10'}]],
  // Every command the mirror must carry across x = 12.
  lines: [
    ['rect', {width: '6', height: '4', x: '2', y: '3'}],
    ['line', {x1: '3', x2: '9', y1: '1', y2: '2'}],
    ['polyline', {points: '3 3 9 9'}],
    ['ellipse', {cx: '5', cy: '6', rx: '2', ry: '1'}],
    ['path', {d: 'M3 4H9V10l2 1 3 4C1 2 3 4 5 6A2 3 30 1 0 7 8m1 1'}],
  ],
};

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vega-lucide-icons-'));
  mkdirSync(join(dir, 'scripts'));
  mkdirSync(join(dir, 'src/ui'), {recursive: true});
  mkdirSync(join(dir, 'node_modules/lucide-static'), {recursive: true});
  mkdirSync(join(dir, 'node_modules/.bin'));
  symlinkSync(
    join(__dirname, '../node_modules/prettier/bin-prettier.js'),
    join(dir, 'node_modules/.bin/prettier'),
  );
  for (const f of readdirSync(join(__dirname, '../scripts')).filter((n) =>
    /^lucide-icons\./.test(n),
  ))
    copyFileSync(join(__dirname, '../scripts', f), join(dir, 'scripts', f));
  writeFileSync(
    join(dir, 'node_modules/lucide-static/package.json'),
    JSON.stringify({version: '1'}),
  );
  writeFileSync(join(dir, 'node_modules/lucide-static/icon-nodes.json'), JSON.stringify(NODES));
});
afterEach(() => rmSync(dir, {recursive: true, force: true}));

const generate = (icons: string[]) => {
  writeFileSync(join(dir, 'src/ui/lucide-icons.json'), JSON.stringify({version: '1', icons}));
  const run = spawnSync('bash', [join(dir, 'scripts/lucide-icons.sh')], {
    encoding: 'utf8',
    timeout: 60000,
  });
  return run;
};
const generated = (icons: string[]): Record<string, Shape[]> => {
  const run = generate(icons);
  expect(run.stderr).toBe('');
  const out = readFileSync(join(dir, 'src/ui/lucide.ts'), 'utf8');
  const literal = /export const LUCIDE[^=]*=\s*([\s\S]*);\s*$/.exec(out)![1];
  return runInNewContext(`(${literal})`);
};
const fill = {fill: 'currentColor'};

test('a filled entry fills every closed shape and leaves open ones and the outline icon alone', () => {
  const icons = generated(['mark', 'mark:filled']);
  expect(Object.keys(icons)).toEqual(['mark', 'mark-filled']);
  expect(icons.mark).toEqual(NODES.mark);
  expect(icons['mark-filled']).toEqual([
    ['circle', {...NODES.mark[0][1], ...fill}],
    ['rect', {...NODES.mark[1][1], ...fill}],
    ['ellipse', {...NODES.mark[2][1], ...fill}],
    ['polygon', {...NODES.mark[3][1], ...fill}],
    ['path', {...NODES.mark[4][1], ...fill}],
    NODES.mark[5],
    NODES.mark[6],
    NODES.mark[7],
    NODES.mark[8],
  ]);
});

test('a mirrored entry flips every shape across x = 12; filled, contrast keeps its ring open', () => {
  const icons = generated(['contrast:filled:mirrored', 'lines:mirrored']);
  expect(icons['contrast-filled-mirrored']).toEqual([
    ['circle', {cx: '12', cy: '12', r: '10'}],
    ['path', {d: 'M 12 18 a 6 6 0 0 1 0 -12 z', ...fill}],
  ]);
  expect(icons['lines-mirrored']).toEqual([
    ['rect', {width: '6', height: '4', x: '16', y: '3'}],
    ['line', {x1: '21', x2: '15', y1: '1', y2: '2'}],
    ['polyline', {points: '21 3 15 9'}],
    ['ellipse', {cx: '19', cy: '6', rx: '2', ry: '1'}],
    ['path', {d: 'M 21 4 H 15 V 10 l -2 1 -3 4 C 23 2 21 4 19 6 A 2 3 -30 1 1 17 8 m -1 1'}],
  ]);
});

test('an unknown modifier is refused', () => {
  const run = generate(['mark:bold']);
  expect(run.status).not.toBe(0);
  expect(run.stderr).toMatch(/unknown modifier in mark:bold/);
});

test('a wedge entry lays over the ring the share a watch step leaves, cleared clockwise from 12', () => {
  const icons = generated([
    'circle:wedge-5',
    'circle:wedge-50',
    'circle:wedge-55',
    'circle:wedge-95',
  ]);
  const ring = NODES.circle[0];
  const wedge = (d: string) => [ring, ['path', {d, ...fill}]];
  expect(icons['circle-wedge-5']).toEqual(wedge('M12 12 L15.09 2.489 A10 10 0 1 1 12 2 Z'));
  expect(icons['circle-wedge-50']).toEqual(wedge('M12 12 L12 22 A10 10 0 0 1 12 2 Z'));
  expect(icons['circle-wedge-55']).toEqual(wedge('M12 12 L8.91 21.511 A10 10 0 0 1 12 2 Z'));
  expect(icons['circle-wedge-95']).toEqual(wedge('M12 12 L8.91 2.489 A10 10 0 0 1 12 2 Z'));
});

test('a wedge is 1 to 99 and lies over a circle', () => {
  for (const [spec, error] of [
    ['circle:wedge-0', /circle:wedge-0: a wedge is 1 to 99/],
    ['circle:wedge-100', /circle:wedge-100: a wedge is 1 to 99/],
    ['lines:wedge-5', /lines:wedge-5: a wedge needs a circle/],
  ] as const) {
    const run = generate([spec]);
    expect(run.status).not.toBe(0);
    expect(run.stderr).toMatch(error);
  }
});
