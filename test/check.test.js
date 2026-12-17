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

// ---------- Fehlalarm A1 Richtung Lübeck (Dezember 2026) ----------
// Brücken über die A1 wurden neu gebaut. Die Baustellen liegen auf den Straßen darüber (K79, Gemeindestraße),
// wurden aber als „Sperrung auf deiner Strecke“ gezeigt.
const a1 = { ...route, id: 'a1', streets: [], roads: ['A1'] };

test('Kurze Brücken-Baustelle quer über der Strecke ist nicht „auf der Strecke“', async () => {
  const bridge = {
    id: 'sh:g',
    source: 'vbi-sh',
    category: 'sperrung',
    title: 'G · Brückenneubau',
    street: 'G',
    start: '2026-06-15T23:00:00.000Z',
    end: '2027-06-30T21:59:00.000Z',
    geometry: { type: 'LineString', coordinates: [[10.01, 53.4995], [10.01, 53.5005]] }, // 110 m quer
  };
  const r = await runCheck(a1, { now: NOW, sources: [fakeSource('vbi-sh', [bridge])] });
  assert.equal(r.sections.strecke.length, 0);
  assert.equal(r.sections.nahe.length, 1);
  assert.equal(r.sections.nahe[0].relation, 'andere');
  assert.equal(r.sections.nahe[0].severity, 'info');
  assert.notEqual(r.verdict.level, 'rot');
});

test('Punktmeldung einer anderen Straße (K79) direkt an der A1: kreuzt nur', async () => {
  const k79 = {
    id: 'sh:k79',
    source: 'vbi-sh',
    category: 'ampel',
    title: 'K79 · Brückenneubau',
    street: 'K79',
    geometry: { type: 'Point', coordinates: [10.01, 53.50005] },
  };
  const r = await runCheck(a1, { now: NOW, sources: [fakeSource('vbi-sh', [k79])] });
  assert.equal(r.sections.strecke.length, 0);
  assert.equal(r.sections.nahe[0].otherRoad, 'K79');
});

test('Lange Baustelle entlang der Strecke bleibt „auf der Strecke“', async () => {
  const along = {
    id: 'ab:1',
    source: 'autobahn',
    category: 'baustelle',
    title: 'A1 | Brückenneubau',
    street: 'A1',
    roads: ['A1'],
    geometry: { type: 'LineString', coordinates: [[10.002, 53.50001], [10.018, 53.50001]] },
  };
  const other = { ...along, id: 'x:1', source: 'x', title: 'B75 Fahrbahnsanierung', street: 'B75', roads: [] };
  const r = await runCheck(a1, { now: NOW, sources: [fakeSource('autobahn', [along]), fakeSource('x', [other])] });
  // Auch eine fremde Straßennummer bleibt auf der Strecke, wenn sie lange parallel verläuft (sicher ist sicher)
  assert.equal(r.sections.strecke.length, 2);
});

test('Meldungen verschiedener Straßen werden nie zusammengelegt', async () => {
  const a = { ...closureTomtom, id: 'tomtom:a1', title: 'A1: Baustelle', street: 'A1', roads: ['A1'], category: 'baustelle' };
  const b = { ...closureCity, id: 'sh:g2', source: 'vbi-sh', title: 'G · Brückenneubau', street: 'G' };
  const r = await runCheck(a1, { now: NOW, sources: [fakeSource('tomtom', [a]), fakeSource('vbi-sh', [b])] });
  const all = Object.values(r.sections).flat();
  assert.equal(all.length, 2);
  assert.ok(all.every((g) => g.conflictInfo.length === 0));
});

test('Sperrung nur in einem Zeitfenster: vorher „geplant“ mit Fensterzeiten', async () => {
  const win = {
    ...closureCity,
    id: 'ab:a226',
    source: 'autobahn',
    title: 'A226 | Lübeck-Dänischburg - Lübeck-Siems',
    street: 'A1',
    start: '2026-12-20T11:00:00.000Z',
    end: '2026-12-20T22:59:59.000Z',
    windows: [{ start: '2026-12-20T11:00:00.000Z', end: '2026-12-20T13:00:00.000Z' }],
  };
  const r = await runCheck(route, { now: NOW, sources: [fakeSource('autobahn', [win])] });
  assert.equal(r.sections.strecke.length, 0);
  assert.equal(r.sections.geplant.length, 1);
  assert.equal(r.sections.geplant[0].end, '2026-12-20T13:00:00.000Z');
  const during = await runCheck(route, { now: Date.parse('2026-12-20T12:00:00Z'), sources: [fakeSource('autobahn', [win])] });
  assert.equal(during.sections.strecke.length, 1);
  const after = await runCheck(route, { now: Date.parse('2026-12-20T14:00:00Z'), sources: [fakeSource('autobahn', [win])] });
  assert.equal(Object.values(after.sections).flat().length, 0);
});

test('Quelle sagt „kommt noch“, nennt aber keinen Beginn: nicht als aktuell zeigen', async () => {
  const fut = { ...closureCity, id: 'ab:f', source: 'autobahn', start: null, end: null, future: true };
  const r = await runCheck(route, { now: NOW, sources: [fakeSource('autobahn', [fut])] });
  assert.equal(r.sections.strecke.length, 0);
  assert.equal(r.sections.geplant.length, 1);
});
