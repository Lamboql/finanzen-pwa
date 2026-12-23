import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseDe, parseCsv, buildModel, prognoseRateVon } from '../js/parse.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = readFileSync(join(here, 'fixtures', 'sheet.csv'), 'utf8');

test('parseDe liest deutsche Zahlen', () => {
  assert.equal(parseDe('12.345,60'), 12345.6);
  assert.equal(parseDe('1.234.567,89'), 1234567.89);
  assert.equal(parseDe('0,725'), 0.725);
  assert.equal(parseDe('3,5'), 3.5);
  assert.equal(parseDe('1.200'), 1200);
  assert.equal(parseDe('1200'), 1200);
  assert.equal(parseDe('-17'), -17);
  assert.equal(parseDe('\\-17'), -17);
  assert.equal(parseDe('\u221217'), -17);
  assert.equal(parseDe('54,59 %'), 0.5459);
  assert.equal(parseDe('  '), null);
  assert.equal(parseDe(''), null);
  assert.equal(parseDe(undefined), null);
  assert.ok(Number.isNaN(parseDe('1.2')));
  assert.ok(Number.isNaN(parseDe('abc')));
});

test('parseCsv behandelt Anführungszeichen und Kommas', () => {
  assert.deepEqual(parseCsv('a,"b,c","d""e"\r\nf,g,'), [
    ['a', 'b,c', 'd"e'],
    ['f', 'g', ''],
  ]);
});

test('buildModel liest Positionen aus dem Sheet-Export', () => {
  const m = buildModel(fixture);
  assert.equal(m.etfs.length, 5);
  assert.equal(m.p2p.length, 1);
  assert.equal(m.aktien.length, 1);
  assert.deepEqual(m.altersvorsorge.map((a) => a.name), ['Beispiel Altersvorsorge', 'AVD']);
  assert.equal(m.etfSumme, 53000);
  assert.equal(m.p2pSumme, 2000);
  assert.equal(m.aktienSumme, 0);
  assert.equal(m.gesamt, 55000);

  const world = m.etfs.find((e) => e.wkn === 'A0RPWH');
  assert.equal(world.kapital, 10000);
  assert.ok(Math.abs(world.rest - 0.122) < 1e-9);
  assert.equal(world.restSheet, 0.122);
});

test('buildModel berechnet Regionen gewichtet nach Kapital', () => {
  const r = buildModel(fixture).regionen;
  assert.ok(Math.abs(r.usa - 0.55915) < 1e-4);
  assert.ok(Math.abs(r.em - 0.17557) < 1e-4);
  assert.ok(Math.abs(r.europa - 0.17783) < 1e-4);
  assert.ok(Math.abs(r.rest - 0.08745) < 1e-4);
  assert.ok(Math.abs(r.usa + r.em + r.europa + r.rest - 1) < 1e-9);
});

test('buildModel liest Bausparverträge, Monatsraten aus "Geldanlagen monatlich"', () => {
  const m = buildModel(fixture);
  const [b200, b100] = m.bausparen;
  assert.equal(b200.name, 'Bausparvertrag 200k');
  assert.equal(b200.bausparsumme, 200000);
  assert.equal(b200.monatsrate, 200);
  assert.equal(b200.einmalGesamt, 20000);
  assert.equal(b200.bereitsGezahlt, 8000);
  assert.equal(b200.nochOffen, 12000);
  assert.equal(b200.mindestguthaben, 2000);
  assert.equal(b200.aktuellerStand, 600);
  assert.equal(b200.kurzname, 'Bausparvertrag M');

  assert.equal(b100.name, 'Bausparvertrag 100k');
  assert.equal(b100.monatsrate, 100);
  assert.equal(b100.einmalGesamt, 10000);
  assert.equal(b100.bereitsGezahlt, 10000);
  assert.equal(b100.nochOffen, 0);
  assert.equal(b100.mindestguthaben, 1000);
  assert.equal(b100.aktuellerStand, 300);
  assert.equal(b100.kurzname, 'Bausparvertrag M&J');

  assert.equal(m.bausparSumme, 900);
  assert.equal(m.gesamtMitBausparen, 55900);
});

test('fehlende Monatsrate eines Bausparvertrags wird gemeldet', () => {
  const m = buildModel(fixture.replace('Bausparvertrag M&J,100', 'Anderes,100'));
  assert.equal(m.bausparen[1].monatsrate, null);
  assert.ok(m.pruefungen.some((p) => !p.ok && /Monatsrate fehlt/.test(p.text)));
});

