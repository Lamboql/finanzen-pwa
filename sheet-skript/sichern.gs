/**
 * Sichert jeden Abend den Gesamtwert des Monats und die letzten gültigen Kurse
 * und trägt die monatlichen Sparplankäufe ein. Holt einmal pro Woche die Länderanteile der ETFs.
 * Zugriff nur auf dieses eine Sheet und auf die Internetadressen im Blatt "Regionen".
 * @OnlyCurrentDoc
 */
const BLATT = 'Tabellenblatt1';
// Käufe vor diesem Monat stecken schon in den Stückzahlen und werden nicht eingetragen.
const ERSTER_KAUFMONAT = '2027-01';

// Steht als erste Funktion im Code, damit Apps Script sie beim Ausführen vorauswählt.
function sichern() {
  const datei = SpreadsheetApp.getActive();
  const lies = () => datei.getSheetByName(BLATT).getDataRange().getValues();
  // Ein Fehler bei Käufen oder Regionen soll die übrige Sicherung nicht verhindern. Er wird am Ende gemeldet.
  const fehler = [];
  try { sichereKaeufe(datei, lies()); } catch (e) { fehler.push(e.message); }
  try { sichereRegionen(datei); } catch (e) { fehler.push(e.message); }
  SpreadsheetApp.flush();
  const werte = lies();
  sichereKurse(datei, werte);
  sichereGesamtwert(datei, werte);
  if (fehler.length) throw new Error(fehler.join(' | '));
}

const istDatum = (x) => Object.prototype.toString.call(x) === '[object Date]';

// Einmal von Hand ausführen: richtet den täglichen Lauf zwischen 22 und 23 Uhr ein und sichert sofort.
function einrichten() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'sichern')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  const zone = SpreadsheetApp.getActive().getSpreadsheetTimeZone();
  ScriptApp.newTrigger('sichern').timeBased().everyDays(1).atHour(22).inTimezone(zone).create();
  sichern();
}

// Eine Zeile je Monat und Anlage in "Käufe": Betrag geteilt durch den Schlusskurs am 1. (oder am nächsten Handelstag).
// Sobald Google den Kurs liefert, werden Kurs und Stückzahl als feste Zahlen gespeichert.
function sichereKaeufe(datei, werte) {
  const kopf = werte.findIndex((z) => z.includes('Kürzel') && z.includes('Geldbetrag'));
  if (kopf < 0) throw new Error('Spalten "Kürzel" und "Geldbetrag" nicht gefunden.');
  const [name, rate, k, bis, kauf] = ['Geldanlagen monatlich', 'Geldbetrag', 'Kürzel', 'Sparrate bis', 'Kaufbetrag'].map((x) => werte[kopf].indexOf(x));
  const blatt = datei.getSheetByName('Käufe') || neuesBlatt(datei, 'Käufe', ['Monat', 'Kürzel', 'Anlage', 'Betrag', 'Kurs am 1.', 'Stück']);
  const zone = datei.getSpreadsheetTimeZone();
  const monat = (d) => Utilities.formatDate(d, zone, 'yyyy-MM');
  const jetzt = monat(new Date());
  const [jahr, mon] = jetzt.split('-').map(Number);

  const zeilen = blatt.getDataRange().getValues();
  // Kurs und Stückzahl früherer Läufe festschreiben. Von Hand geänderte Zeilen bleiben unverändert.
  zeilen.forEach((z, i) => {
    if (i === 0 || typeof z[4] !== 'number' || !(z[4] > 0) || !(z[5] > 0)) return;
    if (blatt.getRange(i + 1, 5).getFormula()) blatt.getRange(i + 1, 5).setValue(z[4]);
    if (blatt.getRange(i + 1, 6).getFormula()) blatt.getRange(i + 1, 6).setValue(z[5]);
  });
  if (jetzt < ERSTER_KAUFMONAT) return;

  // Liegt derselbe ETF in zwei Depots, steht sein Kürzel zweimal im Sheet. Dann entscheidet zusätzlich der Name.
  const diesenMonat = zeilen.filter((z) => istDatum(z[0]) && monat(z[0]) === jetzt);
  const mehrfach = (kuerzel) => werte.slice(kopf + 1).filter((z) => z[k] === kuerzel).length > 1;
  const gebucht = (z) => diesenMonat.some((x) => x[1] === z[k] && (!mehrfach(z[k]) || x[2] === z[name]));
  let letzte = blatt.getLastRow();
  werte.slice(kopf + 1).forEach((z) => {
    if (!z[k] || typeof z[rate] !== 'number' || !(z[rate] > 0)) return;
    // Optionale Spalte "Kaufbetrag": Teil der Rate, der monatlich gekauft wird. Leer = ganze Rate.
    const betrag = kauf >= 0 && z[kauf] !== '' ? z[kauf] : z[rate];
    if (typeof betrag !== 'number' || !(betrag > 0)) return;
    if (bis >= 0 && istDatum(z[bis]) && monat(z[bis]) < jetzt) return;
    if (gebucht(z)) return;
    const n = ++letzte;
    // London notiert in Pence: durch 100 teilen und in Euro umrechnen.
    const inEuro = String(z[k]).startsWith('LON:') ? `/100*INDEX(GOOGLEFINANCE("CURRENCY:GBPEUR";"price";A${n};10);2;2)` : '';
    blatt.getRange(n, 1, 1, 6).setValues([[
      `=DATE(${jahr};${mon};1)`, z[k], z[name], betrag,
      `=INDEX(GOOGLEFINANCE(B${n};"close";A${n};10);2;2)${inEuro}`, `=IFERROR(D${n}/E${n};0)`,
    ]]);
  });
}

