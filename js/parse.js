// Reine Datenlogik ohne DOM: CSV lesen, deutsche Zahlen lesen, Modell bauen.
import { STANDARD, zellAdresse, zellName } from './einstellungen.js';

// Liest deutsche Zahlen: Komma = Dezimaltrennzeichen, Punkt = Tausendertrennzeichen.
// Gibt null für leere Zellen, NaN für nicht lesbare Werte zurück.
export function parseDe(raw) {
  if (raw === null || raw === undefined) return null;
  let s = String(raw)
    .replace(/\\/g, '')
    .replace(/\s+/g, '')
    .replace(/€/g, '')
    .replace(/\u2212/g, '-');
  if (s === '') return null;
  const percent = s.endsWith('%');
  if (percent) s = s.slice(0, -1);
  if (!/^[+-]?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/.test(s)) return NaN;
  const n = Number(s.replace(/\./g, '').replace(',', '.'));
  return percent ? n / 100 : n;
}

// CSV nach RFC 4180 (Anführungszeichen, "" als Escape, CRLF/LF).
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else { inQuotes = false; }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (ch !== '\r') field += ch;
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  return rows;
}

// Wandelt Zeilen der Sheets-API in CSV-Text, damit buildModel unverändert bleibt.
export function valuesToCsv(values) {
  const feld = (v) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return values.map((row) => row.map(feld).join(',')).join('\n');
}

