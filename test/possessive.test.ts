// possessive against every case of the server's fixture, which every client reads alike.
import fs from 'node:fs';
import path from 'node:path';
import {possessive} from '../src/ui/possessive';

const {cases}: {cases: {case: string; name: string; possessive: string}[]} = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'resources', 'possessive.json'), 'utf8'),
);

test('the fixture has cases', () => {
  expect(cases.length).toBeGreaterThan(0);
});

test.each(cases)('$case', ({name, possessive: expected}) => {
  expect(possessive(name)).toBe(expected);
});
