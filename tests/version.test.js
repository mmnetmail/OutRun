import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
test('o número de versão é o mesmo em todo o lado', () => {
  const v = String(JSON.parse(read('version.json')).version);
  assert.equal(read('index.html').match(/name="version" content="(\d+)"/)[1], v);
  for (const f of ['index.html', 'app.js', 'routing.js', 'manifest.webmanifest']) for (const m of read(f).matchAll(/\?v=(\d+)/g)) assert.equal(m[1], v, f);
});
