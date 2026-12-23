import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, valuesToCsv, buildModel } from '../js/parse.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(join(here, 'fixtures', 'sheet.csv'), 'utf8');

test('valuesToCsv ist umkehrbar mit parseCsv', () => {
  const werte = [['a', 'b,c'], ['"x"', 'zeile\nzwei'], ['', '12.345,60']];
  assert.deepEqual(parseCsv(valuesToCsv(werte)), werte);
});

test('valuesToCsv ergibt dasselbe Modell wie der Fixture-CSV', () => {
  const zeilen = parseCsv(fixture);
  const aus = buildModel(valuesToCsv(zeilen));
  const direkt = buildModel(fixture);
  assert.equal(aus.gesamt, direkt.gesamt);
  assert.deepEqual(aus.bausparen, direkt.bausparen);
});
