import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bausparZufluss, haltefristen, leseBausparDaten, leseKaeufe, lesePrognose, monateBisMindest, vermoegensPrognose } from '../js/prognose.js';
import { buildModel, valuesToCsv } from '../js/parse.js';

const nah = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} statt ${b}`);
const tag = (j, m, t) => Date.UTC(j, m - 1, t) / 86400000 + 25569;
const ort = (j, m, t) => new Date(j, m - 1, t, 12).getTime();

test('Haltefrist: jeder Kauf einzeln, Verkäufe mindern die freien Anteile', () => {
  const k = leseKaeufe([[tag(2027, 2, 1), 'X:C', 'A', 100, 50, 2], [tag(2027, 1, 1), 'X:C', 'A', 100, 25, 4], [tag(2027, 3, 1), 'X:C', 'A', 100, '#N/A', 0], [tag(2027, 1, 1), 'X:B', 'B', 1, 1, 9], [], ['x']]);
  assert.equal(k.length, 4);
  assert.equal(k.at(-1).stueck, 0); // Kurs fehlt noch
  const vor = haltefristen(k, 'X:C', 2, Date.UTC(2028, 11, 31));
  assert.deepEqual([vor.gesamt, vor.gesperrt, vor.frei], [6, 6, 0]);
  assert.deepEqual(vor.sperren.map((s) => s.freiAb), [Date.UTC(2029, 0, 1), Date.UTC(2029, 1, 1)]);
  const h = haltefristen([...k, { ts: Date.UTC(2029, 0, 10), kuerzel: 'X:C', stueck: -1 }], 'X:C', 2, Date.UTC(2029, 0, 15));
  assert.deepEqual([h.gesamt, h.gesperrt, h.frei], [5, 2, 3]);
  assert.equal(haltefristen([], 'X:C', 2).gesamt, 0);
});

test('Bausparen: Gebühr nur im Januar, laufender Monat nur vor dem Zahltag', () => {
  const daten = leseBausparDaten([['Für 100k', 1000, 1, 100, 15, 1000, 4], ['', 1], ['Für 200k', 1, 1, 1, '', 1]]);
  assert.deepEqual(daten, { 'Für 100k': { rate: 100, gebuehr: 15, zahltag: 4, stichtag: Date.UTC(1899, 11, 31) }, 'Für 200k': { rate: 1, gebuehr: 0, zahltag: 0, stichtag: Date.UTC(1899, 11, 31) } });
  const d = daten['Für 100k'];
  const dez = ort(2026, 12, 23);
  assert.deepEqual([0, 1, 2, 13].map((n) => bausparZufluss(100, d, dez, n)), [0, 85, 100, 85]);
  assert.equal(bausparZufluss(100, d, ort(2026, 12, 3), 0), 100);
  assert.equal(bausparZufluss(100, d, ort(2026, 12, 4), 0), 0);
  assert.equal(monateBisMindest(1000, 1200, 100, d, dez), 3); // 85 + 100 + 100
  assert.equal(monateBisMindest(1000, 1200, 100, undefined, dez), 2); // ohne Zusatzblatt wie früher
  assert.equal(monateBisMindest(1200, 1200, 100, d, dez), -1);
  assert.equal(monateBisMindest(0, 100, 1, { gebuehr: 15 }, dez), null);
});

test('Vermögensprognose: ohne Rendite nur Raten, mit Rendite Zinseszins', () => {
  const jetzt = ort(2026, 12, 23);
  const m = {
    etfs: [{ kapital: 1000, monatsrate: 100 }], altersvorsorge: [{ kapital: 500, monatsrate: 0 }], p2p: [{ kapital: 100, monatsrate: 0 }],
    aktien: [{ kapital: 0, monatsrate: 10, rateBis: Date.UTC(2027, 11, 31) }],
  };
  const bauspar = [{ stand: 1000, mindest: 1300, rate: 100, daten: { gebuehr: 15, zahltag: 4 } }];
  const null0 = { wertpapiere: 0, p2p: 0, bausparen: 0, inflation: 0 };
  const [heute, fuenf] = vermoegensPrognose(m, bauspar, null0, jetzt, [0, 5]);
  assert.equal(heute.gesamt, 2600); assert.equal(heute.eingezahlt, 2600);
  assert.deepEqual([fuenf.etfs, fuenf.aktien, fuenf.alter, fuenf.p2p, fuenf.bauspar], [7000, 120, 500, 100, 1385]);
  nah(fuenf.eingezahlt, fuenf.gesamt);
  const [r] = vermoegensPrognose({ ...m, etfs: [{ kapital: 1000, monatsrate: 0 }] }, [], { ...null0, wertpapiere: 0.05, inflation: 0.05 }, jetzt, [10]);
  nah(r.etfs, 1000 * 1.05 ** 10); nah(r.kaufkraft, r.gesamt / 1.05 ** 10);
});

test('Prognose-Annahmen: Komma, Prozentzeichen und Grenzen', () => {
  const w = (o) => (k) => ({ wertpapiere: '5', p2p: '4', bausparen: '0', inflation: '2', ...o })[k];
  const { prognose } = lesePrognose(w({ wertpapiere: '6,5 %', p2p: '-1' }));
  nah(prognose.wertpapiere, 0.065); nah(prognose.p2p, -0.01);
  assert.equal(lesePrognose(w({ wertpapiere: '', p2p: '21', bausparen: 'x' })).fehler.length, 3);
});

test('Sheet: Haltefrist und Kürzel einer Einzelaktie, Spalte darf fehlen', () => {
  const kopf = ['Geldanlagen monatlich', 'Geldbetrag', 'Kapital', 'Amerika', 'Schwellenländer', 'Europa', 'Rest', 'Kürzel', 'WKN Nummer'];
  const zeile = ['Beispiel Aktie', '10', '100', '0', '0', '1', '0', 'X:C', '123456'];
  const lies = (k, z) => buildModel(valuesToCsv([[...kopf, ...k], [...zeile, ...z]])).aktien[0];
  assert.deepEqual([lies(['Haltefrist Jahre'], ['2']).haltefrist, lies(['Haltefrist Jahre'], ['2']).kuerzel], [2, 'X:C']);
  assert.equal(lies(['Haltefrist Jahre'], ['']).haltefrist, null);
  assert.equal(lies([], []).haltefrist, null);
});

test('Service Worker enthält alle Module', () => {
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
  for (const [, datei] of app.matchAll(/from '\.\/(.+?)'/g)) assert.ok(sw.includes(`./js/${datei}`), datei);
  assert.equal(sw.match(/finanzen-v(\d+)/)[1], app.match(/APP_VERSION = (\d+)/)[1]);
});
