import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCsv } from '../js/parse.js';
import vm from 'node:vm';
import { driveFehlerArt, leseMonatswerte, waehleVormonat } from '../js/abgleich.js';
import { buildModel } from '../js/parse.js';

const fixture = readFileSync(new URL('./fixtures/sheet.csv', import.meta.url), 'utf8');

test('Monatswerte: Tageszahl wird Datum, ungültige Zeilen zählen nicht', () => {
  const liste = leseMonatswerte([[46387.9, 1000], ['Text', 5], [46388], [46357.9, 900]]);
  assert.deepEqual(liste.map((e) => [new Date(e.ts).toISOString().slice(0, 10), e.gesamt]), [['2026-12-01', 900], ['2026-12-31', 1000]]);
  assert.deepEqual(leseMonatswerte(undefined), []);
});

test('Vormonat: Sheet hat im selben Monat Vorrang, sonst der spätere Monat', () => {
  const jetzt = Date.UTC(2027, 0, 5);
  const e = (m, d, gesamt) => ({ ts: Date.UTC(2026, m, d), gesamt });
  assert.equal(waehleVormonat([e(11, 30, 1)], [e(11, 31, 2)], jetzt).gesamt, 1);
  assert.equal(waehleVormonat([e(10, 30, 1)], [e(11, 2, 2)], jetzt).gesamt, 2);
  assert.equal(waehleVormonat([], [e(11, 2, 2)], jetzt).gesamt, 2);
  assert.equal(waehleVormonat([{ ts: jetzt, gesamt: 9 }], [], jetzt), null);
});

test('Drive-Fehler werden unterschieden', () => {
  assert.equal(driveFehlerArt('Drive HTTP 403: Google Drive API has not been used in project 1 before or it is disabled.'), 'api');
  assert.equal(driveFehlerArt('Drive HTTP 403: Request had insufficient authentication scopes.'), 'recht');
  assert.equal(driveFehlerArt('Failed to fetch'), 'sonst');
});

test('Einzelaktie mit WKN bleibt Einzelaktie', () => {
  const m = buildModel(fixture.replace('RLS Aktie,100,0', 'RLS Aktie,100,0,0,0,1,0,123456'));
  assert.equal(m.etfs.length, 5);
  assert.deepEqual(m.aktien.map((a) => a.name), ['RLS Aktie']);
});

test('Veralteter Kurs wird gemeldet, der Betrag bleibt gültig', () => {
  const mit = (status) => buildModel(fixture.replace('Rest,WKN Nummer', 'Rest,WKN Nummer,Kursstatus').replace('A0RPWH', `A0RPWH,"${status}"`));
  const m = mit('veraltet, Stand 01.02.2026');
  assert.equal(m.pruefungen.filter((p) => !p.ok && p.text.includes('veraltet, Stand 01.02.2026')).length, 1);
  assert.equal(m.betraegeVollstaendig, true);
  assert.equal(mit('aktuell').pruefungen.filter((p) => !p.ok).length, buildModel(fixture).pruefungen.filter((p) => !p.ok).length);
});

