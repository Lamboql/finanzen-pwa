// Zielaufteilung: Vergleich der Regionen, P2P-Kredite und Einzelaktien mit den eigenen Zielanteilen. Nur Berechnung, keine Anzeige.
// Diese Ziele werden eingegeben.
export const ZIEL_FELDER = { usa: 'USA', em: 'Schwellenländer', europa: 'Europa', p2p: 'P2P-Kredite', aktien: 'Einzelaktien', rest: 'Rest' };
const ZIEL_TEILE = Object.keys(ZIEL_FELDER);

// Namen der Anteile, die in älteren gespeicherten Zielen noch fehlen und ergänzt werden müssen.
export const fehlendeZiele = (ziel) => Object.keys(ZIEL_FELDER).filter((k) => k !== 'rest' && !Number.isFinite(ziel?.[k])).map((k) => ZIEL_FELDER[k]);
export const zielVollstaendig = (ziel) => !!ziel && !fehlendeZiele(ziel).length;

// Bis zu dieser Abweichung (Anteil, 0,01 = 1 Prozentpunkt) gilt eine Region als im Ziel.
export const TOLERANZ = 0.01;
export const imZiel = (ist, soll) => Math.abs(ist - soll) <= TOLERANZ + 1e-9;

// Ältere gespeicherte Ziele haben keinen Rest: dort gilt wie früher die Differenz bis 100 %.
export const mitRest = (ziel) => ({ ...ziel, rest: ziel.rest ?? Math.max(0, 1 - ziel.usa - ziel.em - ziel.europa - ziel.p2p - (ziel.aktien ?? 0)) });

// Beträge für den Vergleich: ETFs, P2P-Kredite und Einzelaktien, ohne Altersvorsorge.
export function zielBetraege({ etfs, p2p, aktien }) {
  const kapital = (liste) => liste.reduce((s, x) => s + x.kapital, 0);
  const summe = (k) => etfs.reduce((s, e) => s + e.kapital * e[k], 0);
  return { usa: summe('usa'), em: summe('em'), europa: summe('europa'), rest: summe('rest'), p2p: kapital(p2p), aktien: kapital(aktien) };
}

export function vergleicheZiel(verteilung, ziel) {
  const soll = mitRest(ziel);
  const basis = ZIEL_TEILE.reduce((s, k) => s + verteilung[k], 0);
  const zeilen = ZIEL_TEILE.map((k) => {
    const ist = basis ? verteilung[k] / basis : 0;
    return { k, ist, soll: soll[k], abweichung: ist - soll[k], betrag: verteilung[k] - soll[k] * basis };
  });
  return { basis, zeilen };
}

// Sparrate einer Anlage n Monate nach dem laufenden Monat. Nach dem Datum "Sparrate bis" ist sie 0.
export function rateIn(anlage, jetzt, n) {
  const d = new Date(jetzt);
  const monatsStart = Date.UTC(d.getFullYear(), d.getMonth() + n, 1);
  return anlage.rateBis && monatsStart > anlage.rateBis ? 0 : anlage.monatsrate ?? 0;
}

// Entwicklung der Anteile mit dem jetzigen Sparplan, ohne Kursänderungen und Verkäufe. Die erste Rate fällt im Folgemonat an.
// anteile[n] = Anteile nach n Monaten. erreicht = erster Monat, in dem alle Anteile im Ziel sind (0 = schon jetzt),
// verlassen = erster Monat danach, in dem das nicht mehr gilt. Ohne Treffer jeweils null.
export function sparplanVerlauf({ etfs, p2p, aktien }, ziel, jetzt = Date.now(), monate = 360) {
  const soll = mitRest(ziel);
  const stand = zielBetraege({ etfs, p2p, aktien });
  const anteile = [];
  let erreicht = null;
  let verlassen = null;
  for (let n = 0; n <= monate; n++) {
    if (n > 0) {
      for (const e of etfs) for (const k of ['usa', 'em', 'europa', 'rest']) stand[k] += rateIn(e, jetzt, n) * e[k];
      for (const x of p2p) stand.p2p += rateIn(x, jetzt, n);
      for (const x of aktien) stand.aktien += rateIn(x, jetzt, n);
    }
    const summe = ZIEL_TEILE.reduce((s, k) => s + stand[k], 0);
    const a = Object.fromEntries(ZIEL_TEILE.map((k) => [k, summe ? stand[k] / summe : 0]));
    anteile.push(a);
    const passt = ZIEL_TEILE.every((k) => imZiel(a[k], soll[k]));
    if (passt && erreicht === null) erreicht = n;
    if (!passt && erreicht !== null && verlassen === null) verlassen = n;
  }
  return { anteile, erreicht, verlassen };
}

