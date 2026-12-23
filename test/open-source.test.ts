// open-source.sh writes the production packages of a tree: sorted, one entry each,
// with the license id and the full license text, and nothing from devDependencies.
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

// The license tool reads every package of a tree, and a network disk makes that slow.
jest.setTimeout(120000);

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'open-source-'));
});
afterEach(() => rmSync(dir, {recursive: true, force: true}));

const put = (path: string, json: object) => {
  mkdirSync(join(dir, path), {recursive: true});
  writeFileSync(join(dir, path, 'package.json'), JSON.stringify(json));
};

function project() {
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      name: 'app',
      private: true,
      version: '1.0.0',
      dependencies: {zeta: '2.0.0', alpha: '1.1.0'},
      devDependencies: {tooling: '9.0.0'},
    }),
  );
  put('node_modules/zeta', {name: 'zeta', version: '2.0.0', license: 'Apache-2.0'});
  writeFileSync(join(dir, 'node_modules/zeta/LICENSE'), 'Apache License\nVersion 2.0\n');
  put('node_modules/alpha', {name: 'alpha', version: '1.1.0', license: 'MIT'});
  writeFileSync(join(dir, 'node_modules/alpha/LICENSE.md'), 'MIT License\n\nCopyright (c) Alpha\n');
  put('node_modules/tooling', {name: 'tooling', version: '9.0.0', license: 'MIT'});
  writeFileSync(join(dir, 'node_modules/tooling/LICENSE'), 'MIT dev\n');
}

test('lists the production packages by name with their license and text, and adds Lucide', () => {
  project();
  const out = join(dir, 'open-source.json');
  execFileSync('scripts/open-source.sh', [dir, out], {stdio: 'pipe'});
  const list = JSON.parse(readFileSync(out, 'utf8'));
  expect(list.map((p: {name: string}) => p.name)).toEqual(['alpha', 'Lucide', 'zeta']);
  expect(list[0]).toEqual({
    name: 'alpha',
    version: '1.1.0',
    license: 'MIT',
    text: 'MIT License\n\nCopyright (c) Alpha',
  });
  expect(list[2]).toMatchObject({license: 'Apache-2.0', text: 'Apache License\nVersion 2.0'});
  expect(list[1]).toMatchObject({license: 'ISC'});
  expect(list[1].text).toContain('ISC License');
  expect(JSON.stringify(list)).not.toContain('tooling');
});

test('gives a package with no license file, or only a README, no text, and joins versions alike', () => {
  project();
  rmSync(join(dir, 'node_modules/alpha/LICENSE.md'));
  writeFileSync(join(dir, 'node_modules/alpha/README.md'), '# alpha\n\nLong marketing prose.\n');
  put('node_modules/zeta/node_modules/beta', {name: 'beta', version: '1.0.0', license: 'MIT*'});
  put('node_modules/beta', {name: 'beta', version: '2.0.0', license: 'MIT*'});
  writeFileSync(join(dir, 'node_modules/beta/LICENSE'), 'MIT\n');
  writeFileSync(join(dir, 'node_modules/zeta/node_modules/beta/LICENSE'), 'MIT\n');
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      name: 'app',
      private: true,
      dependencies: {zeta: '2.0.0', alpha: '1.1.0', beta: '2.0.0'},
    }),
  );
  writeFileSync(
    join(dir, 'node_modules/zeta/package.json'),
    JSON.stringify({
      name: 'zeta',
      version: '2.0.0',
      license: 'Apache-2.0',
      dependencies: {beta: '1.0.0'},
    }),
  );
  const out = join(dir, 'open-source.json');
  execFileSync('scripts/open-source.sh', [dir, out], {stdio: 'pipe'});
  const list = JSON.parse(readFileSync(out, 'utf8'));
  expect(list.find((p: {name: string}) => p.name === 'alpha')).toMatchObject({text: ''});
  // One license and text for both versions, and the tool's guess mark dropped.
  expect(list.find((p: {name: string}) => p.name === 'beta')).toEqual({
    name: 'beta',
    version: '1.0.0, 2.0.0',
    license: 'MIT',
    text: 'MIT',
  });
});