const TAG = 86400000;
const LAENDER = {
  usa: ['United States'],
  europa: ['United Kingdom', 'France', 'Switzerland', 'Germany', 'Netherlands', 'Sweden', 'Spain', 'Italy', 'Denmark', 'Belgium', 'Finland', 'Norway', 'Portugal', 'Ireland', 'Austria', 'Europe'],
  rest: ['Japan', 'Canada', 'Australia', 'Singapore', 'Hong Kong', 'Israel', 'New Zealand', 'Other Developed'],
  // Schwellenländer nach MSCI
  em: ['Taiwan', 'China', 'Korea (South)', 'South Korea', 'Korea', 'India', 'Brazil', 'South Africa', 'Saudi Arabia', 'Mexico', 'United Arab Emirates', 'Thailand', 'Poland', 'Indonesia', 'Malaysia',
    'Kuwait', 'Hungary', 'Qatar', 'Greece', 'Peru', 'Chile', 'Turkey', 'Türkiye', 'Colombia', 'Philippines', 'Czech Republic', 'Czechia', 'Egypt', 'Russian Federation', 'Russia', 'Emerging Markets'],
};

// Blatt "Regionen": Kürzel, USA, Schwellenländer, Europa, Rest, Stand, Quelle (Internetadresse).
// Nur auffällige oder lange ausbleibende Daten werden gemeldet. Bis dahin gelten die letzten Werte weiter.
function sichereRegionen(datei) {
  const blatt = datei.getSheetByName('Regionen');
  if (!blatt) return;
  const fehler = [];
  blatt.getDataRange().getValues().forEach((z, i) => {
    if (i === 0 || !z[0] || !String(z[6]).startsWith('https://')) return;
    const alter = istDatum(z[5]) ? (new Date() - z[5]) / TAG : Infinity;
    if (alter < 6.5) return;
    try {
      const r = regionenAus(laenderAus(UrlFetchApp.fetch(z[6]).getContentText()));
      const neu = [r.usa, r.em, r.europa, r.rest];
      if (z[1] !== '' && neu.some((x, k) => Math.abs(x - z[k + 1]) > 0.1)) throw new Error('Werte weichen um mehr als 10 Punkte ab');
      blatt.getRange(i + 1, 2, 1, 5).setValues([[...neu, new Date()]]);
    } catch (e) {
      if (alter > 30) fehler.push(`${z[0]}: ${e.message}`);
    }
  });
  if (fehler.length) throw new Error(`Regionen nicht aktualisiert: ${fehler.join('; ')}`);
}

// Länder und Gewichte in Prozent, aus einer CSV-Datei mit allen Aktien, der Ländertabelle einer Fondsseite oder deren Regionswerten.
function laenderAus(text) {
  const tabelle = /id="fund-geographical-breakdown" value="([^"]*)"/.exec(text);
  if (tabelle) {
    const daten = JSON.parse(tabelle[1].replace(/&#34;|&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'));
    return daten.attrArray.map((x) => [x.name.value, Number(x.weight.originalValue)]);
  }
  if (text.includes('"regionExposures":[')) return laenderAusRegionen(text);
  const zeilen = Utilities.parseCsv(text.slice(Math.max(0, text.indexOf('Ticker,'))));
  const [land, gewicht, art] = ['Location', 'Weight (%)', 'Asset Class'].map((x) => zeilen[0].indexOf(x));
  if (land < 0 || gewicht < 0 || art < 0) throw new Error('Datenformat unbekannt');
  return zeilen.slice(1).filter((z) => z[art] === 'Equity').map((z) => [z[land], Number(z[gewicht].replace(/,/g, ''))]);
}

// Fondsseite mit vollständigen Regionswerten, aber nur den größten Ländern. USA und Südkorea kommen aus der Ländertabelle.
// Der Index zählt Südkorea zum Pazifikraum. Hier zählt es wie bei den übrigen Fonds zu den Schwellenländern.
function laenderAusRegionen(text) {
  const region = {};
  const muster = /"regionCode":"(\w+)","regionName":"[^"]*","benchmarkMktPercent":[^,]*,"fundMktPercent":(-?[\d.]+),"holdingStatCode":"FTCTYATPCS"/g;
  for (let t = muster.exec(text); t; t = muster.exec(text)) region[t[1]] = Number(t[2]);
  const land = (name) => {
    const t = new RegExp(`scope="row"[^>]*>\\s*${name}\\s*</th>\\s*<td[^>]*>[^<]*</td>(?:\\s|<!---->)*<td[^>]*>\\s*([\\d.]+)%`).exec(text);
    if (!t) throw new Error(`${name} nicht gefunden`);
    return Number(t[1]);
  };
  if (['NA', 'EU', 'EM', 'FE'].some((k) => !(region[k] > 0))) throw new Error('Regionswerte unvollständig');
  const [usa, korea] = [land('United States of America'), land('South Korea')];
  return [['United States', usa], ['South Korea', korea], ['Emerging Markets', region.EM], ['Europe', region.EU],
    ['Other Developed', region.NA - usa + region.FE - korea + (region.ME || 0) + (region.OT || 0)]];
}

