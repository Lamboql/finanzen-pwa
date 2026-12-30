// Formular der Einstellungsseite: HTML bauen und Eingaben prüfen. Ohne DOM-Zugriffe.
import { sheetIdAus, zellAdresse, ZELL_FELDER, STANDARD } from './einstellungen.js';

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const TEXT_NAMEN = {
  positionen: 'Positionstabelle: Spalte WKN',
  bezeichnung: 'Positionstabelle: Spalte Bezeichnung',
  rate: 'Positionstabelle: Spalte Monatsrate',
  kapital: 'Positionstabelle: Spalte Kapital',
  usa: 'Positionstabelle: Spalte Amerika',
  em: 'Positionstabelle: Spalte Schwellenländer',
  europa: 'Positionstabelle: Spalte Europa',
  rest: 'Positionstabelle: Spalte Rest',
  anleihen: 'Positionstabelle: Spalte Anleihen (darf im Sheet fehlen)',
  budget: 'Überschrift des Blocks mit den Monatsraten',
  einmal: 'Überschrift des Blocks Einmalzahlung',
  gesamtbetrag: 'Einmalzahlung: Spalte Gesamtbetrag',
  gezahlt: 'Einmalzahlung: Spalte bereits gezahlt',
  offen: 'Einmalzahlung: Spalte noch offen',
  mindest: 'Einmalzahlung: Spalte Mindestguthaben',
  aktuell: 'Einmalzahlung: Spalte Aktueller Stand',
  summeEtf: 'Summenzeile ETFs',
  summeP2p: 'Summenzeile P2P-Kredite',
  summeAktie: 'Summenzeile Einzelaktien',
  summeAlter: 'Summenzeile Altersvorsorge',
  summeBauspar: 'Summenzeile Bausparverträge',
  summeGesamt: 'Summenzeile Gesamt',
  stand: 'Beschriftung des Stand-Datums',
};

const ZELL_NAMEN = {
  rate: 'Monatsrate', gesamtbetrag: 'Einmalzahlung gesamt', gezahlt: 'bereits gezahlt',
  offen: 'noch offen', mindest: 'Mindestguthaben', aktuell: 'aktueller Stand',
};

const feld = (name, titel, wert, extra = '') =>
  `<label class="feld"><span>${esc(titel)}</span><input name="${esc(name)}" value="${esc(wert)}" autocomplete="off" autocapitalize="off" spellcheck="false" ${extra}></label>`;

export const sheetLink = (id) => `https://docs.google.com/spreadsheets/d/${id}/edit`;

const demoSchalter = (an) => `<label class="schalter"><span><strong>Demomodus</strong><br><small>Zeigt überall erfundene Werte. Gilt nur auf diesem Gerät.</small></span>
      <input id="demo" type="checkbox" role="switch" ${an ? 'checked' : ''}></label>`;

// Im Demomodus bleibt das Formular ausgeblendet, denn es enthält die echten Einstellungen.
export const demoSeite = () => `<p><a href="#" class="zurueck">← Zurück</a></p>
    <h1>Einstellungen</h1>
    ${demoSchalter(true)}
    <p class="meta">Ihre echten Daten und Einstellungen bleiben unverändert. Sie erscheinen wieder, sobald Sie den Demomodus ausschalten.</p>`;

export function formularHtml(e, fehler = []) {
  return `<p><a href="#" class="zurueck">← Zurück</a></p>
    <h1>Einstellungen</h1>
    ${demoSchalter(false)}
    <p class="meta">Die App liest das Sheet nur, sie ändert dort nichts.</p>
    ${fehler.length ? `<ul class="warnung">${fehler.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}
    <form id="einstellungen" novalidate>
      <h2>Quelle</h2>
      ${feld('sheet', 'Link zum Google Sheet', sheetLink(e.sheetId))}
      ${feld('tab', 'Name des Tabellenblatts', e.tab)}
      <h2>Berechnung</h2>
      ${feld('prognoseRate', 'Monatliche Rate je Bausparvertrag für die Prognose (€), leer = Rate aus dem Blatt Bausparen', String(e.prognoseRate ?? '').replace('.', ','), 'inputmode="decimal"')}
      ${feld('altersvorsorge', 'Positionen der Altersvorsorge (mit Komma trennen)', e.altersvorsorge.join(', '))}
      ${e.vertraege.map((v) => `<h2>Bausparvertrag ${v.k}k</h2>
        ${feld(`v${v.k}.zeile`, 'Zeilenname im Block Einmalzahlung', v.zeile)}
        ${feld(`v${v.k}.budget`, 'Zeilenname bei den Monatsraten', v.budget)}
        <details class="mehr"><summary>Feste Zellen (optional)</summary>
          <p class="meta">Leer lassen: Die App sucht über die Texte. Beispiel für eine Zelle: L3</p>
          ${ZELL_FELDER.map((f) => feld(`v${v.k}.zelle.${f}`, ZELL_NAMEN[f], v.zellen[f] ?? '')).join('')}
        </details>`).join('')}
      <h2>Weitere</h2>
      <details class="mehr"><summary>Suchtexte im Sheet</summary>
        ${Object.keys(STANDARD.texte).map((k) => feld(`text.${k}`, TEXT_NAMEN[k], e.texte[k])).join('')}
        ${feld('standZelle', 'Feste Zelle für das Stand-Datum (optional)', e.standZelle)}
      </details>
      <p><button type="submit" class="knopf">Speichern</button>
      <button type="button" id="standard" class="knopf zweit">Standard wiederherstellen</button></p>
    </form>`;
}

// wert(name) liefert die Eingabe. Ergebnis: { werte } oder { fehler: [..] }.
export function leseFormular(wert) {
  const fehler = [];
  const t = (name) => String(wert(name) ?? '').trim();

  const sheetId = sheetIdAus(t('sheet'));
  if (!sheetId) fehler.push('Der Link ist kein Google-Sheets-Link.');
  if (!t('tab')) fehler.push('Der Name des Tabellenblatts fehlt.');

  const rateText = t('prognoseRate').replace(',', '.');
  const prognoseRate = rateText ? Number(rateText) : null;
  if (rateText && !(prognoseRate > 0)) fehler.push('Die Rate für die Prognose muss größer als 0 sein.');

  const zelle = (name, titel) => {
    const v = t(name).toUpperCase();
    if (v && !zellAdresse(v)) fehler.push(`${titel}: "${t(name)}" ist keine Zelle (Beispiel: L3).`);
    return v;
  };

  const texte = {};
  for (const k of Object.keys(STANDARD.texte)) {
    texte[k] = t(`text.${k}`);
    if (!texte[k]) fehler.push(`Suchtext fehlt: ${TEXT_NAMEN[k]}`);
  }

  const vertraege = STANDARD.vertraege.map(({ k }) => {
    const zellen = {};
    for (const f of ZELL_FELDER) {
      const v = zelle(`v${k}.zelle.${f}`, `${k}k, ${ZELL_NAMEN[f]}`);
      if (v) zellen[f] = v;
    }
    const v = { k, zeile: t(`v${k}.zeile`), budget: t(`v${k}.budget`), zellen };
    if (!v.zeile || !v.budget) fehler.push(`Bausparvertrag ${k}k: Zeilenname fehlt.`);
    return v;
  });

  const werte = {
    sheetId,
    tab: t('tab'),
    texte,
    vertraege,
    standZelle: zelle('standZelle', 'Stand-Datum'),
    prognoseRate,
    altersvorsorge: t('altersvorsorge').split(',').map((x) => x.trim()).filter(Boolean),
  };
  return fehler.length ? { fehler } : { werte };
}
