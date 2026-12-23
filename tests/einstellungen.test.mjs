import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mitStandard, neuerer, sheetIdAus, zellAdresse, zellName, STANDARD } from '../js/einstellungen.js';
import { formularHtml, leseFormular } from '../js/einstellungen-ansicht.js';
import { buildModel } from '../js/parse.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(join(here, 'fixtures', 'sheet.csv'), 'utf8');

// Eingaben so, wie das Formular sie aus seinen eigenen Vorgabewerten liefern würde.
function eingaben(e = mitStandard()) {
  const html = formularHtml(e);
  const felder = new Map();
  for (const m of html.matchAll(/<input name="([^"]*)" value="([^"]*)"/g)) felder.set(m[1], m[2].replace(/&amp;/g, '&'));
  return felder;
}

test('sheetIdAus akzeptiert Link oder ID, sonst null', () => {
  const id = 'abcDEF_123-456789012345';
  assert.equal(sheetIdAus(`https://docs.google.com/spreadsheets/d/${id}/edit?gid=0#gid=0`), id);
  assert.equal(sheetIdAus(id), id);
  assert.equal(sheetIdAus('https://example.org/spreadsheets/d/x'), null);
  assert.equal(sheetIdAus('kurz'), null);
});

test('zellAdresse liest Spalte und Zeile', () => {
  assert.deepEqual(zellAdresse('A1'), { r: 0, c: 0 });
  assert.deepEqual(zellAdresse('l3'), { r: 2, c: 11 });
  assert.deepEqual(zellAdresse('AA10'), { r: 9, c: 26 });
  assert.equal(zellAdresse('3L'), null);
  assert.equal(zellAdresse(''), null);
});

test('unverändertes Formular ergibt wieder die Standardwerte', () => {
  const f = eingaben();
  const { werte, fehler } = leseFormular((n) => f.get(n));
  assert.equal(fehler, undefined);
  assert.deepEqual(mitStandard(werte), mitStandard());
  assert.equal(werte.sheetId, STANDARD.sheetId);
});

test('Formular meldet falschen Link, falsche Zelle und fehlende Rate', () => {
  const f = eingaben();
  f.set('sheet', 'irgendwas');
  f.set('v200.zelle.mindest', 'K-3');
  f.set('prognoseRate', '0');
  const { fehler } = leseFormular((n) => f.get(n));
  assert.equal(fehler.length, 3);
});

test('geänderter Zeilenname im Sheet lässt sich einstellen', () => {
  const sheet = fixture.replace('Bausparvertrag M&J,100', 'Sparen Haus,100');
  const e = mitStandard({ vertraege: [{ k: 100, zeile: 'Für 100k', budget: 'Sparen Haus', zellen: {} }] });
  const b = buildModel(sheet, e).bausparen.find((x) => x.bausparsumme === 100000);
  assert.equal(b.monatsrate, 100);
  assert.equal(b.kurzname, 'Sparen Haus');
});

test('feste Zelle hat Vorrang vor der Suche über Texte', () => {
  // Zeile 3 (Für 200k), Spalte L (aktueller Stand) → auf H3 (Gesamtbetrag) umlenken.
  const e = mitStandard({ vertraege: [{ k: 200, zeile: 'Für 200k', budget: 'Bausparvertrag M', zellen: { aktuell: 'H3' } }] });
  const b = buildModel(fixture, e).bausparen.find((x) => x.bausparsumme === 200000);
  assert.equal(b.aktuellerStand, 20000);
});

test('neuerer Stand gewinnt', () => {
  const a = { ts: 1, werte: {} };
  const b = { ts: 2, werte: {} };
  assert.equal(neuerer(a, b), b);
  assert.equal(neuerer(b, a), b);
  assert.equal(neuerer(null, a), a);
  assert.equal(neuerer(a, null), a);
});

test('zellName ist die Umkehrung von zellAdresse', () => {
  for (const z of ['A1', 'L3', 'Z9', 'AA10', 'AZ2', 'BA7']) {
    const { r, c } = zellAdresse(z);
    assert.equal(zellName(r, c), z);
  }
});
