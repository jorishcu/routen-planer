// Prüft die Logik des Checks mit nachgebauten Quellen (ohne Netzwerk).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runCheck } from '../docs/core/check.js';

const NOW = Date.parse('2026-12-16T06:30:00Z');
const route = {
  id: 'test',
  name: 'Teststrecke',
  waypoints: [
    { label: 'A', position: [10.0, 53.5] },
    { label: 'B', position: [10.02, 53.5] },
  ],
  coords: [
    [10.0, 53.5],
    [10.01, 53.5],
    [10.02, 53.5],
  ],
  streets: ['Teststraße', 'Hauptstraße'],
  roads: [],
  corridorM: 300,
};

function fakeSource(id, incidents, extra = {}) {
  return {
    id,
    label: `Quelle ${id}`,
    provider: id,
    license: '-',
    appliesTo: () => true,
    fetch: async () => ({ incidents, dataUpdated: '2026-12-16T06:00:00.000Z', ...extra }),
  };
}

const failing = {
  id: 'kaputt',
  label: 'Kaputte Quelle',
  appliesTo: () => true,
  fetch: async () => {
    throw new Error('Nicht erreichbar (ECONNRESET)');
  },
};

const closureTomtom = {
  id: 'tomtom:1',
  source: 'tomtom',
  category: 'sperrung',
  title: 'Gesperrt · Teststraße',
  street: 'Teststraße',
  start: '2026-12-14T05:00:00.000Z',
  end: '2026-12-18T17:00:00.000Z',
  geometry: { type: 'LineString', coordinates: [[10.004, 53.5], [10.006, 53.5]] },
};
const closureCity = {
  id: 'stadt:1',
  source: 'stadt',
  category: 'sperrung',
  title: 'Sperrung Teststraße',
  street: 'Teststraße',
  start: '2026-12-14T05:00:00.000Z',
  end: '2026-12-18T17:00:00.000Z',
  geometry: { type: 'Point', coordinates: [10.0052, 53.5001] },
  pointOnly: true,
};

test('Dieselbe Sperrung aus zwei Quellen wird nur einmal gezeigt', async () => {
  const live = { travelTimeS: 600, trafficDelayS: 0, noTrafficTimeS: 600, deviation: 0 };
  const r = await runCheck(route, {
    now: NOW,
    sources: [fakeSource('tomtom', [closureTomtom], { meta: { live } }), fakeSource('stadt', [closureCity])],
  });
  assert.equal(r.sections.strecke.length, 1);
  const g = r.sections.strecke[0];
  assert.deepEqual(g.sources.sort(), ['stadt', 'tomtom']);
  assert.equal(g.severity, 'rot');
  assert.equal(r.verdict.level, 'rot');
  assert.equal(r.contradictions.length, 0); // TomTom kennt die Sperrung, also kein Widerspruch
});

test('Widerspruch: TomTom meldet frei, eine andere Quelle eine Baustellenampel', async () => {
  const live = { travelTimeS: 600, trafficDelayS: 0, noTrafficTimeS: 600, deviation: 0 };
  const ampel = {
    ...closureCity,
    id: 'stadt:2',
    category: 'ampel',
    title: 'Baustellenampel Hauptstraße',
    street: 'Hauptstraße',
    geometry: { type: 'Point', coordinates: [10.015, 53.5] },
  };
  const r = await runCheck(route, {
    now: NOW,
    sources: [fakeSource('tomtom', [], { meta: { live } }), fakeSource('stadt', [ampel])],
  });
  assert.equal(r.verdict.level, 'gelb');
  assert.equal(r.contradictions.length, 1);
  assert.match(r.contradictions[0], /TomTom: freie Fahrt.*Baustellenampel/);
  // Die Meldung selbst trägt den Widerspruch, damit die App ihn dort erklären kann
  assert.deepEqual(r.sections.strecke[0].conflictInfo.map((c) => c.kind), ['tomtom-frei']);
});

