import test from 'node:test';
import assert from 'node:assert/strict';
import { demoDaten, demoEinstellungen } from '../js/demo.js';
import { buildModel } from '../js/parse.js';
import { einzahlungenSeit } from '../js/kontrolle.js';
import { waehleVormonat } from '../js/abgleich.js';
import { vermoegensPrognose } from '../js/prognose.js';

const zeiten = [Date.UTC(2027, 0, 1, 12), Date.UTC(2027, 1, 28, 12), Date.UTC(2028, 11, 31, 12)];

test('Demomodus: vollständiges Modell ohne Hinweise, alle Beträge unter 10.000 €', () => {
  for (const jetzt of zeiten) {
    const d = demoDaten(jetzt);
    const m = buildModel(d.text, demoEinstellungen());
    assert.deepEqual(m.pruefungen.filter((p) => !p.ok), []);
    assert.deepEqual([m.etfs.length, m.p2p.length, m.aktien.length, m.altersvorsorge.length, m.bausparen.length], [3, 1, 1, 1, 2]);
    assert.ok(m.gesamtMitBausparen > 1000);
    const bauspar = m.bausparen.map((b) => ({ stand: b.aktuellerStand, mindest: b.mindestguthaben, rate: d.bauspar[b.zeile].rate, daten: d.bauspar[b.zeile] }));
    // Die App zeigt auch eine Variante mit 7 % Rendite.
    for (const z of vermoegensPrognose(m, bauspar, { wertpapiere: 0.07 }, jetzt)) for (const [k, w] of Object.entries(z)) if (k !== 'jahr') assert.ok(w <= 10000, `${k} ${w}`);
  }
});

test('Demomodus: Veränderung zum Vormonat ist aufgeteilt', () => {
  for (const jetzt of zeiten) {
    const d = demoDaten(jetzt);
    const m = buildModel(d.text, demoEinstellungen());
    const vor = waehleVormonat(d.monate, [], jetzt);
    const eingezahlt = einzahlungenSeit(vor, { kaeufe: d.kaeufe, alter: d.alter, bauspar: Object.values(d.bauspar), p2pSumme: m.p2pSumme, bausparSumme: m.bausparSumme }, jetzt);
    assert.equal(eingezahlt, 19);
    assert.ok(Math.abs(m.gesamtMitBausparen - vor.gesamt - eingezahlt - 18.4) < 1e-6);
  }
});