// Welche vorhandene Anlage (ETF oder P2P) bringt die Aufteilung mit der monatlichen Rate am nächsten ans Ziel?
// Die Raten für Einzelaktien sind fest: Sie fließen immer dorthin und stehen nicht zur Wahl.
// Abstand = Summe der absoluten Abweichungen in Euro nach allen Raten. Ohne frei wählbare Rate: null.
export function naechsteRate({ etfs, p2p, aktien }, ziel, jetzt = Date.now()) {
  const anlagen = [
    ...etfs.map((e) => ({ ...e, monatsrate: rateIn(e, jetzt, 1), p2p: 0, aktien: 0 })),
    ...p2p.map((x) => ({ name: x.name, monatsrate: rateIn(x, jetzt, 1), usa: 0, em: 0, europa: 0, rest: 0, p2p: 1, aktien: 0 })),
  ];
  const rate = anlagen.reduce((s, a) => s + a.monatsrate, 0);
  if (!(rate > 0)) return null;
  const fest = aktien.reduce((s, x) => s + rateIn(x, jetzt, 1), 0);
  const stand = zielBetraege({ etfs, p2p, aktien });
  stand.aktien += fest;
  const soll = mitRest(ziel);
  const basis = ZIEL_TEILE.reduce((s, k) => s + stand[k], 0) + rate;
  const abstand = (zufluss) => ZIEL_TEILE.reduce((s, k) => s + Math.abs(stand[k] + zufluss(k) - soll[k] * basis), 0);
  const liste = anlagen
    .map((a) => ({ anlage: a, abstand: abstand((k) => rate * a[k]) }))
    .sort((x, y) => x.abstand - y.abstand);
  const jetziger = abstand((k) => anlagen.reduce((s, a) => s + a.monatsrate * a[k], 0));
  // Weniger als 1 € Unterschied zählt nicht als Verbesserung.
  return { rate, fest, bester: liste[0].anlage, jetzigerPasst: jetziger - liste[0].abstand < 1 };
}

// Prozenteingabe ("55", "12,5", "10 %") als Zahl, sonst NaN.
function prozentZahl(wert) {
  const s = String(wert ?? '').replace(/[\s%]/g, '').replace(',', '.');
  const n = Number(s);
  return s !== '' && n >= 0 && n <= 100 ? n : NaN;
}

// Summe für die Anzeige beim Tippen. Leere und ungültige Felder zählen nicht mit.
export function zielSumme(wert) {
  const summe = Object.keys(ZIEL_FELDER).reduce((s, k) => s + (prozentZahl(wert(k)) || 0), 0);
  return { summe, zuViel: summe > 100 + 1e-9 };
}

// Ergebnis: { ziel } oder { fehler: [..] }. Zusammen sind höchstens 100 % erlaubt.
export function leseZiel(wert) {
  const prozent = Object.keys(ZIEL_FELDER).map((k) => [k, prozentZahl(wert(k))]);
  const fehler = prozent.filter(([, n]) => Number.isNaN(n)).map(([k]) => `${ZIEL_FELDER[k]}: bitte eine Zahl von 0 bis 100 eingeben.`);
  if (!fehler.length && zielSumme(wert).zuViel) fehler.push('Die Anteile ergeben zusammen mehr als 100 %.');
  return fehler.length ? { fehler } : { ziel: Object.fromEntries(prozent.map(([k, n]) => [k, n / 100])) };
}
