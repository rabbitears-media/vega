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
  tree(['house', 'tv'], ['house', 'tv'], "<Icon name='lucide:house' />");
  expect(check().status).toBe(0);
  expect(check('--unused').stderr).toMatch(/named nowhere in src\/: tv$/m);
});

test('the check fails on an unlisted name and on a stale module', () => {
  tree(['house'], ['house'], "<Icon name='lucide:bell' />");
  expect(check().stderr).toMatch(/named in src\/ but not listed .*: bell$/m);
  tree(['house', 'tv'], ['house', 'wrench'], "<Icon name='lucide:house' />");
  const stale = check();
  expect(stale.status).toBe(1);
  expect(stale.stderr).toMatch(/listed .* but not generated; run make icons: tv$/m);
  expect(stale.stderr).toMatch(/generated but not listed .*; run make icons: wrench$/m);
});