test('Prüfungen: keine Warnungen bei den korrigierten Monatsraten', () => {
  const m = buildModel(fixture);
  assert.deepEqual(m.pruefungen.filter((p) => !p.ok), []);
  const rls = m.aktien.find((a) => a.name === 'RLS Aktie');
  assert.equal(rls.monatsrate, 100);
  assert.equal(m.altersvorsorge.find((a) => a.name === 'AVD').monatsrate, 50);
});

test('Eigenanteile (Spalten A/B) lösen keine Warnung aus', () => {
  const anders = fixture.replace('Einzel Aktien Eigenanteil,300', 'Einzel Aktien Eigenanteil,999');
  assert.deepEqual(buildModel(anders).pruefungen.filter((p) => !p.ok), []);
});

test('Prüfungen: Abweichung zum Sheet-Gesamtwert wird gemeldet', () => {
  const kaputt = fixture.replace('"55.900,00"', '"55.500,00"');
  const warnungen = buildModel(kaputt).pruefungen.filter((p) => !p.ok).map((p) => p.text);
  assert.ok(warnungen.some((t) => /Gesamtwert: App .*Sheet .*Unterschied 400,00 €/.test(t)));
});

test('buildModel wirft Fehler, wenn die Positionstabelle fehlt', () => {
  assert.throws(() => buildModel('a,b\n1,2'), /WKN Nummer/);
});

test('buildModel liest optionales Stand-Datum', () => {
  assert.equal(buildModel(fixture).stand, null);
  const m = buildModel(fixture + '\nStand,01.12.2026\n');
  assert.equal(m.stand, Date.UTC(2026, 11, 1));
  assert.equal(m.gesamt, 55000);
});

test('Verlauf speichert nur Änderungen und liefert den Vormonatswert', async () => {
  const { aktualisiereVerlauf, vormonatsWert } = await import('../js/parse.js');
  const jan = Date.UTC(2027, 0, 5);
  const feb = Date.UTC(2027, 1, 3);
  let liste = [];
  liste = aktualisiereVerlauf(liste, 50000, Date.UTC(2026, 11, 22));
  liste = aktualisiereVerlauf(liste, 50000, Date.UTC(2026, 11, 28));
  assert.equal(liste.length, 1);
  liste = aktualisiereVerlauf(liste, 51000, jan);
  assert.equal(liste.length, 2);
  assert.equal(vormonatsWert(liste, feb).gesamt, 51000);
  assert.equal(vormonatsWert(liste, jan), liste[0]);
  assert.equal(vormonatsWert([], feb), null);
});

test('Altersvorsorge zählt zum Gesamtwert, nicht zu ETFs oder Einzelaktien', () => {
  const m = buildModel(fixture.replace('Beispiel Altersvorsorge,0,0', 'Beispiel Altersvorsorge,0,700'));
  assert.equal(m.alterSumme, 700);
  assert.equal(m.etfSumme, 53000);
  assert.equal(m.aktienSumme, 0);
  assert.equal(m.gesamt, 55700);
  assert.equal(m.etfs.length, 5);
});

test('Regionen der Altersvorsorge werden gelesen, leere Zeilen ergeben null', () => {
  const sheet = fixture.replace('Beispiel Altersvorsorge,0,0,0,0,0,0,0', 'Beispiel Altersvorsorge,0,700,"0,6",0,"0,1","0,3",X');
  const [r, avd] = buildModel(sheet).altersvorsorge;
  assert.equal(r.regionen.usa, 0.6);
  assert.equal(r.regionen.europa, 0.1);
  assert.ok(Math.abs(r.regionen.rest - 0.3) < 1e-9);
  assert.equal(avd.regionen, null);
  assert.equal(buildModel(fixture).altersvorsorge[0].regionen, null);
});

test('Verteilung des Gesamtwerts ergibt in Summe den Gesamtwert', () => {
  const m = buildModel(fixture.replace('Beispiel Altersvorsorge,0,0,0,0,0,0,0', 'Beispiel Altersvorsorge,0,700,"0,6",0,"0,1","0,3",X'));
  const v = m.verteilung;
  const summe = Object.values(v).reduce((s, x) => s + x, 0);
  assert.ok(Math.abs(summe - m.gesamtMitBausparen) < 0.01);
  assert.equal(v.p2p, 2000);
  assert.equal(v.bauspar, 900);
  assert.equal(v.ohne, 0);
  const etf = m.etfs.reduce((s, e) => s + e.kapital * e.usa, 0);
  assert.ok(Math.abs(v.usa - (etf + 700 * 0.6)) < 0.01);
});

