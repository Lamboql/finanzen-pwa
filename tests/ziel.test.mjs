import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fehlendeZiele, leseZiel, mitRest, naechsteRate, rateIn, sparplanVerlauf, vergleicheZiel, zielBetraege, zielSumme, zielVollstaendig } from '../js/ziel.js';
import { mitStandard } from '../js/einstellungen.js';

const nah = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} statt ${b}`);
const verteilung = { usa: 500, em: 100, europa: 200, rest: 100, p2p: 100, aktien: 0 };
const etf = (name, monatsrate, usa, em, europa) => ({ name, monatsrate, usa, em, europa, rest: 1 - usa - em - europa });
const ziel = { usa: 0.4, em: 0.2, europa: 0.2, p2p: 0.1, aktien: 0 };

test('Vergleich: Basis Regionen und P2P, Abweichungen summieren sich zu 0', () => {
  const { basis, zeilen } = vergleicheZiel(verteilung, ziel);
  assert.equal(basis, 1000);
  const z = Object.fromEntries(zeilen.map((x) => [x.k, x]));
  nah(z.usa.betrag, 100); nah(z.em.betrag, -100);
  nah(z.p2p.ist, 0.1); nah(z.p2p.abweichung, 0); nah(z.rest.soll, 0.1);
  nah(zeilen.reduce((s, x) => s + x.betrag, 0), 0);
});

test('nächste Rate: Anlage mit dem kleinsten Abstand, auch P2P; Einzelaktien sind fest', () => {
  // Bestand wie oben: USA 500, EM 100, Europa 200, Rest 100, P2P 100, Aktien 0
  const bestand = { name: 'Bestand', monatsrate: 0, kapital: 900, usa: 5 / 9, em: 1 / 9, europa: 2 / 9, rest: 1 / 9 };
  const welt = { ...etf('Welt', 100, 0.7, 0, 0.2), kapital: 0 };
  const em = { ...etf('EM', 0, 0, 1, 0), kapital: 0 };
  const m = { etfs: [bestand, welt, em], p2p: [{ name: 'P2P-Plattform', monatsrate: 0, kapital: 100 }], aktien: [{ name: 'Aktie', monatsrate: 0, kapital: 0 }] };
  const n = naechsteRate(m, ziel);
  assert.equal(n.rate, 100);
  assert.equal(n.bester.name, 'EM');
  assert.equal(n.jetzigerPasst, false);
  assert.equal(naechsteRate(m, { ...ziel, em: 0.1, p2p: 0.2 }).bester.name, 'P2P-Plattform');
  // Feste Aktienrate: nicht wählbar, nicht Teil der freien Rate, aber eingerechnet.
  const mitAktie = { ...m, aktien: [{ name: 'Aktie', monatsrate: 50, kapital: 0 }] };
  const f = naechsteRate(mitAktie, { ...ziel, em: 0.1, aktien: 0.1 });
  assert.equal(f.rate, 100); assert.equal(f.fest, 50);
  assert.notEqual(f.bester.name, 'Aktie');
  assert.equal(naechsteRate({ ...mitAktie, etfs: [bestand, em] }, ziel), null);
  assert.equal(naechsteRate({ ...m, etfs: [bestand, { ...welt, monatsrate: 0 }, { ...em, monatsrate: 100 }] }, ziel).jetzigerPasst, true);
  assert.equal(naechsteRate({ ...m, etfs: [bestand, em] }, ziel), null);
});

test('Eingabe: sechs Felder, Fehler bei leer, Text und über 100 %', () => {
  const w = (usa, em, europa, p2p, rest, aktien = '0') => (k) => ({ usa, em, europa, p2p, rest, aktien })[k];
  const { ziel: z } = leseZiel(w('50', '12,5', '20 %', '5', '10'));
  nah(z.usa, 0.5); nah(z.em, 0.125); nah(z.europa, 0.2); nah(z.p2p, 0.05); nah(z.rest, 0.1);
  assert.ok(leseZiel(w('50', '15', '20', '5', '10')).ziel);
  assert.ok(leseZiel(w('33,3', '33,3', '33,3', '0,1', '0')).ziel);
  assert.equal(leseZiel(w('50', '15', '20', '5', '10,1')).fehler.length, 1);
  assert.equal(leseZiel(w('50', '15', '20', '5', '10', '1')).fehler.length, 1);
  assert.equal(leseZiel(w('', 'x', '-1', '5', '8')).fehler.length, 3);
  assert.deepEqual(zielSumme(w('50', '', 'x', '60', '0')), { summe: 110, zuViel: true });
  assert.equal(zielSumme(w('50', '', '', '', '')).zuViel, false);
});

test('Rest: eigener Wert gilt, alte Ziele ohne Rest werden bis 100 % ergänzt', () => {
  nah(mitRest(ziel).rest, 0.1);
  nah(mitRest({ ...ziel, rest: 0.05 }).rest, 0.05);
});

test('Ziel in den Einstellungen: Standard null, altes Ziel ohne P2P ist unvollständig', () => {
  assert.equal(mitStandard().ziel, null);
  assert.deepEqual(mitStandard({ ziel }).ziel, ziel);
  assert.equal(zielVollstaendig(ziel), true);
  assert.equal(zielVollstaendig({ usa: 0.5, em: 0.2, europa: 0.2 }), false);
  assert.equal(zielVollstaendig(null), false);
  assert.deepEqual(fehlendeZiele({ usa: 0.5, em: 0.2, europa: 0.2, p2p: 0.05 }), ['Einzelaktien']);
});

test('Beträge: ETFs, P2P und Einzelaktien', () => {
  const b = zielBetraege({ etfs: [{ ...etf('A', 0, 0.5, 0.1, 0.2), kapital: 1000 }, { ...etf('B', 0, 0, 1, 0), kapital: 500 }], p2p: [{ kapital: 300 }], aktien: [{ kapital: 70 }] });
  nah(b.usa, 500); nah(b.em, 600); nah(b.europa, 200); nah(b.rest, 200); nah(b.p2p, 300); nah(b.aktien, 70);
});

test('Sparrate endet nach dem Datum "Sparrate bis"', () => {
  const x = { monatsrate: 100, rateBis: Date.UTC(2027, 11, 31) };
  const jetzt = new Date(2026, 11, 23).getTime();
  assert.deepEqual([1, 12, 13].map((n) => rateIn(x, jetzt, n)), [100, 100, 0]);
  assert.equal(rateIn({ monatsrate: 100 }, jetzt, 500), 100);
});

test('Sparplan: Dauer, Verlassen und nicht erreichbares Ziel', () => {
  const jetzt = new Date(2026, 11, 23).getTime();
  const nur = (k) => ({ usa: 0, em: 0, europa: 0, rest: 0, [k]: 1 });
  const m = { etfs: [{ kapital: 900, monatsrate: 0, ...nur('usa') }, { kapital: 0, monatsrate: 100, ...nur('em') }], p2p: [{ kapital: 100, monatsrate: 0 }], aktien: [] };
  // Nach 10 Monaten: USA 45 %, EM 50 %, P2P 5 %
  const z = { usa: 0.45, em: 0.5, europa: 0, p2p: 0.05, aktien: 0, rest: 0 };
  const v = sparplanVerlauf(m, z, jetzt);
  nah(v.anteile[10].em, 0.5); nah(v.anteile[0].usa, 0.9);
  assert.equal(v.erreicht, 10);
  assert.equal(v.verlassen, 11);
  assert.equal(sparplanVerlauf(m, { ...z, usa: 0.9, em: 0, p2p: 0.1 }, jetzt).erreicht, 0);
  assert.equal(sparplanVerlauf(m, { ...z, em: 0.2, europa: 0.3 }, jetzt).erreicht, null);
});
