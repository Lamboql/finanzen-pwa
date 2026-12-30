import { aktualisiereVerlauf, buildModel, valuesToCsv, vereinigeVerlauf, prognoseRateVon } from './parse.js';
import { SHEET } from './config.js';
import { driveFehlerArt, leseMonatswerte, waehleVormonat } from './abgleich.js';
import { ladeDatei, ladeVerlauf, speichereDatei, speichereVerlauf } from './verlauf.js';
import { leseLokal, mitStandard, neuerer, speichereLokal, STANDARD } from './einstellungen.js';
import { demoDaten, demoEinstellungen, istDemo, setzeDemo } from './demo.js';
import { demoSeite, formularHtml, leseFormular } from './einstellungen-ansicht.js';
import { fehlendeZiele, imZiel, leseZiel, mitRest, naechsteRate, rateIn, sparplanVerlauf, TOLERANZ, vergleicheZiel, zielBetraege, ZIEL_FELDER, zielSumme, zielVollstaendig } from './ziel.js';
import { haltefristen, leseBausparDaten, leseKaeufe, lesePrognose, monateBisMindest, PROGNOSE_FELDER, PROGNOSE_STANDARD, vermoegensPrognose } from './prognose.js';
import { einzahlungenSeit, kontrolliere, leseAlter, leseRegionen } from './kontrolle.js';

const eur = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const pct = new Intl.NumberFormat('de-DE', { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const prozentGanz = new Intl.NumberFormat('de-DE', { style: 'percent', maximumFractionDigits: 0 });
const zeit = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const CACHE_KEY = 'finanzen.sheet.v1';
const GESAMT_KEY = 'finanzen.gesamt.v1';
// Beim Umschalten lädt die Seite neu, daher ändert sich der Wert während der Laufzeit nicht.
const DEMO = istDemo();
const lesenGesamt = () => (DEMO ? [] : JSON.parse(localStorage.getItem(GESAMT_KEY) || '[]'));

// Wird unten auf der Startseite angezeigt. Bei jeder Änderung zusammen mit VERSION in sw.js erhöhen.
const APP_VERSION = 24;
const EINSTELLUNGEN_DATEI = 'einstellungen.json';
let einstellungen = DEMO ? demoEinstellungen() : mitStandard(leseLokal()?.werte);
const quelle = () => `${einstellungen.sheetId}/${einstellungen.tab}`;
const STANDARD_QUELLE = `${STANDARD.sheetId}/${STANDARD.tab}`;

const main = document.getElementById('main');
const statusEl = document.getElementById('status');
let model = null;
let monatswerte = []; // aus dem Blatt "Monatswerte"
let kaeufe = []; // aus dem Blatt "Käufe"
let alterDaten = []; // aus dem Blatt "Altersvorsorge"
let einzahlungenBekannt = false; // nur wenn alle Zusatzblätter lesbar waren
let hinweise = []; // fehlende oder veraltete Einträge in den Zusatzblättern
let bausparDaten = {}; // Gebühr und Zahltag je Vertrag aus dem Blatt "Bausparen"
let driveFehler = null; // Meldung, wenn der Abgleich über Google Drive fehlschlägt

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const anteil = (x) => (model && model.gesamtMitBausparen ? x / model.gesamtMitBausparen : 0);
const fmt = (v) => (v === null || v === undefined ? '–' : eur.format(v));
const bar = (f) => barFarbe(f);
// Kleine Spalte für die monatliche Sparrate.
const eurGanz = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const ganz = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });
const rateSpalte = (v) => `<span class="rate">${v ? eurGanz.format(v) : '–'}</span>`;
// Balken mit optionaler Farbe, z. B. die Regionsfarben aus dem Gesamtbalken.
function barFarbe(f, farbe) {
  return `<div class="bar"><span style="width:${Math.max(0, Math.min(1, f)) * 100}%${farbe ? `;background:${farbe}` : ''}"></span></div>`;
}

const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/drive.appdata';
let accessToken = null;
let tokenAblauf = 0;

// Kein Login-Zwang bei Fehlern in der Anmeldung, aber klar getrennt von Netzfehlern.
class AuthFehler extends Error {}

function warteAufGoogle() {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const pruefen = () => {
      if (window.google?.accounts?.oauth2) return resolve();
      if (Date.now() - start > 10000) return reject(new AuthFehler('Google-Anmeldung konnte nicht geladen werden'));
      setTimeout(pruefen, 100);
    };
    pruefen();
  });
}

// prompt 'none': nur still, kein Dialog. prompt '': Dialog erlaubt (braucht einen Klick).
async function anmelden(prompt) {
  if (SHEET.clientId.startsWith('DEINE_')) throw new Error('Client-ID fehlt in js/config.js');
  await warteAufGoogle();
  return new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: SHEET.clientId,
      scope: SCOPE,
      callback: (resp) => {
        if (resp.error) return reject(new AuthFehler(`Anmeldung fehlgeschlagen (${resp.error})`));
        accessToken = resp.access_token;
        tokenAblauf = Date.now() + (Number(resp.expires_in) || 3600) * 1000 - 60000;
        resolve();
      },
      error_callback: (err) => reject(new AuthFehler(`Anmeldung abgebrochen (${err?.type ?? 'unbekannt'})`)),
    });
    client.requestAccessToken({ prompt });
  });
}

async function sheetCsv() {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${einstellungen.sheetId}/values/${encodeURIComponent(einstellungen.tab)}?valueRenderOption=FORMATTED_VALUE`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store' });
  if (res.status === 401 || res.status === 403) {
    accessToken = null;
    throw new AuthFehler(`Kein Zugriff auf das Sheet (HTTP ${res.status})`);
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Sheets-API HTTP ${res.status}: ${body.slice(0, 400) || '(leere Antwort)'}`);
  }
  const json = await res.json();
  return valuesToCsv(json.values ?? []);
}

