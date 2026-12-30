// Demomodus: erfundene Werte statt des Google Sheets. Alle Beträge, auch die der Prognose, bleiben unter 10.000 €.
// Der Schalter gilt nur auf diesem Gerät und wird nicht über Google Drive abgeglichen.
import { mitStandard, STANDARD } from './einstellungen.js';
import { valuesToCsv } from './parse.js';

const DEMO_KEY = 'finanzen.demo.v1';
export const istDemo = () => localStorage.getItem(DEMO_KEY) === '1';
export const setzeDemo = (an) => (an ? localStorage.setItem(DEMO_KEY, '1') : localStorage.removeItem(DEMO_KEY));

// Eigene Einstellungen: Die echten können Namen, Beträge und Ziele enthalten.
export const demoEinstellungen = () => ({
  ...mitStandard(),
  vertraege: [
    { k: 10, zeile: 'Vertrag 1', budget: 'Bausparvertrag A', zellen: {} },
    { k: 5, zeile: 'Vertrag 2', budget: 'Bausparvertrag B', zellen: {} },
  ],
  altersvorsorge: ['Altersvorsorge'],
  ziel: { usa: 0.4, em: 0.18, europa: 0.17, p2p: 0.12, aktien: 0.07, rest: 0.06 },
});

const zahl = (x) => x.toLocaleString('de-DE', { useGrouping: false, maximumFractionDigits: 4 });

// Name, Rate, Kapital, USA, Schwellenländer, Europa, Rest, Anleihen, WKN, Kürzel, Haltefrist
const POSITIONEN = [
  ['Beispiel Welt-ETF', 4, 500, 0.64, 0.1, 0.14, 0.12, '', 'DEMO01', 'DEMO:WELT', ''],
  ['Beispiel Schwellenländer-ETF', 0, 130, 0, 1, 0, 0, '', 'DEMO02', '', ''],
  ['Beispiel Europa-ETF', 0, 90, 0, 0, 1, 0, '', 'DEMO03', '', ''],
  ['Beispiel P2P-Plattform', 0, 150, '', '', '', '', '', '', '', ''],
  ['Beispiel Aktie', 3, 96, '', '', '', '', '', '', 'DEMO:AKTIE', 2],
  ['Beispiel Altersvorsorge', 2, 150, 0.6, 0.05, 0.2, 0.15, 0.1, '', '', ''],
];
// Zeile, Name, Rate, Einmalzahlung gesamt, gezahlt, Mindestguthaben, Stand
const VERTRAEGE = [
  ['Vertrag 1', 'Bausparvertrag A', 5, 300, 200, 700, 320],
  ['Vertrag 2', 'Bausparvertrag B', 5, 100, 100, 400, 210],
];
const KURSGEWINN = 18.4; // Kursentwicklung im laufenden Monat

function demoSheet() {
  const t = STANDARD.texte;
  const text = (z) => z.map((x) => (typeof x === 'number' ? zahl(x) : x));
  return valuesToCsv([
    [t.einmal, t.gesamtbetrag, t.gezahlt, t.offen, t.mindest, t.aktuell],
    ...VERTRAEGE.map(([zeile, , , gesamt, gezahlt, mindest, stand]) => text([zeile, gesamt, gezahlt, gesamt - gezahlt, mindest, stand])),
    [],
    [t.budget, t.rate],
    ...VERTRAEGE.map(([, name, rate]) => text([name, rate])),
    [],
    [t.bezeichnung, t.rate, t.kapital, t.usa, t.em, t.europa, t.rest, t.anleihen, t.positionen, 'Kürzel', 'Haltefrist Jahre'],
    ...POSITIONEN.map(text),
  ]);
}

// Gleicher Aufbau wie das Ergebnis von laden() in app.js.
export function demoDaten(jetzt = Date.now()) {
  const d = new Date(jetzt);
  const erster = (n) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - n, 1);
  const summe = (liste, i) => liste.reduce((s, x) => s + x[i], 0);
  const rate = summe(POSITIONEN, 1) + summe(VERTRAEGE, 2);
  const gesamt = summe(POSITIONEN, 2) + summe(VERTRAEGE, 6);
  const aktien = Array.from({ length: 30 }, (_, i) => ({ ts: erster(29 - i), kuerzel: 'DEMO:AKTIE', anlage: 'Beispiel Aktie', betrag: 3, kurs: 30, stueck: 0.1 }));
  return {
    text: demoSheet(),
    monate: [{ ts: erster(0) - 7200000, gesamt: gesamt - rate - KURSGEWINN, p2p: 150, bauspar: summe(VERTRAEGE, 6) - summe(VERTRAEGE, 2) }],
    kaeufe: [...aktien, { ts: erster(0), kuerzel: 'DEMO:WELT', anlage: 'Beispiel Welt-ETF', betrag: 4, kurs: 10, stueck: 0.4 }],
    bauspar: Object.fromEntries(VERTRAEGE.map(([zeile, , r]) => [zeile, { rate: r, gebuehr: 0, zahltag: 1, stichtag: erster(0) }])),
    alter: [{ name: 'Beispiel Altersvorsorge', stichtag: erster(0), rate: 2, zahltag: 1 }],
    regionen: null, // keine Prüfung auf fehlende Einträge
    vollstaendig: true,
    ts: jetzt,
    live: true,
  };
}
