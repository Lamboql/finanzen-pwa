import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildModel } from '../js/parse.js';
import { einzahlungenSeit, kontrolliere, leseAlter, leseRegionen, zahltage } from '../js/kontrolle.js';

const utc = (j, m, t) => Date.UTC(j, m - 1, t);
const tag = (j, m, t) => utc(j, m, t) / 86400000 + 25569;
const ort = (j, m, t) => new Date(j, m - 1, t, 12).getTime();
const kauf = (ts, x = {}) => ({ ts, kuerzel: 'X:A', anlage: 'A', betrag: 100, kurs: 10, stueck: 10, ...x });

test('Zahltage: erst nach dem Vormonatswert, einschließlich heute', () => {
  const von = utc(2026, 12, 31) + 80000000;
  assert.deepEqual(zahltage(von, ort(2027, 1, 3), 4), []);
  assert.deepEqual(zahltage(von, ort(2027, 1, 4), 4), [utc(2027, 1, 4)]);
  assert.deepEqual(zahltage(von, ort(2027, 2, 1), 1), [utc(2027, 1, 1), utc(2027, 2, 1)]);
});

test('Einzahlungen: Käufe, Altersvorsorge und Bausparen mit Gebühr im Januar', () => {
  const daten = {
    kaeufe: [kauf(utc(2026, 12, 1)), kauf(utc(2027, 1, 1)), kauf(utc(2027, 1, 1), { stueck: 0, kurs: 0 }), kauf(utc(2027, 1, 2), { betrag: 0, stueck: -2 })],
    alter: [{ rate: 50, zahltag: 1 }], bauspar: [{ rate: 40, gebuehr: 15, zahltag: 4 }], p2pSumme: 1200, bausparSumme: 5325,
  };
  const vor = { ts: utc(2026, 12, 31) + 80000000, gesamt: 1 };
  assert.equal(einzahlungenSeit(vor, daten, ort(2027, 1, 10)), 100 - 20 + 50 + 25);
  // Mit Teilsummen zählen auch Einmalzahlungen und P2P-Änderungen.
  assert.equal(einzahlungenSeit({ ...vor, p2p: 1000, bauspar: 5000 }, daten, ort(2027, 1, 10)), 130 + 325 + 200);
});

const basis = { kaufplan: [], raten: [], kaeufe: [], alter: [], bauspar: [], regionen: [], ersterKaufmonat: '2027-01' };

test('Kontrolle: fehlender Kauf ab dem 3., nicht vor dem ersten Kaufmonat', () => {
  const b = { ...basis, kaufplan: [{ name: 'A', kuerzel: 'X:A', rateBis: null }, { name: 'B', kuerzel: 'X:A', rateBis: null }, { name: 'C', kuerzel: 'X:C', rateBis: utc(2026, 12, 31) }] };
  assert.equal(kontrolliere(b, ort(2026, 12, 29)).length, 0);
  assert.equal(kontrolliere(b, ort(2027, 1, 2)).length, 0);
  assert.equal(kontrolliere(b, ort(2027, 1, 3)).length, 2);
  const eins = kontrolliere({ ...b, kaeufe: [kauf(utc(2027, 1, 1))] }, ort(2027, 1, 3));
  assert.equal(eins.length, 1);
  assert.match(eins[0], /^B: .*Januar 2027/);
  assert.equal(kontrolliere({ ...b, kaeufe: null }, ort(2027, 1, 3)).length, 0);
});

test('Kontrolle: Kurs fehlt, Stände veraltet, Rate endet, Länderanteile alt', () => {
  const offen = { ...basis, kaeufe: [kauf(utc(2027, 1, 1), { stueck: 0, kurs: 0 })] };
  assert.equal(kontrolliere(offen, ort(2027, 1, 8)).length, 0);
  assert.equal(kontrolliere(offen, ort(2027, 1, 9)).length, 1);
  // Von Hand auf 0 gesetzter Kauf (Kurs vorhanden) ist Absicht.
  assert.equal(kontrolliere({ ...basis, kaeufe: [kauf(utc(2027, 1, 1), { stueck: 0 })] }, ort(2027, 1, 20)).length, 0);
  const stand = { ...basis, bauspar: [{ name: 'V', stichtag: utc(2026, 1, 1) }] };
  assert.equal(kontrolliere(stand, ort(2027, 1, 1)).length, 0);
  assert.equal(kontrolliere(stand, ort(2027, 1, 2)).length, 1);
  const rate = { ...basis, raten: [{ name: 'R', monatsrate: 10, rateBis: utc(2027, 12, 31) }] };
  assert.equal(kontrolliere(rate, ort(2027, 11, 29)).length, 0);
  assert.match(kontrolliere(rate, ort(2027, 11, 30))[0], /endet am 31.12.2027/);
  assert.match(kontrolliere(rate, ort(2028, 1, 1))[0], /beendet/);
  const reg = { ...basis, regionen: leseRegionen([['X:A', 1, 0, 0, 0, tag(2026, 12, 1), 'https://x'], ['X:B', 1, 0, 0, 0, '', '']]) };
  assert.equal(kontrolliere(reg, ort(2026, 12, 31)).length, 0);
  assert.match(kontrolliere(reg, ort(2027, 1, 1))[0], /X:A\.$/);
  assert.deepEqual(leseAlter([['Alt', 5, tag(2026, 12, 23), 50, 1], []]), [{ name: 'Alt', stichtag: utc(2026, 12, 23), rate: 50, zahltag: 1 }]);
});

test('Kaufplan: jede Zeile mit Kürzel und Rate, auch AVD, ohne Kaufbetrag 0', () => {
  const zeilen = readFileSync(new URL('./fixtures/sheet.csv', import.meta.url), 'utf8').split('\n');
  const kopf = zeilen.findIndex((z) => z.includes('WKN Nummer'));
  const spalten = zeilen[kopf].split('WKN Nummer')[0].split(',').length;
  const csv = zeilen.map((z, i) => {
    if (i === kopf) return `${z.trimEnd()},Kürzel,Kaufbetrag`;
    if (!/AVD Eigenanteil \+ Staat/.test(z)) return z;
    const teile = z.trimEnd().split(',');
    while (teile.length < spalten) teile.push('');
    return [...teile.slice(0, spalten), 'X:AVD', '50'].join(',');
  }).join('\n');
  assert.deepEqual(buildModel(csv).kaufplan.map((k) => k.kuerzel), ['X:AVD']);
  assert.equal(buildModel(csv.replace('X:AVD,50', 'X:AVD,0')).kaufplan.length, 0);
});
