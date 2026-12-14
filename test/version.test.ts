import fs from 'node:fs';
import path from 'node:path';
import {API_VERSION} from '../src/sync/version';

test('the API version sent is the core package’s, the server release the app is built against', () => {
  const core = path.join(__dirname, '..', 'node_modules', '@rabbit-ears', 'core', 'package.json');
  expect(API_VERSION).toBe(JSON.parse(fs.readFileSync(core, 'utf8')).version);
});
