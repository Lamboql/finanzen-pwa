// Einstellungen: welches Sheet gelesen wird und an welchen Texten oder Zellen die Werte stehen.
import { SHEET } from './config.js';

export const SCHLUESSEL = 'finanzen.einstellungen.v1';

export const STANDARD = Object.freeze({
  sheetId: SHEET.id,
  tab: SHEET.tab,
  texte: {
    positionen: 'WKN Nummer',
    bezeichnung: 'Geldanlagen monatlich',
    rate: 'Geldbetrag',
    kapital: 'Kapital',
    usa: 'Amerika',
    em: 'Schwellenländer',
    europa: 'Europa',
    rest: 'Rest',
    anleihen: 'Anleihen',
    budget: 'Geldanlagen monatlich',
    einmal: 'Einmalzahlung',
    gesamtbetrag: 'Gesamtbetrag',
    gezahlt: 'bereits Gezahlt',
    offen: 'noch Bezahlen',
    mindest: 'Mindestguthaben (Wahl)',
    aktuell: 'Aktueller Stand',
    summeEtf: 'ETF Vermögen',
    summeP2p: 'P2P Kredite',
    summeAktie: 'Einzel Aktie',
    summeAlter: 'Altersvorsorge',
    summeBauspar: 'Bausparverträge',
    summeGesamt: 'Gesamt',
    stand: 'Stand',
  },
  // k = Bausparsumme in Tausend. "zellen" überschreibt die Suche über Texte.
  vertraege: [
    { k: 200, zeile: 'Für 200k', budget: 'Bausparvertrag M', zellen: {} },
    { k: 100, zeile: 'Für 100k', budget: 'Bausparvertrag M&J', zellen: {} },
  ],
  standZelle: '',
  prognoseRate: null, // null = Rate je Vertrag aus dem Blatt "Bausparen"
  altersvorsorge: [...SHEET.altersvorsorge],
  ziel: null, // Zielanteile { usa, em, europa, p2p, aktien, rest } von der Seite "Zielaufteilung"
  prognose: null, // Annahmen { wertpapiere, p2p, bausparen, inflation } von der Seite "Vermögensprognose"
});

export const ZELL_FELDER = ['rate', 'gesamtbetrag', 'gezahlt', 'offen', 'mindest', 'aktuell'];

// Gespeicherte Werte über die Standardwerte legen; fehlende Felder bleiben Standard.
export function mitStandard(werte = {}) {
  return {
    ...STANDARD,
    ...werte,
    texte: { ...STANDARD.texte, ...werte.texte },
    vertraege: STANDARD.vertraege.map((v) => {
      const eigen = werte.vertraege?.find((x) => x.k === v.k);
      return { ...v, ...eigen, zellen: { ...eigen?.zellen } };
    }),
  };
}

// Sheet-Link oder reine ID → ID, sonst null.
export function sheetIdAus(eingabe) {
  const s = String(eingabe ?? '').trim();
  const link = s.match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);
  if (link) return link[1];
  return /^[A-Za-z0-9_-]{20,}$/.test(s) ? s : null;
}

// "L3" → { r: 2, c: 11 }, sonst null.
export function zellAdresse(text) {
  const m = String(text ?? '').trim().toUpperCase().match(/^([A-Z]{1,2})([1-9]\d{0,3})$/);
  if (!m) return null;
  const c = [...m[1]].reduce((n, b) => n * 26 + b.charCodeAt(0) - 64, 0) - 1;
  return { r: Number(m[2]) - 1, c };
}

// { r: 2, c: 11 } → "L3"
export function zellName(r, c) {
  let name = '';
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return `${name}${r + 1}`;
}

// Lokal gespeicherter Stand: { ts, werte } oder null.
export function leseLokal() {
  try {
    const d = JSON.parse(localStorage.getItem(SCHLUESSEL) || 'null');
    return d && Number.isFinite(d.ts) && d.werte ? d : null;
  } catch {
    return null;
  }
}

export const speichereLokal = (daten) => localStorage.setItem(SCHLUESSEL, JSON.stringify(daten));

// Der neuere Stand gewinnt.
export function neuerer(a, b) {
  if (!b || !Number.isFinite(b.ts) || !b.werte) return a;
  return !a || b.ts > a.ts ? b : a;
}
