// Vega refuses a binding to any service manifest.toml does not want: without
// the input method service, focusing a text field shows no keyboard.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

test('manifest.toml wants the input method service, which shows the keyboard', () => {
  const manifest = readFileSync(join(__dirname, '../manifest.toml'), 'utf8');
  expect(manifest).toMatch(/^\[\[wants\.service\]\]\nid = "com\.amazon\.inputmethod\.service"$/m);
});