const hinweise = (csv) => {
  const m = buildModel(csv);
  return { m, texte: m.pruefungen.filter((p) => !p.ok).map((p) => p.text) };
};

test('nicht lesbarer Betrag: genau ein Hinweis mit Zelle, Gesamtwert unvollständig', () => {
  const { m, texte } = hinweise(fixture.replace('P2P Beispiel,0,2000', 'P2P Beispiel,0,20x00'));
  assert.equal(texte.length, 1);
  assert.match(texte[0], /P2P Beispiel, Kapital: „20x00“ in Zelle I\d+ ist keine lesbare Zahl/);
  assert.equal(m.betraegeVollstaendig, false);
});

test('leerer Betrag und unlesbarer Bausparstand werden gemeldet', () => {
  const leer = hinweise(fixture.replace('P2P Beispiel,0,2000', 'P2P Beispiel,0,'));
  assert.equal(leer.texte.length, 1);
  assert.match(leer.texte[0], /ist leer/);
  const stand = hinweise(fixture.replace('Für 200k,20000,8000,12000,2000,600', 'Für 200k,20000,8000,12000,2000,#REF!'));
  assert.equal(stand.texte.length, 1);
  assert.match(stand.texte[0], /Aktueller Stand: „#REF!“ in Zelle L3/);
  assert.equal(stand.m.betraegeVollstaendig, false);
});

test('Abweichung zur Sheet-Summe macht den Gesamtwert nicht unvollständig', () => {
  const { m, texte } = hinweise(fixture.replace('"55.900,00"', '"50.000,00"'));
  assert.equal(texte.length, 1);
  assert.equal(m.betraegeVollstaendig, true);
});

test('unlesbare Zeilen, die die App nicht nutzt, lösen keinen Hinweis aus', () => {
  assert.deepEqual(hinweise(fixture.replace('Einzel Aktien Eigenanteil,300', 'Einzel Aktien Eigenanteil,abc')).texte, []);
});

test('Prognoserate: Einstellung hat Vorrang, sonst höchste Rate im Sheet', () => {
  const { bausparen } = buildModel(fixture);
  assert.equal(prognoseRateVon(bausparen, null), 200);
  assert.equal(prognoseRateVon(bausparen, 150), 150);
  assert.equal(prognoseRateVon([], null), 0);
});

test('Summen für Altersvorsorge und Bausparverträge werden mit dem Sheet verglichen', () => {
  assert.deepEqual(hinweise(fixture).texte, []);
  const { texte } = hinweise(fixture.replace('Bausparverträge,"900,00"', 'Bausparverträge,"800,00"').replace('Altersvorsorge,"0,00"', 'Altersvorsorge,"50,00"'));
  assert.equal(texte.length, 2);
  assert.match(texte[0], /^Altersvorsorge-Summe/);
  assert.match(texte[1], /^Bausparverträge-Summe/);
});

// Platzhalter: Position mit Kapital 1000, dazu optionale Spalte "Anleihen" ganz rechts.
const mitAnleihen = (wert) => fixture.replace('Rest,WKN Nummer', 'Rest,WKN Nummer,Anleihen')
  .replace('Beispiel Altersvorsorge,0,0,0,0,0,0,0', `Beispiel Altersvorsorge,0,1000,"0,6",0,"0,1","0,3",X,${wert}`);

test('Anleihen: Regionen gelten für den Aktienteil, Summe bleibt 100 %', () => {
  for (const wert of ['"0,2"', '20%']) {
    const m = buildModel(mitAnleihen(wert));
    const r = m.altersvorsorge[0].regionen;
    const nah = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} statt ${b}`);
    nah(r.usa, 0.48); nah(r.europa, 0.08); nah(r.rest, 0.24); nah(r.anleihen, 0.2);
    nah(m.verteilung.anleihen, 200);
    assert.ok(Math.abs(Object.values(m.verteilung).reduce((s, x) => s + x, 0) - m.gesamtMitBausparen) < 0.01);
  }
});

test('Anleihen: ohne Spalte oder Wert 0, falscher Wert ergibt Hinweis', () => {
  assert.equal(buildModel(fixture).verteilung.anleihen, 0);
  assert.equal(buildModel(mitAnleihen('')).verteilung.anleihen, 0);
  const falsch = buildModel(mitAnleihen('20'));
  assert.equal(falsch.verteilung.anleihen, 0);
  assert.ok(falsch.pruefungen.some((p) => !p.ok && /Anleihen: Zelle O\d+ muss zwischen 0 und 1/.test(p.text)));
});
