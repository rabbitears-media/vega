// The lint rule that refuses a possessive formed anywhere in src/ but possessive().
import {ESLint} from 'eslint';
import path from 'node:path';

const eslint = new ESLint({cwd: path.join(__dirname, '..')});

// The no-restricted-syntax findings for code linted as the file at path. Type-aware parsing reads
// the project's files, so the path is one that exists; its own text is not what is linted.
const findings = async (code: string, at = 'src/ui/screens/WhoScreen.tsx') =>
  (await eslint.lintText(code, {filePath: at}))[0].messages.filter(
    (m) => m.ruleId === 'no-restricted-syntax',
  ).length;

// Each lint can take seconds to load the TypeScript parser and program on a busy machine.
jest.setTimeout(120_000);

test.each([
  ['a template', 'export const t = (name: string) => `${name}’s household`;'],
  [
    'a template with an ASCII apostrophe',
    "export const t = (name: string) => `${name}'s household`;",
  ],
  ['JSX text', 'export const T = ({name}: {name: string}) => <>Enter {name}’s PIN</>;'],
  [
    'JSX text on the next line',
    'export const T = ({name}: {name: string}) => (\n  <>\n    Enter {name}\n    ’s PIN\n  </>\n);',
  ],
  ['a concatenation', "export const t = (name: string) => name + '’s household';"],
])('%s fails lint in src/ and passes in test/', async (_, code) => {
  expect(await findings(code)).toBe(1);
  expect(await findings(code, 'test/who-screen.test.tsx')).toBe(0);
});

test('possessive() and words of their own pass lint', async () => {
  expect(
    await findings(
      "import {possessive} from '../possessive';\n" +
        'export const t = (name: string) => `${possessive(name)} household, Who’s watching`;',
    ),
  ).toBe(0);
});