test('Ausgefallene Quelle: nie einfach "alles frei"', async () => {
  const r = await runCheck(route, { now: NOW, sources: [fakeSource('stadt', []), failing] });
  assert.equal(r.verdict.level, 'unsicher');
  assert.equal(r.verdict.incomplete, true);
  const s = r.sources.find((x) => x.id === 'kaputt');
  assert.equal(s.status, 'fehler');
  assert.match(s.message, /ECONNRESET/);
});

test('Alle Quellen ok und nichts gefunden: grün', async () => {
  const r = await runCheck(route, { now: NOW, sources: [fakeSource('stadt', [])] });
  assert.equal(r.verdict.level, 'gruen');
});

test('Vergangene Meldungen fallen weg, geplante werden gezeigt', async () => {
  const past = { ...closureCity, id: 'p', end: '2026-12-01T00:00:00.000Z' };
  const planned = { ...closureCity, id: 'g', start: '2026-12-20T05:00:00.000Z', end: '2026-12-22T17:00:00.000Z' };
  const farFuture = { ...closureCity, id: 'f', start: '2027-06-01T05:00:00.000Z', end: '2027-06-02T17:00:00.000Z' };
  const r = await runCheck(route, { now: NOW, sources: [fakeSource('stadt', [past, planned, farFuture])] });
  assert.equal(r.sections.strecke.length, 0);
  assert.equal(r.sections.geplant.length, 1);
  assert.equal(r.laterCount, 1);
  assert.equal(r.verdict.level, 'gruen');
});

test('Punktmeldung abseits, aber auf einer Straße der Strecke', async () => {
  const far = {
    ...closureCity,
    id: 'x',
    category: 'baustelle',
    title: 'Hauptstraße / Leitungsbau',
    street: 'Hauptstraße',
    geometry: { type: 'Point', coordinates: [10.01, 53.506] }, // ca. 670 m neben der Strecke
  };
  const r = await runCheck(route, { now: NOW, sources: [fakeSource('stadt', [far])] });
  assert.equal(r.sections.strecke.length, 1);
  assert.equal(r.sections.strecke[0].relation, 'strasse');
  assert.match(r.sections.strecke[0].notes[0], /genaue Lage unsicher/);
});

test('TomTom schickt heute woanders lang', async () => {
  const live = { travelTimeS: 900, trafficDelayS: 240, noTrafficTimeS: 600, deviation: 0.4 };
  const r = await runCheck(route, { now: NOW, sources: [fakeSource('tomtom', [], { meta: { live } })] });
  assert.equal(r.verdict.level, 'gelb');
  assert.ok(r.contradictions.some((c) => /andere Strecke/.test(c)));
  assert.ok(r.verdict.reasons.some((x) => /4 min Verzögerung/.test(x)));
});

test('Nicht zuständige Quellen werden übersprungen', async () => {
  const skip = { ...fakeSource('mv', []), appliesTo: () => 'Strecke liegt nicht im Gebiet' };
  const r = await runCheck(route, { now: NOW, sources: [fakeSource('stadt', []), skip] });
  assert.equal(r.sources.find((s) => s.id === 'mv').status, 'uebersprungen');
  assert.equal(r.verdict.level, 'gruen');
});

test('Quellen uneinig über Art und Ende: als Daten für die Erklärung', async () => {
  const a = { ...closureTomtom, id: 'tomtom:9', end: '2026-12-18T17:00:00.000Z' };
  const b = { ...closureTomtom, id: 'stadt:9', source: 'stadt', category: 'baustelle', title: 'Baustelle Teststraße', end: '2026-12-20T17:00:00.000Z' };
  const r = await runCheck(route, { now: NOW, sources: [fakeSource('tomtom', [a]), fakeSource('stadt', [b])] });
  const g = r.sections.strecke[0];
  assert.equal(g.items.length, 2);
  assert.deepEqual(g.conflictInfo.map((c) => c.kind).sort(), ['art', 'ende']);
  const art = g.conflictInfo.find((c) => c.kind === 'art');
  assert.deepEqual(art.parts.map((p) => p.value).sort(), ['Baustelle', 'Sperrung']);
});