// Das Skript für Google Sheets läuft hier mit nachgebauten Google-Objekten.
// Formeln werden wie im Sheet ausgewertet, soweit das Skript sie braucht. kurs(kuerzel) = Kurs am 1. oder null.
function skript(haupt, blaetter, kurs = () => null, netz = {}) {
  const datumAus = (v) => { const m = /^=DATE\((\d+);(\d+);1\)$/.exec(v); return m ? new Date(Date.UTC(+m[1], +m[2] - 1, 1)) : v; };
  const wert = (z, r, c) => {
    const v = z[r][c];
    if (typeof v !== 'string' || v[0] !== '=') return v;
    if (v.startsWith('=DATE')) return datumAus(v);
    const k = typeof z[r][4] === 'number' ? z[r][4] : kurs(z[r][1]);
    if (v.startsWith('=INDEX')) return k ?? '#N/A';
    if (v.startsWith('=IFERROR')) return k ? z[r][3] / k : 0;
    throw new Error(`unbekannte Formel ${v}`);
  };
  const blatt = (z) => ({
    getDataRange: () => ({ getValues: () => z.map((r, i) => r.map((_, c) => wert(z, i, c))) }),
    getLastRow: () => z.length,
    getMaxColumns: () => z.breite ?? 26,
    insertColumnsAfter: (_, n) => { z.breite = (z.breite ?? 26) + n; },
    getRange: (r, c, _zeilen, n = 1) => {
      if (c + n - 1 > (z.breite ?? 26)) throw new Error('Bereich außerhalb des Blatts');
      return {
      getValue: () => wert(z, r - 1, c - 1),
      getFormula: () => (String(z[r - 1][c - 1])[0] === '=' ? z[r - 1][c - 1] : ''),
      setValue: (v) => { z[r - 1][c - 1] = v; },
      setValues: ([w]) => { z[r - 1] ??= []; w.forEach((v, i) => { z[r - 1][c - 1 + i] = v; }); },
      };
    },
  });
  blaetter.Tabellenblatt1 = haupt;
  const datei = {
    getSheetByName: (n) => (blaetter[n] ? blatt(blaetter[n]) : null),
    getSpreadsheetTimeZone: () => 'Europe/Berlin', getNumSheets: () => 2,
    insertSheet: (n) => { blaetter[n] = []; return blatt(blaetter[n]); },
  };
  const trigger = [];
  const kette = { timeBased: () => kette, everyDays: () => kette, atHour: () => kette, inTimezone: () => kette, create: () => trigger.push('sichern') };
  const ctx = vm.createContext({
    SpreadsheetApp: { getActive: () => datei, flush: () => {} },
    ScriptApp: { getProjectTriggers: () => trigger.map((t) => ({ getHandlerFunction: () => t })), deleteTrigger: () => trigger.pop(), newTrigger: () => kette },
    Utilities: { formatDate: (d) => d.toISOString().slice(0, 7), parseCsv },
    UrlFetchApp: { fetch: (url) => { netz.abrufe = (netz.abrufe ?? 0) + 1; if (!(url in netz)) throw new Error('HTTP 404'); return { getContentText: () => netz[url] }; } },
  });
  vm.runInContext(`const Echt = Date; Date = class extends Echt { constructor(...a) { super(...(a.length ? a : [globalThis.jetzt])); } };`, ctx);
  vm.runInContext(readFileSync(new URL('../sheet-skript/sichern.gs', import.meta.url), 'utf8'), ctx);
  return { lauf: (name, zeit) => { ctx.jetzt = zeit; vm.runInContext(`${name}()`, ctx); }, trigger };
}

test('Sheet-Skript: eine Zeile je Monat, nur aktuelle Kurse, ein Auslöser', () => {
  const haupt = [['Name', 'Kürzel', 'Kurs', 'Kursstatus', 'Geldbetrag'], ['A', 'X:A', 10, 'aktuell', 0], ['B', 'X:B', 20, 'veraltet, Stand 01.12.2026', 0], ['', '', '', '', ''], ['Gesamt', 1000.004, '', '', '']];
  const b = {};
  const s = skript(haupt, b);
  s.lauf('einrichten', Date.UTC(2026, 11, 30, 21));
  s.lauf('einrichten', Date.UTC(2026, 11, 30, 21));
  assert.equal(s.trigger.length, 1);
  haupt[1][2] = 11; haupt[4][1] = 1100;
  s.lauf('sichern', Date.UTC(2026, 11, 31, 21));
  assert.deepEqual([...b.Monatswerte].map((z) => z[1]), ['Gesamtwert', 1100]);
  s.lauf('sichern', Date.UTC(2027, 0, 1, 21));
  assert.deepEqual([...b.Monatswerte].map((z) => z[1]), ['Gesamtwert', 1100, 1100]);
  assert.deepEqual(Array.from(b.Kurse, (z) => [z[0], z[1]]), [['Kürzel', 'Letzter Kurs'], ['X:A', 11]]);
  haupt[4][1] = '#N/A';
  assert.throws(() => s.lauf('sichern', Date.UTC(2027, 0, 2, 21)), /Gesamtwert/);
  assert.equal(b.Monatswerte.length, 3);
});

