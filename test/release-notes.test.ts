// scripts/release-notes.sh and the version scripts/cut-release.sh reads, in a
// throwaway repository.
import {execFileSync, spawnSync} from 'node:child_process';
import {copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vega-release-'));
  mkdirSync(join(dir, 'scripts'));
  for (const script of ['release-notes.sh', 'cut-release.sh']) {
    copyFileSync(join(__dirname, '../scripts', script), join(dir, 'scripts', script));
  }
  git('init', '--quiet');
});
afterEach(() => rmSync(dir, {recursive: true, force: true}));

const git = (...args: string[]) =>
  execFileSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args],
    {cwd: dir},
  );
const run = (script: string, ...args: string[]) =>
  spawnSync('bash', [join(dir, 'scripts', script), ...args], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 30000,
  });
const changelog = (entries: unknown) =>
  writeFileSync(join(dir, 'changelog-vega.json'), JSON.stringify(entries));
const commit = (tag: string) => {
  git('add', '.');
  git('commit', '--quiet', '--allow-empty', '-m', tag);
  git('tag', tag);
};

test('release notes list every change at the first tag', () => {
  changelog([{date: '2026-01-01', changes: ['a', 'b']}]);
  commit('v0.1.1');
  expect(run('release-notes.sh', 'v0.1.1').stdout).toBe('- a\n- b\n');
});

test('release notes list only what the changelog gained since the last tag', () => {
  changelog([{date: '2026-01-01', changes: ['a']}]);
  writeFileSync(
    join(dir, 'changelog-roku.json'),
    JSON.stringify([{date: '2026-01-01', changes: ['other']}]),
  );
  commit('v0.1.1');
  changelog([
    {date: '2026-01-02', changes: ['b', 'c']},
    {date: '2026-01-01', changes: ['a']},
  ]);
  commit('v0.1.2');
  expect(run('release-notes.sh', 'v0.1.2').stdout).toBe('- b\n- c\n\nSince v0.1.1.\n');
  commit('v0.1.3');
  expect(run('release-notes.sh', 'v0.1.3').stdout).toBe(
    'No user-facing changes.\n\nSince v0.1.2.\n',
  );
});

test('release notes do not list a reworded change again', () => {
  changelog([{date: '2026-01-01', changes: ['a', 'b']}]);
  commit('v0.1.1');
  changelog([
    {date: '2026-01-02', changes: ['c']},
    {date: '2026-01-01', changes: ['d', 'A', 'B']},
  ]);
  commit('v0.1.2');
  expect(run('release-notes.sh', 'v0.1.2').stdout).toBe('- c\n- d\n\nSince v0.1.1.\n');
});

test("a tag must be M.m from manifest.toml's version and the commit count", () => {
  writeFileSync(
    join(dir, 'manifest.toml'),
    '[package]\nversion = "2.7.0"\n\n[os.version]\nmin = "2.0"\n',
  );
  commit('a');
  commit('b');
  expect(run('cut-release.sh', '--check', 'v2.7.2').status).toBe(0);
  const wrong = run('cut-release.sh', '--check', 'v2.7.1');
  expect(wrong.status).not.toBe(0);
  expect(wrong.stderr).toMatch(/manifest.toml says 2\.7\.2/);
});

test('a manifest.toml version that is not M.m.0 is refused', () => {
  writeFileSync(join(dir, 'manifest.toml'), '[package]\nversion = "2.7.3"\n');
  commit('a');
  const r = run('cut-release.sh', '--check', 'v2.7.1');
  expect(r.status).not.toBe(0);
  expect(r.stderr).toMatch(/states no version/);
});
