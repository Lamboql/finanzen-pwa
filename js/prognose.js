// Haltefristen, Bausparprognose und Vermögensprognose. Nur Berechnung, keine Anzeige.
import { rateIn } from './ziel.js';

const TAG = 86400000;
const datum = (tag) => Math.round((tag - 25569) * TAG); // Tageszahl aus dem Sheet → Zeitstempel (UTC)

// Blatt "Käufe": Zeilen [Monat, Kürzel, Anlage, Betrag, Kurs, Stück]. Fehlt der Kurs noch, ist die Stückzahl 0.
export function leseKaeufe(zeilen) {
  const zahl = (x) => (typeof x === 'number' ? x : 0);
  return (zeilen ?? [])
    .filter((z) => typeof z[0] === 'number' && z[0] > 0 && z[1])
    .map((z) => ({ ts: datum(z[0]), kuerzel: String(z[1]), anlage: String(z[2] ?? ''), betrag: zahl(z[3]), kurs: zahl(z[4]), stueck: zahl(z[5]) }))
    .sort((a, b) => a.ts - b.ts);
}

// Jeder Kauf ist einzeln gesperrt. Verkäufe (negative Stückzahl) mindern die freien Anteile.
export function haltefristen(kaeufe, kuerzel, jahre, jetzt = Date.now()) {
  const eigene = kaeufe.filter((k) => k.kuerzel === kuerzel);
  const gesamt = eigene.reduce((s, k) => s + k.stueck, 0);
  const sperren = eigene.filter((k) => k.stueck > 0).map((k) => {
    const d = new Date(k.ts);
    return { stueck: k.stueck, freiAb: Date.UTC(d.getUTCFullYear() + jahre, d.getUTCMonth(), d.getUTCDate()) };
  }).filter((k) => k.freiAb > jetzt);
  const gesperrt = sperren.reduce((s, k) => s + k.stueck, 0);
  return { gesamt, gesperrt, frei: Math.max(0, gesamt - gesperrt), sperren };
}

// Blatt "Bausparen": Zeilen [Vertrag, Stand, Stichtag, Rate, Gebühr im Januar, berechneter Stand, Zahltag] → { Vertrag: { rate, gebuehr, zahltag, stichtag } }
export function leseBausparDaten(zeilen) {
  const zahl = (x) => (typeof x === 'number' && x > 0 ? x : 0);
  return Object.fromEntries((zeilen ?? []).filter((z) => z[0]).map((z) => [String(z[0]).trim(), { rate: zahl(z[3]), gebuehr: zahl(z[4]), zahltag: zahl(z[6]), stichtag: zahl(z[2]) ? datum(z[2]) : null }]));
}

// Zufluss eines Bausparvertrags n Monate nach dem laufenden Monat. Die Gebühr wird im Januar abgezogen.
// Im laufenden Monat (n = 0) nur, wenn der Zahltag noch kommt.
export function bausparZufluss(rate, { gebuehr = 0, zahltag = 0 } = {}, jetzt, n) {
  const d = new Date(jetzt);
  if (n === 0 && d.getDate() >= zahltag) return 0;
  return rate - ((d.getMonth() + n) % 12 === 0 ? gebuehr : 0);
}

// Monate bis zum Mindestguthaben: 0 = im laufenden Monat, -1 = schon erreicht, null = in 100 Jahren nicht.
export function monateBisMindest(stand, mindest, rate, daten, jetzt = Date.now()) {
  if (stand >= mindest) return -1;
  for (let n = 0; n <= 1200; n++) {
    stand += bausparZufluss(rate, daten, jetzt, n);
    if (stand >= mindest) return n;
  }
  return null;
}

export const PROGNOSE_FELDER = {
  wertpapiere: 'Rendite ETFs, Einzelaktien, Altersvorsorge',
  p2p: 'Rendite P2P-Kredite',
  bausparen: 'Zinsen Bausparverträge',
  inflation: 'Inflation',
};
export const PROGNOSE_STANDARD = { wertpapiere: 0.05, p2p: 0.04, bausparen: 0, inflation: 0.02 };
export const PROGNOSE_JAHRE = [0, 5, 10, 20];

// Entwicklung je Anlageart mit gleichbleibender Rendite pro Jahr. Die erste Rate fällt im Folgemonat an.
// Bausparraten laufen, bis das Mindestguthaben erreicht ist. bauspar: [{ stand, mindest, rate, daten }]
// Ergebnis je Jahr: { jahr, etfs, aktien, alter, p2p, bauspar, gesamt, eingezahlt, kaufkraft }
export function vermoegensPrognose({ etfs, aktien, altersvorsorge, p2p }, bauspar, annahmen, jetzt = Date.now(), jahre = PROGNOSE_JAHRE) {
  const a = { ...PROGNOSE_STANDARD, ...annahmen };
  const monatlich = (r) => (1 + r) ** (1 / 12);
  const kapital = (liste) => liste.reduce((s, x) => s + x.kapital, 0);
  const gruppen = [['etfs', etfs, a.wertpapiere], ['aktien', aktien, a.wertpapiere], ['alter', altersvorsorge, a.wertpapiere], ['p2p', p2p, a.p2p]];
  const stand = Object.fromEntries(gruppen.map(([k, liste]) => [k, kapital(liste)]));
  const vertraege = bauspar.map((b) => ({ ...b }));
  const bausparSumme = () => vertraege.reduce((s, b) => s + b.stand, 0);
  const summe = () => stand.etfs + stand.aktien + stand.alter + stand.p2p + bausparSumme();
  let eingezahlt = summe();
  const ergebnis = [];
  for (let n = 0; n <= Math.max(...jahre) * 12; n++) {
    if (n > 0) {
      for (const [k, liste, r] of gruppen) {
        const rate = liste.reduce((s, x) => s + rateIn(x, jetzt, n), 0);
        stand[k] = stand[k] * monatlich(r) + rate;
        eingezahlt += rate;
      }
    }
    for (const b of vertraege) {
      if (n > 0) b.stand *= monatlich(a.bausparen);
      if (b.mindest && b.stand >= b.mindest) continue;
      const zufluss = n === 0 ? 0 : bausparZufluss(b.rate, b.daten, jetzt, n);
      b.stand += zufluss;
      eingezahlt += zufluss;
    }
    if (n % 12 === 0 && jahre.includes(n / 12)) {
      const gesamt = summe();
      ergebnis.push({ jahr: n / 12, ...stand, bauspar: bausparSumme(), gesamt, eingezahlt, kaufkraft: gesamt / (1 + a.inflation) ** (n / 12) });
    }
  }
  return ergebnis;
}

// Eingaben in Prozent pro Jahr, -10 bis 20. Ergebnis: { prognose } oder { fehler: [..] }.
export function lesePrognose(wert) {
  const werte = Object.keys(PROGNOSE_FELDER).map((k) => {
    const s = String(wert(k) ?? '').replace(/[\s%]/g, '').replace(',', '.');
    const n = Number(s);
    return [k, s !== '' && n >= -10 && n <= 20 ? n / 100 : NaN];
  });
  const fehler = werte.filter(([, n]) => Number.isNaN(n)).map(([k]) => `${PROGNOSE_FELDER[k]}: bitte eine Zahl von -10 bis 20 eingeben.`);
  return fehler.length ? { fehler } : { prognose: Object.fromEntries(werte) };
}