const norm = (v) => String(v ?? '').replace(/\\/g, '').replace(/\s+/g, ' ').trim();
const pctText = (x) => (x * 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' %';
const eurText = (x) => x.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
const sum = (arr, f) => arr.reduce((s, x) => s + f(x), 0);
const gleich = (a, b, eps = 0.5) => Math.abs(a - b) < eps;

// Monatsrate für die Prognose: Einstellung, sonst die höchste Rate der Bausparverträge (0 = unbekannt).
export const prognoseRateVon = (bausparen, eingestellt) => eingestellt ?? Math.max(0, ...bausparen.map((b) => b.monatsrate ?? 0));

// Baut das Anzeige-Modell aus dem CSV-Export des Tabellenblatts.
// Die Positionen werden über Spaltenköpfe und Beschriftungen gefunden. Welche Texte gesucht werden,
// steht in den Einstellungen; für Bausparverträge sind zusätzlich feste Zellen möglich.
export function buildModel(csvText, einstellungen = STANDARD) {
  const { texte: t, vertraege, standZelle, altersvorsorge: alterNamen } = einstellungen;
  const rows = parseCsv(csvText).map((r) => r.map(norm));
  const pruef = [];
  const gemeldet = new Set(); // Bezeichnungen, zu denen es schon eine Meldung gibt
  let betraegeVollstaendig = true; // false, wenn ein Betrag des Gesamtwerts fehlt
  const ok = (text) => pruef.push({ ok: true, text });
  const warn = (text) => pruef.push({ ok: false, text });

  const at = (r, c) => (rows[r] && rows[r][c] !== undefined ? rows[r][c] : '');
  const colIn = (r, text) => (rows[r] ? rows[r].indexOf(text) : -1);
  const findCell = (text, col = null) => {
    for (let r = 0; r < rows.length; r++) {
      const c = col === null ? colIn(r, text) : (at(r, col) === text ? col : -1);
      if (c >= 0) return { r, c };
    }
    return null;
  };
  const zahl = (r, c, was) => {
    const raw = at(r, c);
    const n = parseDe(raw);
    if (Number.isNaN(n)) {
      gemeldet.add(was);
      warn(`${was}: „${raw}“ in Zelle ${zellName(r, c)} ist keine lesbare Zahl.`);
      return null;
    }
    return n;
  };
  // Beträge, aus denen der Gesamtwert entsteht: fehlende Werte zählen als 0 und werden gemeldet.
  const pflichtBetrag = (wert, was, zelle) => {
    if (wert !== null) return wert;
    betraegeVollstaendig = false;
    if (!gemeldet.has(was)) warn(zelle ? `${was}: Zelle ${zelle} ist leer. Ohne Bestand bitte 0 eintragen.` : `${was}: im Sheet nicht gefunden oder leer.`);
    return 0;
  };

  // --- ETF-, P2P- und Einzelaktien-Tabelle (Spaltenkopf z. B. "WKN Nummer") ---
  const hdr = findCell(t.positionen);
  if (!hdr) throw new Error(`Positionstabelle nicht gefunden (Spalte "${t.positionen}" fehlt).`);
  const hr = hdr.r;
  const cLabel = colIn(hr, t.bezeichnung);
  const C = {
    monat: colIn(hr, t.rate),
    kapital: colIn(hr, t.kapital),
    usa: colIn(hr, t.usa),
    em: colIn(hr, t.em),
    eu: colIn(hr, t.europa),
    rest: colIn(hr, t.rest),
    wkn: hdr.c,
  };
  if (cLabel < 0 || Object.values(C).some((c) => c < 0)) {
    throw new Error('Spaltenköpfe der Positionstabelle unvollständig. Texte in den Einstellungen prüfen.');
  }

  // Optionale Spalte: Anteil der Anleihen einer Altersvorsorge-Position (z. B. 0,1 oder 10 %).
  const cAnleihen = colIn(hr, t.anleihen);
  // Optionale Spalte: Das Sheet nennt hier, ob ein Kurs veraltet ist und von wann er stammt.
  const cKursstatus = colIn(hr, 'Kursstatus');
  // Optionale Spalte: letzter Tag, an dem die Sparrate noch läuft (TT.MM.JJJJ). Leer = unbefristet.
  const cRateBis = colIn(hr, 'Sparrate bis');
  // Optionale Spalten: Sperrfrist je Kauf in Jahren. Das Kürzel verbindet die Position mit dem Blatt "Käufe".
  const cHalte = colIn(hr, 'Haltefrist Jahre');
  const cKuerzel = colIn(hr, 'Kürzel');
  // Optionale Spalte: Teil der Rate, der monatlich gekauft wird. Leer = ganze Rate.
  const cKauf = colIn(hr, 'Kaufbetrag');

  const posZeilen = [];
  for (let r = hr + 1; r < rows.length; r++) {
    if (!at(r, cLabel)) { if (posZeilen.length) break; continue; }
    posZeilen.push(r);
  }

  const etfs = [];
  const p2p = [];
  const aktien = [];
  const altersvorsorge = [];
  const kaufplan = []; // Positionen, für die das Skript monatlich einen Kauf einträgt
  for (const r of posZeilen) {
    const name = at(r, cLabel);
    // Eine WKN hat genau 6 Zeichen. Andere Zellen in dieser Spalte (z. B. "Gesamt Anteil") zählen nicht.
    const wkn = at(r, C.wkn);
    const kursstatus = cKursstatus < 0 ? '' : at(r, cKursstatus);
    if (/^veraltet/i.test(kursstatus)) warn(`${name}: Google liefert keinen Kurs. Gerechnet wird mit dem letzten bekannten Kurs (${kursstatus}).`);
    const hatWkn = /^[A-Z0-9]{6}$/i.test(wkn);
    const bisText = cRateBis < 0 ? '' : at(r, cRateBis);
    const bis = bisText.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
    if (bisText && !bis) warn(`${name}, Sparrate bis: „${bisText}“ in Zelle ${zellName(r, cRateBis)} ist kein Datum (TT.MM.JJJJ).`);
    const rateBis = bis ? Date.UTC(+bis[3], +bis[2] - 1, +bis[1]) : null;
    const monatsrate = zahl(r, C.monat, `${name}, Monatsrate`) ?? 0;
    const haltefrist = cHalte < 0 ? null : zahl(r, cHalte, `${name}, Haltefrist`);
    const aktie = { kuerzel: cKuerzel < 0 ? '' : at(r, cKuerzel), haltefrist: haltefrist > 0 ? Math.round(haltefrist) : null };
    const kaufbetrag = (cKauf < 0 ? null : zahl(r, cKauf, `${name}, Kaufbetrag`)) ?? monatsrate;
    if (aktie.kuerzel && monatsrate > 0 && kaufbetrag > 0) kaufplan.push({ name, kuerzel: aktie.kuerzel, rateBis });
    const kapital = pflichtBetrag(zahl(r, C.kapital, `${name}, Kapital`), `${name}, Kapital`, zellName(r, C.kapital));
    // Passt auf den Namen und auf Namen mit Zusatz, z. B. "AVD Eigenanteil + Staat" → "AVD".
    // Steht der Suchtext am Ende, z. B. "Beispiel Altersvorsorge", bleibt der volle Name.
    const alter = alterNamen.find((n) => name === n || name.startsWith(`${n} `))
      ?? (alterNamen.some((n) => name.endsWith(` ${n}`)) ? name : undefined);
    if (alter) {
      // Regionen nur, wenn im Sheet Werte stehen (leere Zellen oder lauter Nullen zählen nicht).
      const [usa, em, europa] = [[C.usa, 'USA'], [C.em, 'Schwellenländer'], [C.eu, 'Europa']]
        .map(([c, was]) => zahl(r, c, `${name} ${was}`) ?? 0);
      const restSheet = zahl(r, C.rest, `${name} Rest`);
      let anleihen = cAnleihen < 0 ? 0 : zahl(r, cAnleihen, `${name} Anleihen`) ?? 0;
      if (anleihen < 0 || anleihen > 1) {
        warn(`${name} Anleihen: Zelle ${zellName(r, cAnleihen)} muss zwischen 0 und 1 liegen (10 % = 0,1).`);
        anleihen = 0;
      }
      // Die Regionen im Sheet beschreiben nur den Aktienteil und werden auf dessen Anteil umgerechnet.
      const aktienTeil = 1 - anleihen;
      const hatRegionen = usa + em + europa + (restSheet ?? 0) > 0;
      const regionen = hatRegionen || anleihen === 1
        ? { usa: usa * aktienTeil, em: em * aktienTeil, europa: europa * aktienTeil, rest: Math.max(0, 1 - usa - em - europa) * aktienTeil, anleihen } : null;
      altersvorsorge.push({ name: alter, monatsrate, kapital, regionen });
    } else if (/\baktien?\b/i.test(name)) {
      // Vor der WKN prüfen: Auch eine Einzelaktie darf eine WKN haben.
      aktien.push({ name, monatsrate, kapital, rateBis, ...aktie });
    } else if (hatWkn) {
      const region = (c, was) => {
        const v = zahl(r, c, `${name} ${was}`);
        if (v === null && !gemeldet.has(`${name} ${was}`)) warn(`${name} ${was}: Zelle ${zellName(r, c)} ist leer.`);
        return v ?? 0;
      };
      const usa = region(C.usa, 'USA');
      const em = region(C.em, 'Schwellenländer');
      const europa = region(C.eu, 'Europa');
      const restSheet = zahl(r, C.rest, `${name} Rest`);
      etfs.push({ name, wkn, monatsrate, kapital, rateBis, usa, em, europa, rest: 1 - usa - em - europa, restSheet });
    } else if (/p2p/i.test(name)) {
      p2p.push({ name, monatsrate, kapital, rateBis });
    } else {
      aktien.push({ name, monatsrate, kapital, rateBis, ...aktie });
    }
  }

  // --- Budgetblock (Beschriftung links, Betrag rechts daneben). Nicht die Kopfzeile der Positionstabelle. ---
  // Gelesen werden nur die Zeilen der Bausparverträge, andere Einträge nutzt die App nicht.
  const budget = {};
  for (let r = 0; r < rows.length; r++) {
    const c = colIn(r, t.budget);
    if (c < 0 || colIn(r, t.positionen) >= 0) continue;
    for (let z = r + 1; z < rows.length && at(z, c); z++) {
      if (vertraege.some((v) => v.budget === at(z, c))) budget[at(z, c)] = zahl(z, c + 1, `${at(z, c)}, Monatsrate`);
    }
    break;
  }

  // --- Einmalzahlung je Vertrag ---
  const eHead = findCell(t.einmal);
  const spalte = {};
  const zeileVon = new Map();
  if (eHead) {
    for (const f of ['gesamtbetrag', 'gezahlt', 'offen', 'mindest', 'aktuell']) spalte[f] = colIn(eHead.r, t[f]);
    for (let r = eHead.r + 1; r < rows.length && at(r, eHead.c); r++) zeileVon.set(at(r, eHead.c), r);
  }

  // Wert eines Vertrags: feste Zelle aus den Einstellungen, sonst Zeile und Spalte über die Texte.
  const vertragsWert = (v, feld, was) => {
    if (v.zellen?.[feld]) {
      const z = zellAdresse(v.zellen[feld]);
      return z ? zahl(z.r, z.c, was) : null;
    }
    const r = zeileVon.get(v.zeile);
    const c = spalte[feld] ?? -1;
    return r === undefined || c < 0 ? null : zahl(r, c, was);
  };

  const bausparen = vertraege
    .filter((v) => zeileVon.has(v.zeile) || Object.values(v.zellen ?? {}).some(Boolean))
    .map((v) => {
      const name = `Bausparvertrag ${v.k}k`;
      const rateZelle = v.zellen?.rate ? zellAdresse(v.zellen.rate) : null;
      const monatsrate = (rateZelle ? zahl(rateZelle.r, rateZelle.c, `${name} Monatsrate`) : budget[v.budget]) ?? null;
      return {
        name,
        zeile: v.zeile,
        bausparsumme: v.k * 1000,
        monatsrate,
        einmalGesamt: vertragsWert(v, 'gesamtbetrag', `${name} Gesamtbetrag`),
        bereitsGezahlt: vertragsWert(v, 'gezahlt', `${name} bereits gezahlt`),
        nochOffen: vertragsWert(v, 'offen', `${name} noch offen`),
        mindestguthaben: vertragsWert(v, 'mindest', `${name} Mindestguthaben`),
        aktuellerStand: vertragsWert(v, 'aktuell', `${name} Aktueller Stand`),
        kurzname: monatsrate === null ? null : v.budget,
      };
    });
  for (const v of vertraege) {
    if (bausparen.some((b) => b.bausparsumme === v.k * 1000)) continue;
    betraegeVollstaendig = false;
    warn(`Zeile „${v.zeile}“ bei „${t.einmal}“ nicht gefunden.`);
  }
  for (const b of bausparen) pflichtBetrag(b.aktuellerStand, `${b.name} Aktueller Stand`);

  // --- Summenzeilen (Wert rechts daneben, alle in derselben Spalte wie die ETF-Summe) ---
  const etfZelle = findCell(t.summeEtf);
  const sumRow = (label) => {
    const c = etfZelle ? findCell(label, etfZelle.c) : null;
    return c ? zahl(c.r, c.c + 1, `Summenzeile ${label}`) : null;
  };
  const sheetSumme = {
    etf: sumRow(t.summeEtf),
    p2p: sumRow(t.summeP2p),
    aktie: sumRow(t.summeAktie),
    alter: sumRow(t.summeAlter),
    bauspar: sumRow(t.summeBauspar),
    gesamt: sumRow(t.summeGesamt),
  };

  // --- Berechnete Werte ---
  const etfSumme = sum(etfs, (e) => e.kapital);
  const p2pSumme = sum(p2p, (p) => p.kapital);
  const aktienSumme = sum(aktien, (a) => a.kapital);
  const alterSumme = sum(altersvorsorge, (a) => a.kapital);
  const gesamt = etfSumme + p2pSumme + aktienSumme + alterSumme;
  const regionGewichtet = (f) => (etfSumme ? sum(etfs, (e) => e.kapital * f(e)) / etfSumme : 0);
  const regionen = {
    usa: regionGewichtet((e) => e.usa),
    em: regionGewichtet((e) => e.em),
    europa: regionGewichtet((e) => e.europa),
    rest: regionGewichtet((e) => e.rest),
    basis: etfSumme,
  };

  // Aufteilung des Gesamtwerts: ETFs und Altersvorsorge nach Regionen, dazu P2P und Bausparverträge.
  // Positionen ohne Regionsdaten (Einzelaktien, z. B. AVD) stehen unter "ohne".
  const verteilung = { usa: 0, em: 0, europa: 0, rest: 0, anleihen: 0, p2p: p2pSumme, bauspar: sum(bausparen, (b) => b.aktuellerStand ?? 0), ohne: aktienSumme };
  for (const pos of [...etfs.map((e) => [e.kapital, e]), ...altersvorsorge.map((a) => [a.kapital, a.regionen])]) {
    const [kapital, regionenWerte] = pos;
    if (!regionenWerte) { verteilung.ohne += kapital; continue; }
    for (const k of ['usa', 'em', 'europa', 'rest', 'anleihen']) verteilung[k] += kapital * (regionenWerte[k] ?? 0);
  }

  // --- Prüfungen ---
  for (const { name, regionen: w } of altersvorsorge) {
    if (w && w.usa + w.em + w.europa + w.anleihen > 1.0005) warn(`${name}: Regionen ergeben mehr als 100 %`);
  }
  for (const e of etfs) {
    const summe = e.usa + e.em + e.europa + (e.restSheet ?? e.rest);
    if (e.rest < -1e-9) warn(`${e.name}: Regionen summieren sich über 100 % (Rest ${pctText(e.rest)})`);
    else if (Math.abs(summe - 1) > 0.0005) warn(`${e.name}: Regionen ergeben ${pctText(summe)} statt 100 %`);
    else ok(`${e.name}: Regionen ergeben 100 %`);
  }

  const vergleich = (label, berechnet, sheetWert) => {
    // Fehlt ein Betrag, ist die Abweichung nur eine Folge davon und schon gemeldet.
    if (sheetWert === null || !betraegeVollstaendig) return;
    if (gleich(berechnet, sheetWert)) ok(`${label} stimmt mit dem Sheet überein`);
    else warn(`${label}: App ${eurText(berechnet)}, Sheet ${eurText(sheetWert)} (Unterschied ${eurText(Math.abs(berechnet - sheetWert))}).`);
  };
  vergleich('ETF-Summe', etfSumme, sheetSumme.etf);
  vergleich('P2P-Summe', p2pSumme, sheetSumme.p2p);
  vergleich('Einzelaktien-Summe', aktienSumme, sheetSumme.aktie);
  // Der Gesamtwert im Sheet enthält die aktuellen Stände der Bausparverträge.
  const bausparSumme = sum(bausparen, (b) => b.aktuellerStand ?? 0);
  vergleich('Altersvorsorge-Summe', alterSumme, sheetSumme.alter);
  vergleich('Bausparverträge-Summe', bausparSumme, sheetSumme.bauspar);
  vergleich('Gesamtwert', gesamt + bausparSumme, sheetSumme.gesamt);

  for (const b of bausparen) {
    if (b.einmalGesamt !== null && b.bereitsGezahlt !== null && b.nochOffen !== null) {
      const s = b.bereitsGezahlt + b.nochOffen;
      if (gleich(s, b.einmalGesamt)) ok(`${b.name}: gezahlt + offen = Einmalzahlung`);
      else warn(`${b.name}: gezahlt + offen ${eurText(s)} ≠ Einmalzahlung ${eurText(b.einmalGesamt)}`);
    }
    if (b.monatsrate === null && !gemeldet.has(`${vertraege.find((v) => v.k * 1000 === b.bausparsumme).budget}, Monatsrate`)
      && !gemeldet.has(`${b.name} Monatsrate`)) warn(`${b.name}: Monatsrate fehlt (Block „${t.budget}“).`);
  }

  // Optionales Stand-Datum: feste Zelle oder rechts neben dem Text (Standard "Stand"), TT.MM.JJJJ.
  const fest = standZelle ? zellAdresse(standZelle) : null;
  const gefunden = fest ? null : findCell(t.stand);
  const datum = fest ? at(fest.r, fest.c) : gefunden ? at(gefunden.r, gefunden.c + 1) : '';
  const standMatch = datum.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  const stand = standMatch ? Date.UTC(+standMatch[3], +standMatch[2] - 1, +standMatch[1]) : null;

  return {
    etfs,
    p2p,
    aktien,
    altersvorsorge,
    kaufplan,
    alterSumme,
    bausparen,
    regionen,
    gesamt,
    etfSumme,
    p2pSumme,
    aktienSumme,
    sheetSumme,
    stand,
    bausparSumme,
    gesamtMitBausparen: gesamt + bausparSumme,
    verteilung,
    betraegeVollstaendig,
    pruefungen: pruef,
  };
}

// Verlauf des Gesamtwerts, nur bei Änderung speichern: Liste aus {ts, gesamt}.
// Ein Eintrag gilt ab seinem Zeitpunkt, bis der nächste Eintrag kommt.
export function aktualisiereVerlauf(liste, gesamt, ts) {
  const letzter = liste[liste.length - 1];
  if (letzter && Math.abs(letzter.gesamt - gesamt) < 0.005) return liste;
  return [...liste, { ts, gesamt }];
}

// Gesamtwert am Ende des Vormonats, also der letzte Eintrag vor Beginn des laufenden Monats.
export function vormonatsWert(liste, jetzt) {
  const d = new Date(jetzt);
  const monatsStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  let treffer = null;
  for (const e of liste) if (e.ts < monatsStart) treffer = e;
  return treffer;
}

// Führt zwei Verlaufslisten zusammen (z. B. lokal und aus Google Drive). Doppelte Zeitpunkte zählen nur einmal.
export function vereinigeVerlauf(a, b) {
  const map = new Map();
  for (const e of [...a, ...b]) {
    if (e && Number.isFinite(e.ts) && Number.isFinite(e.gesamt)) map.set(e.ts, { ts: e.ts, gesamt: e.gesamt });
  }
  return [...map.values()].sort((x, y) => x.ts - y.ts);
}