test('Sheet-Skript: Teilsummen werden mitgespeichert und von der App gelesen', () => {
  const haupt = [['Name', 'Kürzel', 'Kurs', 'Kursstatus', 'Geldbetrag'], ['ETF Vermögen', 700, '', '', ''], ['P2P Kredite', 100.004, '', '', ''], ['Bausparverträge', 200, '', '', ''], ['Gesamt', 1000, '', '', '']];
  const b = { Monatswerte: [['Datum', 'Gesamtwert'], [new Date(Date.UTC(2026, 11, 28, 21)), 900]] };
  b.Monatswerte.breite = 2; // so breit ist das bestehende Blatt
  skript(haupt, b).lauf('sichern', Date.UTC(2026, 11, 31, 21));
  assert.equal(b.Monatswerte.breite, 7);
  assert.deepEqual(Array.from(b.Monatswerte[0]), ['Datum', 'Gesamtwert', 'ETF Vermögen', 'P2P Kredite', 'Einzel Aktie', 'Altersvorsorge', 'Bausparverträge']);
  assert.equal(b.Monatswerte.length, 2);
  assert.deepEqual(Array.from(b.Monatswerte[1]).slice(1), [1000, 700, 100, '', '', 200]);
  const [z] = leseMonatswerte([[46387.9, ...b.Monatswerte[1].slice(1)]]);
  assert.deepEqual([z.gesamt, z.p2p, z.bauspar], [1000, 100, 200]);
});

test('Spalte "Sparrate bis": Datum wird gelesen, falscher Text gemeldet', () => {
  const mit = (v) => buildModel(fixture.replace('Rest,WKN Nummer', 'Rest,WKN Nummer,Sparrate bis').replace('RLS Aktie,100,0', `RLS Aktie,100,0,,,,,,${v}`));
  assert.equal(mit('31.12.2027').aktien[0].rateBis, Date.UTC(2027, 11, 31));
  assert.equal(mit('').aktien[0].rateBis, null);
  assert.ok(mit('Dezember').pruefungen.some((x) => !x.ok && x.text.includes('kein Datum')));
});

test('Sheet-Skript: Sparplankäufe je Monat, festgeschrieben, bis zum Enddatum', () => {
  const haupt = [
    ['Geldanlagen monatlich', 'Geldbetrag', 'Kürzel', 'Kurs', 'Kursstatus', 'Sparrate bis'],
    ['ETF', 1200, 'X:A', 12, 'aktuell', ''], ['Ruht', 0, 'X:B', 5, 'aktuell', ''],
    ['Aktie', 400, 'X:C', 800, 'aktuell', new Date(Date.UTC(2027, 0, 31))], ['P2P', 50, '', '', '', ' '],
    ['Gesamt', 1000, '', '', '', ''],
  ];
  const b = {};
  let kurse = {};
  const s = skript(haupt, b, (k) => kurse[k] ?? null);
  const kaeufe = () => Array.from(b['Käufe'].slice(1), (z) => [z[1], z[3], z[4], z[5]]);
  s.lauf('sichern', Date.UTC(2026, 11, 31, 21));
  assert.equal(kaeufe().length, 0); // Dezember ist schon im Bestand
  s.lauf('sichern', Date.UTC(2027, 0, 1, 21)); // Feiertag, noch kein Kurs
  assert.deepEqual(kaeufe().map((z) => z.slice(0, 2)), [['X:A', 1200], ['X:C', 400]]);
  assert.ok(String(kaeufe()[0][2]).startsWith('=INDEX'));
  kurse = { 'X:A': 12, 'X:C': 800 };
  s.lauf('sichern', Date.UTC(2027, 0, 5, 21));
  assert.deepEqual(kaeufe(), [['X:A', 1200, 12, 100], ['X:C', 400, 800, 0.5]]);
  kurse = {}; // Fällt Google aus, bleiben die Käufe stehen
  b['Käufe'][1][5] = 99.5; // Korrektur von Hand
  haupt[1][1] = 1500;
  s.lauf('sichern', Date.UTC(2027, 1, 1, 21));
  assert.deepEqual(kaeufe().slice(0, 2), [['X:A', 1200, 12, 99.5], ['X:C', 400, 800, 0.5]]);
  assert.deepEqual(kaeufe().slice(2).map((z) => z.slice(0, 2)), [['X:A', 1500]]); // Aktie ist ausgelaufen
});

