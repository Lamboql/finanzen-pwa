import { test } from 'node:test';
import assert from 'node:assert/strict';
import { vereinigeVerlauf, vormonatsWert } from '../js/parse.js';

test('vereinigeVerlauf führt Listen zusammen, sortiert und entfernt Doppelte', () => {
  const lokal = [{ ts: 2, gesamt: 20 }, { ts: 4, gesamt: 40 }];
  const remote = [{ ts: 1, gesamt: 10 }, { ts: 2, gesamt: 20 }, { ts: 3, gesamt: 30 }];
  assert.deepEqual(vereinigeVerlauf(lokal, remote), [
    { ts: 1, gesamt: 10 }, { ts: 2, gesamt: 20 }, { ts: 3, gesamt: 30 }, { ts: 4, gesamt: 40 },
  ]);
});

test('vereinigeVerlauf verwirft ungültige Einträge', () => {
  assert.deepEqual(vereinigeVerlauf([{ ts: 'x', gesamt: 1 }, null], [{ ts: 5, gesamt: 50 }]), [{ ts: 5, gesamt: 50 }]);
});

test('Vormonatswert ist auf allen Geräten gleich, wenn die Listen gleich sind', () => {
  const jetzt = Date.UTC(2026, 11, 23);
  const geraetA = vereinigeVerlauf([{ ts: Date.UTC(2026, 10, 15), gesamt: 50000 }], []);
  const geraetB = vereinigeVerlauf([{ ts: Date.UTC(2026, 11, 2), gesamt: 55000 }], geraetA);
  assert.equal(vormonatsWert(geraetA, jetzt).gesamt, 50000);
  assert.equal(vormonatsWert(geraetB, jetzt).gesamt, 50000);
});
