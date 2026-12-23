// scripts/lucide-check.sh in a throwaway tree holding a list, its generated module and code.
import {spawnSync} from 'node:child_process';
import {copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vega-lucide-'));
  mkdirSync(join(dir, 'scripts'));
  mkdirSync(join(dir, 'src/ui'), {recursive: true});
  copyFileSync(join(__dirname, '../scripts/lucide-check.sh'), join(dir, 'scripts/lucide-check.sh'));
});
afterEach(() => rmSync(dir, {recursive: true, force: true}));

const tree = (listed: string[], generated: string[], code: string) => {
  writeFileSync(
    join(dir, 'src/ui/lucide-icons.json'),
    JSON.stringify({version: '1', icons: listed}),
  );
  writeFileSync(
    join(dir, 'src/ui/lucide.ts'),
    `export const LUCIDE = {\n${generated
      .map((n) => `  '${n}': [['path', {d: 'M0 0'}]],\n`)
      .join('')}};\n`,
  );
  writeFileSync(join(dir, 'src/ui/screen.tsx'), code);
};
const check = (...args: string[]) =>
  spawnSync('bash', [join(dir, 'scripts/lucide-check.sh'), ...args], {
    encoding: 'utf8',
    timeout: 30000,
  });

test('the check passes a list its module and code agree with, and flags unused only on request', () => {
  tree(
    ['house', 'play:filled'],
    ['house', 'play-filled'],
    "<Icon name='house' icon={'play-filled'} />",
  );
  expect(check().status).toBe(0);
  tree(['house', 'tv'], ['house', 'tv'], "<Icon name='house' />");
  expect(check().status).toBe(0);
  expect(check('--unused').stderr).toMatch(/named in no quotes in src\/ or the core package: tv$/m);
});

test('an icon only the core package’s types name counts as used', () => {
  tree(['house', 'tv'], ['house', 'tv'], "<Icon name='house' />");
  mkdirSync(join(dir, 'node_modules/@rabbit-ears/core/dist'), {recursive: true});
  writeFileSync(
    join(dir, 'node_modules/@rabbit-ears/core/dist/format.d.ts'),
    'export type FormatIcon = "tv";\n',
  );
  expect(check('--unused').status).toBe(0);
});

test('the check fails on a stale module', () => {
  tree(['house', 'tv'], ['house', 'wrench'], "<Icon name='house' />");
  const stale = check();
  expect(stale.status).toBe(1);
  expect(stale.stderr).toMatch(/listed .* but not generated; run make icons: tv$/m);
  expect(stale.stderr).toMatch(/generated but not listed .*; run make icons: wrench$/m);
});

test('the check fails on a list that is unsorted or repeats an icon', () => {
  tree(['tv', 'house'], ['house', 'tv'], "<Icon name='house' />");
  expect(check().stderr).toMatch(/not sorted by generated name or repeats an icon/);
  tree(['house', 'house'], ['house'], "<Icon name='house' />");
  expect(check().stderr).toMatch(/not sorted by generated name or repeats an icon/);
  // An entry sorts by the name it generates: `play:filled` is `play-filled`, before `play-next`.
  tree(['play', 'play:filled', 'play-next'], ['play', 'play-filled', 'play-next'], '');
  expect(check().status).toBe(0);
  tree(['play', 'play-next', 'play:filled'], ['play', 'play-filled', 'play-next'], '');
  expect(check().stderr).toMatch(/not sorted by generated name or repeats an icon/);
});