// Zeilen aus einem Zusatzblatt (Monatswerte, Käufe, Bausparen). Fehlt das Blatt oder scheitert die Abfrage, ist das Ergebnis null.
async function ladeZeilen(blatt, spalten) {
  try {
    const bereich = encodeURIComponent(`${blatt}!${spalten}`);
    const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${einstellungen.sheetId}/values/${bereich}?valueRenderOption=UNFORMATTED_VALUE`, {
      headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store',
    });
    return res.ok ? (await res.json()).values ?? [] : null;
  } catch {
    return null;
  }
}

// Einstellungen zwischen den Geräten abgleichen: der neuere Stand gewinnt. Ohne Drive gilt der lokale Stand.
async function einstellungenAbgleichen() {
  try {
    const lokal = leseLokal();
    const remote = await ladeDatei(accessToken, EINSTELLUNGEN_DATEI);
    const stand = neuerer(lokal, remote.inhalt);
    if (!stand) return;
    if (stand !== lokal) speichereLokal(stand);
    else if (stand.ts !== remote.inhalt?.ts) await speichereDatei(accessToken, remote.id, EINSTELLUNGEN_DATEI, stand);
    einstellungen = mitStandard(stand.werte);
  } catch (err) {
    driveFehler = err.message;
  }
}

// Anmeldefehler führen zur Login-Ansicht. Netzfehler nutzen den letzten gespeicherten Stand.
async function laden() {
  if (DEMO) return demoDaten();
  try {
    if (!accessToken || Date.now() > tokenAblauf) await anmelden('none');
    await einstellungenAbgleichen();
    const [text, monatZeilen, kaufZeilen, bausparZeilen, alterZeilen, regionenZeilen] = await Promise.all([
      sheetCsv(), ladeZeilen(SHEET.monatswerteTab, 'A2:G'), ladeZeilen(SHEET.kaeufeTab, 'A2:F'), ladeZeilen(SHEET.bausparTab, 'A2:G'),
      ladeZeilen(SHEET.alterTab, 'A2:E'), ladeZeilen(SHEET.regionenTab, 'A2:G'),
    ]);
    const zusatz = { monate: leseMonatswerte(monatZeilen), kaeufe: kaufZeilen && leseKaeufe(kaufZeilen), bauspar: leseBausparDaten(bausparZeilen), alter: leseAlter(alterZeilen), regionen: leseRegionen(regionenZeilen), vollstaendig: Boolean(kaufZeilen && bausparZeilen && alterZeilen) };
    const ts = Date.now();
    localStorage.setItem(CACHE_KEY, JSON.stringify({ text, ...zusatz, ts, quelle: quelle() }));
    return { text, ...zusatz, ts, live: true };
  } catch (err) {
    if (err instanceof AuthFehler) throw err;
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    // Nur den gespeicherten Stand desselben Sheets verwenden.
    if (cached && (cached.quelle ?? STANDARD_QUELLE) === quelle()) return { ...cached, live: false, fehler: err.message };
    throw err;
  }
}

function loginView(err) {
  return `<h1>Anmeldung</h1>
    <p>Die App zeigt Daten aus deinem Google Sheet. Melde dich mit dem Google-Konto an, das Zugriff auf das Sheet hat.</p>
    <button id="login" class="knopf" type="button">Mit Google anmelden</button>
    ${err ? `<p class="meta">${esc(err.message)}</p>` : ''}
    <p><a href="#einstellungen">Einstellungen öffnen</a></p>`;
}

const REGION_FARBEN = { usa: '#1f3a5f', em: '#c77d2a', europa: '#2e7d6a', rest: '#9aa3ad', anleihen: '#8a5a3c', p2p: '#8a63c4', aktien: '#c9a227' };
const REGION_NAMEN = { usa: 'USA', em: 'Schwellenländer', europa: 'Europa', rest: 'Rest', anleihen: 'Anleihen', p2p: 'P2P-Kredite', aktien: 'Einzelaktien' };
const REGIONEN = ['usa', 'em', 'europa', 'rest'];

// Gestapelter Balken für die Regionen einer Position oder des Gesamtportfolios.
const stapel = (w) => `<div class="stapel">${[...REGIONEN, ...(w.anleihen ? ['anleihen'] : [])].map((k) => `<span style="width:${Math.max(0, w[k]) * 100}%;background:${REGION_FARBEN[k]}"></span>`).join('')}</div>`;

// Legende mit Anteil und optional Betrag (Anteil × Basis).
const legende = (w, basis) => `<ul class="legende">${REGIONEN.map((k) => `<li><i style="background:${REGION_FARBEN[k]}"></i><span>${REGION_NAMEN[k]}</span><span class="rechts">${pct.format(w[k])}${basis !== undefined ? `<br><small>${eur.format(w[k] * basis)}</small>` : ''}</span></li>`).join('')}</ul>`;

// Regionen einer Position als Liste mit Balken in den Regionsfarben.
const regionenListe = (w) => {
  const zeilen = [['usa', 'USA'], ['em', 'Schwellenländer'], ['europa', 'Europa'], ['rest', 'Rest (berechnet)']];
  if (w.anleihen) zeilen.push(['anleihen', REGION_NAMEN.anleihen]);
  return `<ul class="etf-regionen">${zeilen.map(([k, n]) => `<li><div class="zeile"><span class="name">${esc(n)}</span><span class="rechts">${pct.format(w[k])}</span></div>${barFarbe(w[k], REGION_FARBEN[k])}</li>`).join('')}</ul>`;
};

function etfAufklapp(m) {
  const zeilen = [...m.etfs].sort((a, b) => b.kapital - a.kapital).map((e) => {
    return `<li>
      <details class="aufklapp etf-detail">
        <summary class="zeile"><span><span class="name">${esc(e.name)}</span><br><small>WKN ${esc(e.wkn)}</small>${stapel(e)}</span>${rateSpalte(e.monatsrate)}<span class="rechts">${eur.format(e.kapital)}<br><small>${pct.format(anteil(e.kapital))}</small></span></summary>
        <dl class="fakten">
          <dt>Anteil am Gesamtwert</dt><dd>${pct.format(anteil(e.kapital))}</dd>
        </dl>
        ${regionenListe(e)}
      </details>
    </li>`;
  }).join('');
  return `<li><details class="aufklapp">
    <summary class="zeile"><span class="name">ETFs</span><span class="rechts">${eur.format(m.etfSumme)}<br><small>${pct.format(anteil(m.etfSumme))}</small></span></summary>
    <ul class="etf-liste">${zeilen}</ul>
    <div class="verteilung">
      <h3>Verteilung gesamt</h3>
      ${stapel(m.regionen)}${legende(m.regionen, m.regionen.basis)}
    </div>
  </details></li>`;
}


function p2pAufklapp(m) {
  const zeilen = [...m.p2p].sort((a, b) => b.kapital - a.kapital).map((p) => `<li>
      <div class="zeile"><span class="name">${esc(p.name)}</span>${rateSpalte(p.monatsrate)}<span class="rechts">${eur.format(p.kapital)}<br><small>${pct.format(anteil(p.kapital))}</small></span></div>
    </li>`).join('');
  return `<li><details class="aufklapp">
    <summary class="zeile"><span class="name">P2P-Kredite</span><span class="rechts">${eur.format(m.p2pSumme)}<br><small>${pct.format(anteil(m.p2pSumme))}</small></span></summary>
    <ul class="etf-liste">${zeilen}</ul>
  </details></li>`;
}

// Freie und gesperrte Anteile einer Position mit Haltefrist (Spalte "Haltefrist Jahre" im Sheet).
const stueckText = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 3 });
function haltefristText(a) {
  if (!a.haltefrist) return '';
  const jahre = `${a.haltefrist} ${a.haltefrist === 1 ? 'Jahr' : 'Jahre'}`;
  const h = haltefristen(kaeufe, a.kuerzel, a.haltefrist);
  if (!(h.gesamt > 0)) return `<small class="bausparen-info">Jeder Kauf ist ${jahre} gesperrt. Noch keine Käufe eingetragen.</small>`;
  const zeile = (name, stueck) => `<div class="zeile"><span>${name}</span><span class="rechts">${stueckText.format(stueck)} Stück<br><small>${eur.format(a.kapital * stueck / h.gesamt)}</small></span></div>`;
  const monate = new Map();
  for (const s of h.sperren) monate.set(monatJahrUtc.format(s.freiAb), (monate.get(monatJahrUtc.format(s.freiAb)) ?? 0) + s.stueck);
  return `<div class="raten">${zeile('Frei verfügbar', h.frei)}${zeile('Gesperrt', Math.min(h.gesperrt, h.gesamt))}</div>
    ${monate.size ? `<details class="mehr"><summary>Freigaben (nächste: ${monate.keys().next().value})</summary><div class="raten">${[...monate].map(([t, s]) => `<div class="zeile"><span>${t}</span><span class="rechts">${stueckText.format(s)} Stück</span></div>`).join('')}</div></details>` : ''}
    <small class="bausparen-info">Jeder Kauf ist ${jahre} gesperrt. Den genauen Tag nennt das Depot.</small>`;
}

function aktienAufklapp(m) {
  const zeilen = [...m.aktien]
    .sort((a, b) => b.kapital - a.kapital)
    .map((a) => `<li>
      <div class="zeile"><span><span class="name">${esc(a.name)}</span></span>${rateSpalte(a.monatsrate)}<span class="rechts">${eur.format(a.kapital)}<br><small>${pct.format(anteil(a.kapital))}</small></span></div>
      ${haltefristText(a)}
    </li>`).join('');
  return `<li><details class="aufklapp">
    <summary class="zeile"><span class="name">Einzelaktien</span><span class="rechts">${eur.format(m.aktienSumme)}<br><small>${pct.format(anteil(m.aktienSumme))}</small></span></summary>
    <ul class="etf-liste">${zeilen || '<li class="meta">Noch keine Einzelaktien vorhanden.</li>'}</ul>
  </details></li>`;
}

function alterAufklapp(m) {
  const zeilen = m.altersvorsorge.map((a) => {
    const rechts = `${rateSpalte(a.monatsrate)}<span class="rechts">${eur.format(a.kapital)}<br><small>${pct.format(anteil(a.kapital))}</small></span>`;
    if (!a.regionen) {
      return `<li><div class="zeile"><span><span class="name">${esc(a.name)}</span><br><small>Regionen nicht hinterlegt</small></span>${rechts}</div></li>`;
    }
    return `<li><details class="aufklapp etf-detail">
      <summary class="zeile"><span><span class="name">${esc(a.name)}</span>${stapel(a.regionen)}</span>${rechts}</summary>
      ${regionenListe(a.regionen)}
    </details></li>`;
  }).join('');
  return `<li><details class="aufklapp">
    <summary class="zeile"><span class="name">Altersvorsorge</span><span class="rechts">${eur.format(m.alterSumme)}<br><small>${pct.format(anteil(m.alterSumme))}</small></span></summary>
    <ul class="etf-liste">${zeilen || '<li class="meta">Keine Positionen gefunden.</li>'}</ul>
  </details></li>`;
}

// Fortschrittsbalken: ab 100 % grün.
const fortschrittBar = (f) => barFarbe(f, f >= 1 ? 'var(--gut)' : undefined);

// Die Prognose rechnet mit dem vollen monatlichen Zufluss je Vertrag: Einstellung, sonst Blatt "Bausparen", sonst höchste Rate im Sheet.
const zuflussRate = (m, b) => einstellungen.prognoseRate ?? (bausparDaten[b.zeile]?.rate || prognoseRateVon(m.bausparen, null));
// Angezeigt wird der eigene Anteil aus dem Sheet.
const monatJahr = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' });
const monatJahrUtc = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' });

// Voraussichtlicher Monat, in dem das Mindestguthaben erreicht ist, bei fester Monatsrate und Gebühr im Januar.
function erreichtMonat(stand, mindest, rate, daten) {
  const monate = monateBisMindest(stand, mindest, rate, daten);
  if (monate === null) return 'nicht erreichbar';
  if (monate < 0) return 'erreicht';
  const heute = new Date();
  return monatJahr.format(new Date(heute.getFullYear(), heute.getMonth() + monate, 1));
}

// Mit offener Einmalzahlung werden beide Termine gezeigt, sonst nur einer.
function prognoseText(stand, mindest, offen, rate, daten) {
  const ohne = erreichtMonat(stand, mindest, rate, daten);
  if (!offen) return `Mindestguthaben ${ohne === 'erreicht' ? ohne : `voraussichtlich ${ohne}`}`;
  return `Mindestguthaben voraussichtlich<br>ohne Einmalzahlung: ${ohne}<br>mit Einmalzahlung: ${erreichtMonat(stand + offen, mindest, rate, daten)}`;
}

function bausparAufklapp(m) {
  const aktuell = m.bausparen.reduce((s, b) => s + (b.aktuellerStand ?? 0), 0);
  const offen = m.bausparen.reduce((s, b) => s + (b.nochOffen ?? 0), 0);
  const zeilen = m.bausparen.map((b) => {
    const rate = zuflussRate(m, b);
    const mindest = b.mindestguthaben ?? 0;
    const stand = b.aktuellerStand;
    const gezahlt = b.bereitsGezahlt ?? 0;
    const einmal = b.einmalGesamt ?? 0;
    const einmalAnteil = einmal ? ` (${prozentGanz.format(gezahlt / einmal)})` : '';
    const prozent = mindest && stand !== null ? ` · ${prozentGanz.format(stand / mindest)}` : '';
    const prognose = mindest && stand !== null && rate > 0 ? `<br>${prognoseText(stand, mindest, b.nochOffen ?? 0, rate, bausparDaten[b.zeile])}` : '';
    return `<li>
      <div class="zeile"><span><span class="name">${esc(b.name)}</span>${b.kurzname ? `<br><small>${esc(b.kurzname)}</small>` : ''}</span>${rateSpalte(b.monatsrate)}<span class="rechts">${stand !== null ? fmt(stand) : '–'}<br><small>aktueller Stand</small></span></div>
      ${mindest && stand !== null ? fortschrittBar(stand / mindest) : ''}
      <small class="bausparen-info">${mindest ? `Mindestguthaben ${fmt(mindest)}${prozent}${prognose}<br>` : ''}Einmalzahlung ${fmt(gezahlt)} von ${fmt(einmal)}${einmalAnteil} · noch offen ${fmt(b.nochOffen)}</small>
    </li>`;
  }).join('');
  return `<li><details class="aufklapp">
    <summary class="zeile"><span><span class="name">Bausparverträge</span><br><small>noch offen ${eur.format(offen)}</small></span><span class="rechts">${eur.format(aktuell)}<br><small>aktueller Stand</small></span></summary>
    <ul class="etf-liste">${zeilen}</ul>
  </details></li>`;
}

const datumText = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
const standText = (ts) => datumText.format(new Date(ts));

// Einzelne Sparraten unter der Gesamtsumme (nur Positionen mit Rate > 0).
function sparratenListe(m) {
  const positionen = [
    ...m.etfs.map((x) => ({ name: x.name, rate: x.monatsrate })),
    ...m.p2p.map((x) => ({ name: x.name, rate: x.monatsrate })),
    ...m.aktien.map((x) => ({ name: x.name, rate: x.monatsrate })),
    ...m.altersvorsorge.map((x) => ({ name: x.name, rate: x.monatsrate })),
    ...m.bausparen.map((x) => ({ name: x.kurzname ?? x.name, rate: x.monatsrate })),
  ].filter((x) => (x.rate ?? 0) > 0);
  if (!positionen.length) return '';
  return `<div class="raten">${positionen.map((x) => `<div class="zeile"><span>${esc(x.name)}</span><span class="rechts">${eur.format(x.rate)}</span></div>`).join('')}</div>`;
}

// Balken über den ganzen Gesamtwert mit Legende. Teile mit Wert 0 erscheinen nur bei Regionen.
const TEILE = [
  ['usa', REGION_NAMEN.usa, REGION_FARBEN.usa], ['em', REGION_NAMEN.em, REGION_FARBEN.em],
  ['europa', REGION_NAMEN.europa, REGION_FARBEN.europa], ['rest', REGION_NAMEN.rest, REGION_FARBEN.rest],
  ['anleihen', REGION_NAMEN.anleihen, REGION_FARBEN.anleihen],
  ['p2p', 'P2P', '#8a63c4'], ['bauspar', 'Bausparverträge', '#c2506a'], ['ohne', 'Ohne Region', '#c9a227'],
];

function gesamtBalken(m) {
  if (!m.gesamtMitBausparen) return '';
  const teile = TEILE.filter(([k]) => !['anleihen', 'ohne'].includes(k) || m.verteilung[k] > 0.005)
    .map(([k, name, farbe]) => ({ name, farbe, wert: m.verteilung[k], f: m.verteilung[k] / m.gesamtMitBausparen }));
  return `<div class="gesamt-stapel" role="img" aria-label="Aufteilung des Gesamtwerts">${teile.filter((t) => t.wert > 0.005)
    .map((t) => `<span style="flex-grow:${t.f};background:${t.farbe}" title="${esc(t.name)}: ${pct.format(t.f)} · ${eur.format(t.wert)}"></span>`).join('')}</div>
    <ul class="gesamt-legende">${teile.map((t) => `<li><i style="background:${t.farbe}"></i><span class="name">${esc(t.name)}</span><span class="anteil">${pct.format(t.f)}</span><span class="betrag-klein">${eur.format(t.wert)}</span></li>`).join('')}</ul>`;
}

// Nur bei Problemen: eine Zeile über dem Gesamtwert, mehrere Hinweise zum Aufklappen.
function hinweisBox(m) {
  const texte = [...m.pruefungen.filter((p) => !p.ok).map((p) => p.text), ...hinweise].map(esc);
  if (!texte.length) return '';
  const folge = m.betraegeVollstaendig ? '' : '<br><strong>Der Gesamtwert ist unvollständig.</strong>';
  if (texte.length === 1) return `<div class="hinweis" role="status">⚠ ${texte[0]}${folge}</div>`;
  return `<details class="hinweis" role="status"><summary>⚠ ${texte.length} Hinweise zum Sheet${folge}</summary>
    <ul>${texte.map((x) => `<li>${x}</li>`).join('')}</ul></details>`;
}

const punkte = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const inPunkten = (x) => `${punkte.format(Math.abs(x) * 100)} Punkte`;
const lage = (x) => (x > 0 ? 'über' : 'unter');

// Verweis auf der Startseite mit der größten Abweichung.
function zielLink(m) {
  let text = einstellungen.ziel ? 'Ziel ergänzen' : 'noch nicht festgelegt';
  if (zielVollstaendig(einstellungen.ziel)) {
    const [z] = [...vergleicheZiel(zielBetraege(m), einstellungen.ziel).zeilen].sort((a, b) => Math.abs(b.abweichung) - Math.abs(a.abweichung));
    text = Math.abs(z.abweichung) <= TOLERANZ ? 'im Ziel' : `${REGION_NAMEN[z.k]} ${inPunkten(z.abweichung)} ${lage(z.abweichung)} Ziel`;
  }
  return `<a class="seitenlink" href="#ziel"><span class="name">Zielaufteilung</span><small>${esc(text)}</small><span aria-hidden="true">›</span></a>`;
}

// Summe unter den Eingabefeldern, wird beim Tippen aktualisiert.
function zielSummeText({ summe, zuViel }) {
  if (zuViel) return `Summe: ${punkte.format(summe)} % – ${punkte.format(summe - 100)} % zu viel`;
  const frei = 100 - summe;
  return `Summe: ${punkte.format(summe)} %${frei > 0.05 ? ` – noch ${punkte.format(frei)} % frei` : ''}`;
}

function zielSummeZeigen(form) {
  const daten = new FormData(form);
  const s = zielSumme((k) => daten.get(k));
  const el = form.querySelector('.ziel-summe');
  el.textContent = zielSummeText(s);
  el.classList.toggle('zu-viel', s.zuViel);
  form.querySelector('button').disabled = s.zuViel;
}

function zielFormular(ziel, ist) {
  const feld = (k) => `<label class="feld"><span>${REGION_NAMEN[k]} (%), aktuell ${punkte.format(ist[k] * 100)}</span>
    <input name="${k}" inputmode="decimal" autocomplete="off" value="${Number.isFinite(ziel?.[k]) ? String(+(ziel[k] * 100).toFixed(4)).replace('.', ',') : ''}"></label>`;
  return `<form id="ziel" novalidate>${Object.keys(ZIEL_FELDER).map(feld).join('')}
    <p class="ziel-summe" aria-live="polite">${zielSummeText(zielSumme((k) => (Number.isFinite(ziel?.[k]) ? +(ziel[k] * 100).toFixed(4) : '')))}</p>
    <p class="meta">Zusammen höchstens 100 %. Rest sind Länder wie Japan und Kanada.</p>
    <button type="submit" class="knopf">Ziel speichern</button></form>`;
}


// Karte: Wann ist das Ziel mit dem jetzigen Sparplan erreicht, und wie entwickeln sich die Anteile?
function dauerKarte(m, ziel) {
  const jetzt = Date.now();
  const raten = [...m.etfs, ...m.p2p, ...m.aktien].filter((x) => rateIn(x, jetzt, 1) > 0);
  if (!raten.length) return '<div class="karte-gross"><h2>Dauer bis zum Ziel</h2><p>Im Sheet ist keine laufende Sparrate eingetragen.</p></div>';
  const d = new Date(jetzt);
  const inMonat = (n) => monatJahr.format(new Date(d.getFullYear(), d.getMonth() + n, 1));
  const { anteile, erreicht, verlassen } = sparplanVerlauf(m, ziel, jetzt);
  const teile = Object.keys(ZIEL_FELDER);
  const nie = teile.filter((k) => anteile.every((a) => !imZiel(a[k], ziel[k])));
  const danach = verlassen === null ? '' : ` Ab ${inMonat(verlassen)} liegt mindestens ein Anteil wieder außerhalb.`;
  const ergebnis = erreicht === 0 ? `Das Ziel ist bereits erreicht.${danach}`
    : erreicht !== null ? `Das Ziel ist in <strong>${erreicht} ${erreicht === 1 ? 'Monat' : 'Monaten'}</strong> erreicht (${inMonat(erreicht)}).${danach}`
      : `Mit diesem Sparplan wird das Ziel <strong>auch in 30 Jahren nicht erreicht</strong>. ${nie.length ? `Nie im Ziel: ${nie.map((k) => ZIEL_FELDER[k]).join(', ')}.` : 'Die Anteile sind nie alle gleichzeitig im Ziel.'}`;
  const spalten = [['Heute', 0], ['1 J.', 12], ['5 J.', 60], ['10 J.', 120]];
  const zeilen = teile.map((k) => `<tr><th scope="row">${ZIEL_FELDER[k]}</th>${spalten.map(([, n]) => `<td class="${imZiel(anteile[n][k], ziel[k]) ? 'im-ziel' : ''}">${punkte.format(anteile[n][k] * 100)}</td>`).join('')}<td>${punkte.format(ziel[k] * 100)}</td></tr>`).join('');
  const plan = raten.map((x) => `<li>${eur.format(x.monatsrate)} in ${esc(x.name)}${x.rateBis ? ` bis ${monatJahr.format(new Date(x.rateBis))}` : ''}</li>`).join('');
  return `<div class="karte-gross"><h2>Dauer bis zum Ziel</h2><p>${ergebnis}</p>
    <table class="dauer"><thead><tr><th>Anteil in %</th>${spalten.map(([t]) => `<th>${t}</th>`).join('')}<th>Ziel</th></tr></thead><tbody>${zeilen}</tbody></table>
    <p class="meta">Grün = im Ziel. Gerechnet mit den monatlichen Sparraten aus dem Sheet, ohne Kursänderungen und Verkäufe:</p>
    <ul class="meta plan">${plan}</ul></div>`;
}

function viewZiel(m) {
  const fertig = zielVollstaendig(einstellungen.ziel);
  const ziel = einstellungen.ziel && mitRest(einstellungen.ziel);
  const { basis, zeilen } = vergleicheZiel(zielBetraege(m), fertig ? ziel : { usa: 0, em: 0, europa: 0, p2p: 0, aktien: 0, rest: 0 });
  const ist = Object.fromEntries(zeilen.map((z) => [z.k, z.ist]));
  const kopf = `<p><a href="#" class="zurueck">← Zurück</a></p><h1>Zielaufteilung</h1>
    <p class="meta">Basis: ${eur.format(basis)} aus ETFs, P2P-Krediten und Einzelaktien. Altersvorsorge und Bausparverträge zählen nicht mit.</p>`;
  if (!basis) return `${kopf}<p>Es gibt keine Anlagen für den Vergleich.</p>`;
  if (!fertig) {
    const hinweis = ziel ? `<p class="warnung">Bitte ergänzen: ${fehlendeZiele(ziel).join(', ')}. Prüfen Sie auch die anderen Anteile.</p>` : '';
    return `${kopf}<div class="karte-gross"><h2>Ziel festlegen</h2>${hinweis}${zielFormular(ziel, ist)}</div>`;
  }

  const regionen = zeilen.map((z) => {
    const passt = Math.abs(z.abweichung) <= TOLERANZ;
    const text = passt ? 'im Ziel' : `${inPunkten(z.abweichung)} ${lage(z.abweichung)} Ziel · ${eur.format(Math.abs(z.betrag))} zu ${z.betrag > 0 ? 'viel' : 'wenig'}`;
    return `<li><div class="zeile"><span class="name">${REGION_NAMEN[z.k]}</span><span class="ist-soll">${pct.format(z.ist)}<small> / Ziel ${pct.format(z.soll)}</small></span></div>
      <div class="ziel-bar"><span style="width:${Math.min(1, z.ist) * 100}%;background:${REGION_FARBEN[z.k]}"></span><i style="left:${Math.min(1, z.soll) * 100}%"></i></div>
      <small class="${passt ? 'im-ziel' : ''}">${text}</small></li>`;
  }).join('');
  const frei = 1 - Object.keys(ZIEL_FELDER).reduce((s, k) => s + ziel[k], 0);
  const n = naechsteRate(m, ziel);
  const rate = !n ? 'Im Sheet ist keine Sparrate für ETFs oder P2P eingetragen.'
    : n.jetzigerPasst ? `Der jetzige Sparplan (${eur.format(n.rate)} im Monat) führt von den vorhandenen Anlagen am nächsten ans Ziel.`
      : `${eur.format(n.rate)} in <strong>${esc(n.bester.name)}</strong> führen rechnerisch am nächsten ans Ziel.`;
  return `${kopf}${driveBox()}
    <div class="karte-gross"><ul class="ziel-liste">${regionen}</ul>
      <p class="meta">Der Strich im Balken zeigt das Ziel. Bis 1 Prozentpunkt Abweichung gilt als im Ziel.${frei > 0.0005 ? ` Ihre Ziele ergeben zusammen ${pct.format(1 - frei)}, ${pct.format(frei)} sind nicht verteilt.` : ''}</p></div>
    ${dauerKarte(m, ziel)}
    <details class="karte-gross"><summary>Andere Anlage für die Sparrate vergleichen</summary><p>${rate}</p>${n?.fest ? `<p>Die ${eur.format(n.fest)} im Monat für Einzelaktien sind fest und bereits eingerechnet.</p>` : ''}
      <p class="meta">Verglichen werden nur die ETFs und P2P-Kredite aus dem Sheet und nur die Aufteilung, nicht Kosten, Rendite oder Risiko.</p></details>
    <details class="karte-gross"><summary>Ziel ändern</summary>${zielFormular(ziel, ist)}</details>`;
}

const prozentText = (x) => String(+(x * 100).toFixed(4)).replace('.', ',');
const prognoseLink = () => `<a class="seitenlink" href="#prognose"><span class="name">Vermögensprognose</span><small>5, 10 und 20 Jahre</small><span aria-hidden="true">›</span></a>`;

function viewPrognose(m) {
  const annahmen = { ...PROGNOSE_STANDARD, ...einstellungen.prognose };
  const bauspar = m.bausparen.map((b) => ({ stand: b.aktuellerStand ?? 0, mindest: b.mindestguthaben ?? 0, rate: zuflussRate(m, b), daten: bausparDaten[b.zeile] }));
  const rechne = (plus = 0) => vermoegensPrognose(m, bauspar, { ...annahmen, wertpapiere: annahmen.wertpapiere + plus });
  const p = rechne();
  // Die Demowerte sind für Tausend € zu klein.
  const teiler = DEMO ? 1 : 1000;
  const stufe = DEMO ? 100 : 1000;
  const tabelle = (zeilen) => `<table class="dauer"><thead><tr><th>${DEMO ? 'in €' : 'in Tsd. €'}</th>${p.map((x) => `<th>${x.jahr ? `${x.jahr} J.` : 'Heute'}</th>`).join('')}</tr></thead><tbody>${zeilen
    .map(([name, werte, stark]) => `<tr${stark ? ' class="summe"' : ''}><th scope="row">${name}</th>${werte.map((w) => `<td>${ganz.format(w / teiler)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const spalte = (k) => p.map((x) => x[k]);
  const ende = p[p.length - 1];
  const feld = (k) => `<label class="feld"><span>${PROGNOSE_FELDER[k]} (% pro Jahr)</span><input name="${k}" autocomplete="off" value="${prozentText(annahmen[k])}"></label>`;
  return `<p><a href="#" class="zurueck">← Zurück</a></p><h1>Vermögensprognose</h1>
    <p class="meta">Modellrechnung mit gleichbleibenden Annahmen, keine Vorhersage.</p>${driveBox()}
    <div class="karte-gross"><h2>Voraussichtlicher Gesamtwert</h2>
      <p>In ${ende.jahr} Jahren rund <strong>${eurGanz.format(Math.round(ende.gesamt / stufe) * stufe)}</strong>, in heutiger Kaufkraft rund <strong>${eurGanz.format(Math.round(ende.kaufkraft / stufe) * stufe)}</strong>.</p>
      ${tabelle([['ETFs', spalte('etfs')], ['Einzelaktien', spalte('aktien')], ['Altersvorsorge', spalte('alter')], ['P2P-Kredite', spalte('p2p')], ['Bausparen', spalte('bauspar')],
    ['Gesamt', spalte('gesamt'), true], ['Heutiger Stand und Raten', spalte('eingezahlt')], ['Wertzuwachs', p.map((x) => x.gesamt - x.eingezahlt)], ['Kaufkraft heute', spalte('kaufkraft')]])}</div>
    <div class="karte-gross"><h2>Wenn die Rendite abweicht</h2>
      ${tabelle([-0.02, 0, 0.02].map((plus) => [`Gesamt bei ${prozentText(annahmen.wertpapiere + plus)} %`, rechne(plus).map((x) => x.gesamt), plus === 0]))}
      <p class="meta">Geändert wird nur die Rendite von ETFs, Einzelaktien und Altersvorsorge.</p></div>
    <details class="karte-gross"><summary>Annahmen ändern</summary><form id="prognose" novalidate>${Object.keys(PROGNOSE_FELDER).map(feld).join('')}
      <button type="submit" class="knopf">Annahmen speichern</button></form></details>
    <details class="karte-gross"><summary>So wird gerechnet</summary><ul class="meta plan">
      <li>Die Sparraten aus dem Sheet bleiben gleich und enden nur bei einem Datum in „Sparrate bis“.</li>
      <li>Bausparverträge: ${m.bausparen.map((b, i) => `${eur.format(bauspar[i].rate)} im Monat für ${esc(b.name.replace('Bausparvertrag ', ''))}`).join(', ')}, abzüglich Gebühr im Januar, bis das Mindestguthaben erreicht ist. Danach bleibt das Geld liegen. Offene Einmalzahlungen zählen nicht mit.</li>
      <li>Steuern, Kursschwankungen und Entnahmen sind nicht berücksichtigt.</li></ul></details>`;
}

// Sichtbar melden, wenn Ziele, Einstellungen und Verlauf nicht über Google Drive abgeglichen werden.
function driveBox() {
  if (!driveFehler) return '';
  const art = driveFehlerArt(driveFehler);
  const link = `https://console.cloud.google.com/apis/library/drive.googleapis.com?project=${SHEET.clientId.split('-')[0]}`;
  const hilfe = {
    api: `Die Google Drive API ist nicht aktiviert. <a href="${link}" target="_blank" rel="noopener">Jetzt aktivieren</a>, einige Minuten warten und ↻ tippen.`,
    recht: 'Die Zustimmung für App-Daten in Google Drive fehlt.<br><button id="freigabe" class="knopf" type="button">Zustimmung erteilen</button>',
    sonst: `Bitte später ↻ tippen.<br><small>${esc(driveFehler)}</small>`,
  }[art];
  return `<div class="hinweis" role="status">⚠ <strong>Kein Abgleich zwischen Ihren Geräten.</strong> Ziele, Einstellungen und Vormonatswert sind nur auf diesem Gerät gespeichert. ${hilfe}</div>`;
}

function viewStart(m) {
  const vor = waehleVormonat(monatswerte, lesenGesamt(), Date.now());
  const diff = vor ? m.gesamtMitBausparen - vor.gesamt : null;
  const vorzeichen = diff >= 0 ? '+' : '';
  // Teil der Veränderung aus eigenen Einzahlungen und Zuschüssen, der Rest ist Kursentwicklung.
  const eingezahlt = vor ? einzahlungenSeit(vor, {
    kaeufe, alter: alterDaten, bauspar: m.bausparen.map((b) => bausparDaten[b.zeile]).filter(Boolean), p2pSumme: m.p2pSumme, bausparSumme: m.bausparSumme,
  }) : 0;
  const davon = (name, wert) => `<div class="zeile"><span>${name}</span><span class="rechts">${wert > 0 ? '+' : ''}${eur.format(wert)}</span></div>`;
  const aufteilung = vor && einzahlungenBekannt ? `<div class="raten">${davon('davon eingezahlt', eingezahlt)}${davon('davon Kursentwicklung', diff - eingezahlt)}</div>` : '';
  const veraenderung = vor
    ? `${vorzeichen}${eur.format(diff)}<br><small>${vorzeichen}${pct.format(diff / vor.gesamt)}</small>`
    : '–<br><small>kein Vormonat</small>';
  return `
    ${hinweisBox(m)}
    ${driveBox()}
    <div class="hero">
      <span class="label">Gesamtwert</span>
      <span class="betrag">${eur.format(m.gesamtMitBausparen)}</span>
      ${gesamtBalken(m)}
      <div class="hero-summe">
        <div class="zeile"><span>ETFs</span><span class="rechts">${eur.format(m.etfSumme)}</span></div>
        <div class="zeile"><span>P2P-Kredite</span><span class="rechts">${eur.format(m.p2pSumme)}</span></div>
        <div class="zeile"><span>Einzelaktien</span><span class="rechts">${eur.format(m.aktienSumme)}</span></div>
        <div class="zeile"><span>Altersvorsorge</span><span class="rechts">${eur.format(m.alterSumme)}</span></div>
        <div class="zeile"><span>Bausparverträge</span><span class="rechts">${eur.format(m.bausparSumme)}</span></div>
        <div class="zeile summe"><span>Summe</span><span class="rechts">${eur.format(m.gesamtMitBausparen)}</span></div>
        <div class="zeile"><span>Veränderung zum Vormonat</span><span class="rechts">${veraenderung}</span></div>
        ${aufteilung}
        <div class="zeile"><span>Sparraten monatlich</span><span class="rechts">${eur.format([...m.etfs, ...m.p2p, ...m.aktien, ...m.altersvorsorge, ...m.bausparen].reduce((s, x) => s + (x.monatsrate ?? 0), 0))}</span></div>
        ${sparratenListe(m)}
      </div>
      ${m.stand ? `<p class="meta">Stand im Sheet: ${standText(m.stand)}</p>` : ''}
      ${m.stand && Date.now() - m.stand > 7 * 86400000 ? '<p class="warnung">Die Werte im Sheet sind älter als 7 Tage.</p>' : ''}
    </div>
    ${zielLink(m)}
    ${prognoseLink()}
    <ul class="liste">
      ${etfAufklapp(m)}
      ${p2pAufklapp(m)}
      ${aktienAufklapp(m)}
      ${alterAufklapp(m)}
      ${bausparAufklapp(m)}
    </ul>
    <p class="meta version">App-Version ${APP_VERSION}</p>`;
}

function fehlerView(err) {
  return `<h1>Daten nicht verfügbar</h1>
    <p>${esc(err.message)}</p>
    <p><a href="#einstellungen">Sheet-Link und Texte in den Einstellungen prüfen</a></p>`;
}

const inEinstellungen = () => location.hash === '#einstellungen';
const inZiel = () => location.hash === '#ziel';
// Ein Formular, in dem gerade etwas eingegeben wird, nicht überschreiben.
const inPrognose = () => location.hash === '#prognose';
const zielInArbeit = () => (inZiel() || inPrognose()) && !!document.activeElement?.closest('#ziel, #prognose');

function zeigeEinstellungen(werte = einstellungen, fehler = []) {
  main.innerHTML = DEMO ? demoSeite() : formularHtml(werte, fehler);
  window.scrollTo(0, 0);
}

function render() {
  if (inEinstellungen()) { zeigeEinstellungen(); return; }
  // Ohne Daten (z. B. zurück aus den Einstellungen vor der Anmeldung) neu laden oder Anmeldung zeigen.
  if (!model) { starten(); return; }
  main.innerHTML = inZiel() ? viewZiel(model) : inPrognose() ? viewPrognose(model) : viewStart(model);
  window.scrollTo(0, 0);
}

// Zielanteile oder Prognose-Annahmen lokal und in Drive speichern. Die Daten aus dem Sheet bleiben gleich, also nicht neu laden.
async function speichereTeil(teil) {
  // Im Demomodus gelten Eingaben nur bis zum nächsten Laden der Seite.
  if (DEMO) { einstellungen = { ...einstellungen, ...teil }; render(); return; }
  const werte = { ...leseLokal()?.werte, ...teil };
  speichereLokal({ ts: Date.now(), werte });
  einstellungen = mitStandard(werte);
  render();
  if (!accessToken) return;
  driveFehler = null;
  await einstellungenAbgleichen();
  if (driveFehler) render();
}

// Neue Einstellungen lokal und (falls angemeldet) in Drive speichern, danach neu laden.
async function uebernehmen(werte) {
  const stand = { ts: Date.now(), werte };
  speichereLokal(stand);
  einstellungen = mitStandard(werte);
  location.hash = '';
  model = null;
  main.innerHTML = '<p class="meta">Lade Daten …</p>';
  await starten();
}

// Verlauf zwischen den Geräten abgleichen: lokal und Google Drive zusammenführen, neuen Stand ergänzen.
// Schlägt Drive fehl, bleibt der lokale Verlauf erhalten.
async function verlaufAbgleichen(gesamt, ts) {
  const lokal = lesenGesamt();
  try {
    const remote = await ladeVerlauf(accessToken);
    const neu = aktualisiereVerlauf(vereinigeVerlauf(lokal, remote.liste), gesamt, ts);
    localStorage.setItem(GESAMT_KEY, JSON.stringify(neu));
    if (JSON.stringify(neu) !== JSON.stringify(remote.liste)) await speichereVerlauf(accessToken, remote.id, neu);
  } catch (err) {
    localStorage.setItem(GESAMT_KEY, JSON.stringify(aktualisiereVerlauf(lokal, gesamt, ts)));
    driveFehler = err.message;
  }
}

async function starten() {
  statusEl.textContent = 'lädt …';
  statusEl.title = '';
  driveFehler = null;
  try {
    const daten = await laden();
    model = buildModel(daten.text, einstellungen);
    monatswerte = daten.monate ?? [];
    kaeufe = daten.kaeufe ?? [];
    bausparDaten = daten.bauspar ?? {};
    alterDaten = daten.alter ?? [];
    einzahlungenBekannt = Boolean(daten.vollstaendig);
    // Ein gespeicherter Stand aus einer älteren App-Version enthält diese Daten noch nicht.
    hinweise = daten.regionen ? kontrolliere({
      kaufplan: model.kaufplan, raten: [...model.etfs, ...model.p2p, ...model.aktien], kaeufe: daten.kaeufe, alter: alterDaten,
      bauspar: model.bausparen.map((b) => ({ name: b.name, stichtag: bausparDaten[b.zeile]?.stichtag })), regionen: daten.regionen, ersterKaufmonat: SHEET.ersterKaufmonat,
    }) : [];
    // Ohne Netz schlägt auch Drive fehl. Das meldet schon der Offline-Stand.
    if (!daten.live) driveFehler = null;
    // Einen unvollständigen Gesamtwert nicht speichern, er würde den Vormonatsvergleich verfälschen.
    if (!DEMO && daten.live && model.betraegeVollstaendig) await verlaufAbgleichen(model.gesamtMitBausparen, daten.ts);
    statusEl.textContent = DEMO ? 'Demomodus' : daten.live
      ? `Stand ${zeit.format(daten.ts)}`
      : `Offline-Stand ${zeit.format(daten.ts)}`;
    if (!daten.live) statusEl.title = `Aktualisierung fehlgeschlagen: ${daten.fehler}`;
    // Ein offenes Formular nicht überschreiben, sonst gehen Eingaben verloren.
    if (!(inEinstellungen() && main.querySelector('#einstellungen')) && !zielInArbeit()) render();
  } catch (err) {
    model = null;
    statusEl.textContent = err instanceof AuthFehler ? 'Anmeldung nötig' : 'Fehler';
    if (inEinstellungen()) {
      if (!main.querySelector('#einstellungen')) zeigeEinstellungen();
      return;
    }
    main.innerHTML = err instanceof AuthFehler ? loginView(err) : fehlerView(err);
  }
}

main.addEventListener('input', (e) => {
  const form = e.target.closest('#ziel');
  if (form) zielSummeZeigen(form);
});

main.addEventListener('change', (e) => {
  if (e.target.id !== 'demo') return;
  setzeDemo(e.target.checked);
  history.replaceState(null, '', location.pathname);
  location.reload();
});

main.addEventListener('submit', async (e) => {
  const lesen = { einstellungen: leseFormular, ziel: leseZiel, prognose: lesePrognose }[e.target.id];
  if (!lesen) return;
  e.preventDefault();
  const daten = new FormData(e.target);
  const { werte, fehler, ...teil } = lesen((name) => daten.get(name));
  if (fehler) {
    // Eingaben behalten und Fehler oben anzeigen.
    e.target.parentElement.querySelector('.warnung')?.remove();
    e.target.insertAdjacentHTML('beforebegin', `<ul class="warnung">${fehler.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>`);
    if (e.target.id === 'einstellungen') window.scrollTo(0, 0);
    return;
  }
  if (werte) await uebernehmen({ ...werte, ziel: einstellungen.ziel, prognose: einstellungen.prognose });
  else await speichereTeil(teil);
});

main.addEventListener('click', async (e) => {
  if (e.target.id === 'standard') {
    if (confirm('Alle Einstellungen auf den Standard zurücksetzen? Zielaufteilung und Prognose-Annahmen bleiben erhalten.')) await uebernehmen({ ...mitStandard(), ziel: einstellungen.ziel, prognose: einstellungen.prognose });
    return;
  }
  if (!['login', 'freigabe'].includes(e.target.id)) return;
  try {
    // 'consent' fragt die Zustimmung erneut ab, auch wenn schon eine Anmeldung besteht.
    await anmelden(e.target.id === 'freigabe' ? 'consent' : '');
    starten();
  } catch (err) {
    main.innerHTML = loginView(err);
  }
});
document.getElementById('neu').addEventListener('click', starten);
window.addEventListener('hashchange', render);
starten();

if ('serviceWorker' in navigator) {
  // Übernimmt eine neue Version, die Seite einmal neu laden, damit keine alten Dateien weiterlaufen.
  // Nicht beim ersten Besuch (dann gab es vorher keinen Service Worker).
  const hatteVersion = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hatteVersion && !inEinstellungen() && !zielInArbeit()) location.reload();
  });
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