test('Sheet-Skript: Kurse aus London werden von Pence in Euro umgerechnet', () => {
  const haupt = [['Geldanlagen monatlich', 'Geldbetrag', 'Kürzel', 'Kurs', 'Kursstatus'], ['E', 100, 'LON:E', 15, 'aktuell'], ['A', 100, 'AMS:A', 15, 'aktuell'], ['Gesamt', 1000, '', '', '']];
  const b = {};
  skript(haupt, b).lauf('sichern', Date.UTC(2027, 0, 1, 21));
  assert.ok(b['Käufe'][1][4].includes('/100*INDEX(GOOGLEFINANCE("CURRENCY:GBPEUR"'));
  assert.ok(!b['Käufe'][2][4].includes('GBPEUR'));
});

test('Sheet-Skript: derselbe ETF in zwei Depots wird getrennt eingetragen, mit eigenem Kaufbetrag', () => {
  const haupt = [
    ['Geldanlagen monatlich', 'Geldbetrag', 'Kürzel', 'Kurs', 'Kursstatus', 'Kaufbetrag'],
    ['ETF', 1200, 'X:A', 12, 'aktuell', ''], ['Vorsorge', 65, 'X:A', 12, 'aktuell', 50], ['Null', 65, 'X:N', 12, 'aktuell', 0],
    ['Einzeln', 10, 'X:E', 5, 'aktuell', ''], ['Gesamt', 1000, '', '', '', ''],
  ];
  // Einmalkauf ohne Namen und von Hand eingetragener Sparplankauf mit anderem Namen
  const tag = new Date(Date.UTC(2027, 0, 1));
  const b = { Käufe: [['Monat', 'Kürzel', 'Anlage', 'Betrag', 'Kurs am 1.', 'Stück'], [tag, 'X:A', '', 24, 12, 2], [tag, 'X:E', 'Alter Name', 10, 5, 2]] };
  const s = skript(haupt, b, () => 10);
  const neu = () => Array.from(b['Käufe'].slice(3), (z) => [z[1], z[2], z[3]]);
  const soll = [['X:A', 'ETF', 1200], ['X:A', 'Vorsorge', 50]];
  s.lauf('sichern', Date.UTC(2027, 0, 4, 21));
  assert.deepEqual(neu(), soll);
  s.lauf('sichern', Date.UTC(2027, 0, 5, 21));
  assert.deepEqual(neu(), soll); // nichts doppelt
  assert.equal(b.Kurse.filter((z) => z[0] === 'X:A').length, 1);
});

