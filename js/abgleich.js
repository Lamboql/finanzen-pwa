// Monatswerte aus dem Sheet und verständliche Meldungen, wenn der Abgleich über Google Drive fehlschlägt.
import { vormonatsWert } from './parse.js';

const TAG = 86400000;
const monat = (ts) => new Date(ts).toISOString().slice(0, 7);

// Zeilen [Datum als Tageszahl, Gesamtwert] aus dem Blatt "Monatswerte" → [{ ts, gesamt }]. Andere Zeilen zählen nicht.
export function leseMonatswerte(zeilen = []) {
  return zeilen
    .filter(([tag, gesamt]) => typeof tag === 'number' && typeof gesamt === 'number' && tag > 0 && gesamt > 0)
    .map(([tag, gesamt]) => ({ ts: Math.round((tag - 25569) * TAG), gesamt }))
    .sort((a, b) => a.ts - b.ts);
}

// Der Eintrag aus dem späteren Monat gilt. Im selben Monat hat das Sheet Vorrang vor dem Verlauf der App.
export function waehleVormonat(ausSheet, ausApp, jetzt) {
  const s = vormonatsWert(ausSheet, jetzt);
  const a = vormonatsWert(ausApp, jetzt);
  if (!s || !a) return s ?? a;
  return monat(a.ts) > monat(s.ts) ? a : s;
}

// Art des Drive-Fehlers: 'api' (nicht aktiviert), 'recht' (Zustimmung fehlt) oder 'sonst'.
export function driveFehlerArt(meldung) {
  if (/has not been used|SERVICE_DISABLED|accessNotConfigured|is disabled/i.test(meldung)) return 'api';
  if (/insufficient|HTTP 401/i.test(meldung)) return 'recht';
  return 'sonst';
}