// Anteile je Region, auf 100 % umgerechnet (ohne Bargeld).
function regionenAus(laender) {
  const summe = { usa: 0, em: 0, europa: 0, rest: 0 };
  let unbekannt = 0;
  laender.forEach(([land, gewicht]) => {
    const region = Object.keys(LAENDER).find((k) => LAENDER[k].includes(land));
    if (region) summe[region] += gewicht;
    else unbekannt += gewicht;
  });
  const gesamt = summe.usa + summe.em + summe.europa + summe.rest;
  if (!(gesamt > 95 && gesamt < 105)) throw new Error(`Länder ergeben ${gesamt} %`);
  if (!(Math.abs(unbekannt) < 0.5)) throw new Error(`${unbekannt} % ohne bekanntes Land`);
  const rund = (x) => Math.round(x * 10000) / 10000;
  const [usa, em, europa] = [summe.usa, summe.em, summe.europa].map((x) => rund(x / gesamt));
  return { usa, em, europa, rest: rund(1 - usa - em - europa) };
}

// Letzte Kurse in "Kurse" ablegen: Kürzel, Kurs, Datum. Veraltete Kurse nicht übernehmen.
function sichereKurse(datei, werte) {
  const kopf = werte.findIndex((z) => z.includes('Kürzel') && z.includes('Kursstatus'));
  if (kopf < 0) throw new Error('Spalten "Kürzel" und "Kursstatus" nicht gefunden.');
  const [k, p, s] = ['Kürzel', 'Kurs', 'Kursstatus'].map((x) => werte[kopf].indexOf(x));
  const blatt = datei.getSheetByName('Kurse') || neuesBlatt(datei, 'Kurse', ['Kürzel', 'Letzter Kurs', 'Datum']);
  const vorhanden = blatt.getDataRange().getValues().map((z) => z[0]);
  werte.slice(kopf + 1).forEach((z) => {
    if (!z[k] || z[s] !== 'aktuell' || typeof z[p] !== 'number' || !(z[p] > 0)) return;
    let zeile = vorhanden.indexOf(z[k]);
    if (zeile < 0) zeile = vorhanden.push(z[k]) - 1;
    blatt.getRange(zeile + 1, 1, 1, 3).setValues([[z[k], z[p], new Date()]]);
  });
}

const TEILSUMMEN = ['ETF Vermögen', 'P2P Kredite', 'Einzel Aktie', 'Altersvorsorge', 'Bausparverträge'];

// Eine Zeile je Monat in "Monatswerte". Der letzte Lauf im Monat bleibt als Monatswert stehen.
function sichereGesamtwert(datei, werte) {
  let gesamt = null;
  let spalte = -1;
  werte.forEach((z) => {
    const c = z.indexOf('Gesamt');
    if (c >= 0 && typeof z[c + 1] === 'number') { gesamt = z[c + 1]; spalte = c; }
  });
  if (!(gesamt > 0)) throw new Error('Gesamtwert nicht gefunden oder nicht lesbar.');
  const blatt = datei.getSheetByName('Monatswerte') || neuesBlatt(datei, 'Monatswerte', ['Datum', 'Gesamtwert']);
  // Teilsummen aus derselben Spalte. Eine fehlende Summe bleibt leer.
  const runde = (x) => Math.round(x * 100) / 100;
  const teile = TEILSUMMEN.map((name) => {
    const z = werte.find((x) => x[spalte] === name && typeof x[spalte + 1] === 'number');
    return z ? runde(z[spalte + 1]) : '';
  });
  const fehlend = 2 + teile.length - blatt.getMaxColumns();
  if (fehlend > 0) blatt.insertColumnsAfter(blatt.getMaxColumns(), fehlend);
  blatt.getRange(1, 3, 1, TEILSUMMEN.length).setValues([TEILSUMMEN]);
  const zone = datei.getSpreadsheetTimeZone();
  const monat = (d) => Utilities.formatDate(d, zone, 'yyyy-MM');
  const jetzt = new Date();
  const letzte = blatt.getLastRow();
  const datum = letzte > 1 ? blatt.getRange(letzte, 1).getValue() : null;
  const zeile = istDatum(datum) && monat(datum) === monat(jetzt) ? letzte : letzte + 1;
  blatt.getRange(zeile, 1, 1, 2 + teile.length).setValues([[jetzt, runde(gesamt), ...teile]]);
}

function neuesBlatt(datei, name, kopf) {
  const blatt = datei.insertSheet(name, datei.getNumSheets());
  blatt.getRange(1, 1, 1, kopf.length).setValues([kopf]);
  return blatt;
}