test('Sheet-Skript: Länderanteile wöchentlich aus CSV und Fondsseite, alte Werte bleiben bei Fehlern', () => {
  const haupt = [['Geldanlagen monatlich', 'Geldbetrag', 'Kürzel', 'Kurs', 'Kursstatus'], ['Gesamt', 1000, '', '', '']];
  const csv = 'Fonds\nStand,"Jan 1"\n\nTicker,Asset Class,Weight (%),Location\nA,Equity,"49.50",United States\nB,Equity,19.80,Japan\nC,Equity,19.80,Germany\nD,Equity,9.90,Taiwan\nE,Cash,1.00,United States\n';
  const seite = (liste) => `<input id="fund-geographical-breakdown" value="${JSON.stringify({ attrArray: liste.map(([n, w]) => ({ name: { value: n }, weight: { originalValue: String(w) } })) }).replace(/"/g, '&#34;')}">`;
  const alt = new Date(Date.UTC(2026, 11, 1));
  const zeile = (k, url, stand = alt) => [k, 0.5, 0.1, 0.2, 0.2, stand, url];
  const b = { Regionen: [['Kürzel', 'USA', 'Schwellenländer', 'Europa', 'Rest', 'Stand', 'Quelle'],
    zeile('X:A', 'https://a'), zeile('X:B', 'https://b'), zeile('X:C', 'https://sprung'), zeile('X:D', 'https://unbekannt'), zeile('X:E', 'https://weg'), zeile('X:F', '')] };
  const netz = { 'https://a': csv, 'https://b': seite([['United States', 52], ['South Korea', 10], ['France', 19], ['Canada', 19]]),
    'https://sprung': seite([['United States', 100]]), 'https://unbekannt': seite([['United States', 60], ['Atlantis', 40]]) };
  const s = skript(haupt, b, () => null, netz);
  const werte = (i) => Array.from(b.Regionen[i].slice(1, 5));
  s.lauf('sichern', Date.UTC(2026, 11, 23, 21)); // Fehler jünger als 30 Tage: keine Meldung
  assert.deepEqual(werte(1), [0.5, 0.1, 0.2, 0.2]);
  assert.deepEqual(werte(2), [0.52, 0.1, 0.19, 0.19]);
  for (const i of [3, 4, 5, 6]) { assert.deepEqual(werte(i), [0.5, 0.1, 0.2, 0.2]); assert.equal(b.Regionen[i][5], alt); }
  const vorher = netz.abrufe;
  s.lauf('sichern', Date.UTC(2026, 11, 24, 21));
  assert.equal(netz.abrufe - vorher, 3); // nur die fehlgeschlagenen Abrufe erneut
  assert.throws(() => s.lauf('sichern', Date.UTC(2027, 0, 5, 21)), /X:C.*X:D.*X:E/);
  assert.equal(b.Monatswerte.length, 3); // Sicherung lief trotzdem
});

test('Sheet-Skript: Regionswerte einer Fondsseite, Südkorea zählt zu den Schwellenländern', () => {
  const haupt = [['Geldanlagen monatlich', 'Geldbetrag', 'Kürzel', 'Kurs', 'Kursstatus'], ['Gesamt', 1000, '', '', '']];
  const reg = (code, w, art = 'FTCTYATPCS') => `{"regionCode":"${code}","regionName":"x","benchmarkMktPercent":null,"fundMktPercent":${w},"holdingStatCode":"${art}"}`;
  const land = (n, w) => `<tr><th _a="" scope="row">${n}</th><td _a="">R</td><!----><td _a="" class="numeric"> ${w}% </td></tr>`;
  const seite = (korea) => `${land('United States of America', '60.00')}${korea}<script>{"regionExposures":[${[reg('EM', 10), reg('EU', 15), reg('FE', 10.5), reg('NA', 64), reg('ME', 0.5), reg('EM', 99, 'MSCTYATPCS')]}]}</script>`;
  const b = { Regionen: [['Kürzel', 'USA', 'Schwellenländer', 'Europa', 'Rest', 'Stand', 'Quelle'], ['X:A', '', '', '', '', '', 'https://a']] };
  skript(haupt, b, () => null, { 'https://a': seite(land('South Korea', '2.00')) }).lauf('sichern', Date.UTC(2026, 11, 29, 21));
  assert.deepEqual(Array.from(b.Regionen[1].slice(1, 5)), [0.6, 0.12, 0.15, 0.13]);
  // Fehlt ein Land, werden keine falschen Werte geschrieben.
  const c = { Regionen: [b.Regionen[0], ['X:A', '', '', '', '', '', 'https://a']] };
  assert.throws(() => skript(haupt, c, () => null, { 'https://a': seite('') }).lauf('sichern', Date.UTC(2026, 11, 29, 21)), /South Korea nicht gefunden/);
  assert.equal(c.Regionen[1][1], '');
});
