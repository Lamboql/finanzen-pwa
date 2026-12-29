// Veränderung zum Vormonat aufteilen und das Sheet auf fehlende oder veraltete Einträge prüfen. Nur Berechnung, keine Anzeige.
const TAG = 86400000;
const datum = (tag) => Math.round((tag - 25569) * TAG); // Tageszahl aus dem Sheet → Zeitstempel (UTC)
const zahl = (x) => (typeof x === 'number' ? x : 0);
// Heutiger Tag (Ortszeit) als UTC-Zeitstempel, damit er zu den Tagen aus dem Sheet passt.
const heute = (jetzt) => { const d = new Date(jetzt); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };
const monat = (ts) => new Date(ts).toISOString().slice(0, 7);
const tagText = (ts) => new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }).format(ts);
const monatText = (ts) => new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(ts);

// Blatt "Altersvorsorge": Zeilen [Anlage, Stand, Stichtag, Rate, Zahltag]
export const leseAlter = (zeilen) => (zeilen ?? []).filter((z) => z[0])
  .map((z) => ({ name: String(z[0]).trim(), stichtag: zahl(z[2]) ? datum(z[2]) : null, rate: zahl(z[3]), zahltag: zahl(z[4]) || 1 }));

// Blatt "Regionen": Zeilen [Kürzel, vier Anteile, Stand, Quelle]. Nur Zeilen mit Internetadresse werden automatisch aktualisiert.
export const leseRegionen = (zeilen) => (zeilen ?? []).filter((z) => z[0] && String(z[6] ?? '').startsWith('https://'))
  .map((z) => ({ kuerzel: String(z[0]), stand: zahl(z[5]) ? datum(z[5]) : null }));

// Alle Zahltage nach dem Tag "von" bis einschließlich heute.
export function zahltage(von, jetzt, zahltag) {
  const start = Math.floor(von / TAG) * TAG;
  const ende = heute(jetzt);
  const d = new Date(start);
  const liste = [];
  for (let n = 0; ; n++) {
    const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, zahltag || 1);
    if (t > ende) return liste;
    if (t > start) liste.push(t);
  }
}

// Einzahlungen seit dem Vormonatswert. Der Rest der Veränderung ist Kursentwicklung.
// Bausparen und P2P haben keinen Kurs: Sind die Teilsummen gespeichert, zählt dort die ganze Änderung als Einzahlung.
export function einzahlungenSeit(vor, { kaeufe, alter, bauspar, p2pSumme, bausparSumme }, jetzt = Date.now()) {
  const ausKaeufen = kaeufe.filter((k) => k.ts > vor.ts && k.ts <= heute(jetzt) && k.stueck)
    .reduce((s, k) => s + Math.sign(k.stueck) * (Math.abs(k.betrag) || Math.abs(k.stueck) * k.kurs), 0);
  const ausAlter = alter.reduce((s, a) => s + a.rate * zahltage(vor.ts, jetzt, a.zahltag).length, 0);
  const ausBauspar = Number.isFinite(vor.bauspar) ? bausparSumme - vor.bauspar
    : bauspar.reduce((s, b) => s + zahltage(vor.ts, jetzt, b.zahltag).reduce((x, t) => x + b.rate - (new Date(t).getUTCMonth() === 0 ? b.gebuehr : 0), 0), 0);
  const ausP2p = Number.isFinite(vor.p2p) ? p2pSumme - vor.p2p : 0;
  return ausKaeufen + ausAlter + ausBauspar + ausP2p;
}

// Hinweise auf fehlende oder veraltete Einträge. kaeufe = null: Blatt nicht lesbar, dann keine Prüfung.
export function kontrolliere({ kaufplan, raten, kaeufe, alter, bauspar, regionen, ersterKaufmonat }, jetzt = Date.now()) {
  const t = heute(jetzt);
  const alterTage = (ts) => (t - ts) / TAG;
  const texte = [];
  if (kaeufe) {
    // Das Skript trägt Käufe am Abend des 1. ein. Zwei Tage Spielraum.
    if (monat(t) >= ersterKaufmonat && new Date(t).getUTCDate() >= 3) {
      const diesen = kaeufe.filter((k) => monat(k.ts) === monat(t));
      for (const p of kaufplan) {
        if (p.rateBis && monat(p.rateBis) < monat(t)) continue;
        const mehrfach = kaufplan.filter((x) => x.kuerzel === p.kuerzel).length > 1;
        if (!diesen.some((k) => k.kuerzel === p.kuerzel && (!mehrfach || k.anlage.trim() === p.name))) texte.push(`${p.name}: Der Kauf für ${monatText(t)} fehlt im Blatt „Käufe“. Läuft das Skript im Sheet noch?`);
      }
    }
    for (const k of kaeufe) if (k.betrag > 0 && !k.stueck && !k.kurs && alterTage(k.ts) > 7) texte.push(`${k.anlage || k.kuerzel}: Für den Kauf vom ${tagText(k.ts)} fehlt noch der Kurs im Blatt „Käufe“.`);
  }
  for (const [liste, blatt] of [[alter, 'Altersvorsorge'], [bauspar, 'Bausparen']]) {
    for (const x of liste) if (x.stichtag && alterTage(x.stichtag) > 365) texte.push(`${x.name}: Der Stand vom ${tagText(x.stichtag)} ist älter als 12 Monate. Bitte im Blatt „${blatt}“ Stand und Stichtag aus dem letzten Auszug eintragen.`);
  }
  for (const x of raten) {
    if (!x.rateBis || !(x.monatsrate > 0)) continue;
    if (x.rateBis < t) texte.push(`${x.name}: Die Sparrate ist seit ${tagText(x.rateBis)} beendet. Bitte Datum verlängern oder Rate auf 0 setzen.`);
    else if (-alterTage(x.rateBis) <= 31) texte.push(`${x.name}: Die Sparrate endet am ${tagText(x.rateBis)}. Soll sie weiterlaufen, bitte das Datum im Sheet ändern.`);
  }
  const alt = regionen.filter((r) => !r.stand || alterTage(r.stand) > 30);
  if (alt.length) texte.push(`Länderanteile seit über 30 Tagen nicht aktualisiert: ${alt.map((r) => r.kuerzel).join(', ')}.`);
  return texte;
}
