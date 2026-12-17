// Prüft, ob die Antworten der Quellen richtig gelesen werden.
// Die Testdaten in test/fixtures sind gekürzte echte Antworten vom 16.12.2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseBaustelle, parseEnergienetze } from '../docs/core/sources/hamburg.js';
import { parseLineLayer, parseMV, parseFHH, parseDetour, fixHamburgText } from '../docs/core/sources/vbi-nord.js';
import { parseAutobahnItem, parseAutobahnTimes, motorwaysOf } from '../docs/core/sources/autobahn.js';
import { parseWarnings, routeLineForQuery } from '../docs/core/sources/dwd.js';
import { parseTomtomIncident } from '../docs/core/sources/tomtom.js';
import { parseRouteResponse } from '../docs/core/tomtom.js';
import { classifyText, roadRefs, timing } from '../docs/core/incident.js';

const fx = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));

test('Kategorien aus Freitext', () => {
  assert.equal(classifyText('in beiden Richtungen gesperrt'), 'sperrung');
  assert.equal(classifyText('halbseitig gesperrt, Blockabfertigung, provisorische Ampelanlagen'), 'ampel');
  assert.equal(classifyText('halbseitig gesperrt'), 'spur');
  assert.equal(classifyText('Fahrbahnerneuerung'), 'baustelle');
  assert.equal(classifyText('Stau zwischen A und B'), 'stau');
});

test('Hamburg: Baustelle (auch mit vertauschten Achsen)', () => {
  const f = fx('hamburg-baustelle.geojson').features[0];
  const inc = parseBaustelle(f);
  assert.equal(inc.title, 'Vierlandenstraße / Fahrbahnerneuerung');
  assert.equal(inc.street, 'Vierlandenstraße');
  // Die Testdaten haben [Breite, Länge]; der Parser dreht das um
  assert.ok(inc.geometry.coordinates[0] < 11 && inc.geometry.coordinates[1] > 53);
  assert.equal(inc.start, '2026-05-03T22:00:00.000Z');
  assert.equal(inc.end, '2027-11-30T22:59:59.000Z');
  // "kurzzeitige Vollsperrungen" ist keine aktuelle Sperrung
  assert.notEqual(inc.category, 'sperrung');
  assert.ok(inc.notes.length === 1);
  assert.match(inc.description, /Umleitung: .*Weidenbaumsweg/);
});

test('Hamburg: Energienetze', () => {
  const inc = parseEnergienetze(fx('hamburg-energienetze.geojson').features[0]);
  assert.equal(inc.street, 'Weidenbaumsweg');
  assert.equal(inc.category, 'baustelle');
  assert.ok(inc.end.startsWith('2026-06-01'));
});

test('LBV.SH: Hamburger Verkehrsmeldungen mit fehlenden Leerzeichen', () => {
  assert.equal(
    fixHamburgText('Hamburg, Achterdwarszwischen Grabendamm und Dwarstwietgesperrt, Kraneinsatz'),
    'Hamburg, Achterdwars zwischen Grabendamm und Dwarstwiet gesperrt, Kraneinsatz'
  );
  const list = fx('vbi-fhh.geojson').features.map(parseFHH);
  const achter = list.find((i) => i.street === 'Achterdwars');
  assert.ok(achter);
  assert.equal(achter.category, 'sperrung');
  assert.equal(achter.end, '2026-12-18T17:00:00.000Z');
  const lohbr = list.find((i) => i.street.startsWith('Lohbrügger'));
  assert.equal(lohbr.category, 'ampel');
});

test('LBV.SH: Schleswig-Holstein, MV, Autobahn, Umleitungen', () => {
  const sh = fx('vbi-baustellen_sh.geojson').features.map((f) => parseLineLayer(f, 'vbi-sh', 'SH'));
  assert.equal(sh[0].category, 'sperrung'); // "Vollsperrung"
  assert.equal(sh[0].start, '2026-06-22T23:00:00.000Z');
  assert.equal(sh[0].geometry.type, 'MultiLineString');
  const mv = fx('vbi-baustellen_mv.geojson').features.map(parseMV);
  assert.equal(mv[0].category, 'spur'); // "zeitweise halbseitige Sperrung"
  assert.ok(mv[0].end.startsWith('2027-05-31'));
  const ab = fx('vbi-baustellen_autobahn.geojson').features.map((f) => parseLineLayer(f, 'vbi-autobahn', 'Autobahn'));
  assert.equal(ab[0].start, '2026-10-28T16:00:00.000Z');
  const um = fx('vbi-umleitungsstrecken.geojson').features.map(parseDetour);
  assert.equal(um[0].category, 'umleitung');
});

test('Autobahn-API', () => {
  assert.deepEqual(motorwaysOf({ roads: ['A1', 'A 7', 'B5', 'E22', 'A1'] }), ['A1', 'A7']);
  const items = fx('autobahn-a1-roadworks.json').roadworks.map((i) => parseAutobahnItem(i, 'roadworks', 'A1'));
  assert.equal(items[0].geometry.type, 'LineString');
  assert.equal(items[0].start, '2026-09-07T22:00:00.000Z');
  assert.equal(items[0].end, '2026-12-18T23:00:00.000Z'); // "Ende: 19.12.26 um 00:00 Uhr"
});

test('Autobahn-API: eigene Autobahn, Zeitfenster und Gesamtende aus dem Text', () => {
  // Echte Meldung aus der Liste der A1 (gehört aber zur A226): ohne startTimestamp, nur „future“
  const item = {
    title: 'A226 | Lübeck-Dänischburg - Lübeck-Siems',
    subtitle: 'Travemünde Richtung Lübeck',
    future: true,
    isBlocked: 'false',
    coordinate: { lat: '53.913', long: '10.754' },
    description: [
      'Vollsperrung',
      'A226 Travemünde Richtung Lübeck',
      'zwischen Lübeck-Dänischburg und Lübeck-Siems',
      '20.12.26 von 12:00 bis 14:00 Uhr',
      '(Ende der Gesamtmaßnahme: 20.12.26)',
    ],
  };
  const p = parseAutobahnItem(item, 'closure', 'A1');
  assert.equal(p.street, 'A226');
  assert.deepEqual(p.roads, ['A226']);
  assert.equal(p.category, 'sperrung');
  assert.equal(p.start, '2026-12-20T11:00:00.000Z');
  assert.deepEqual(p.windows, [{ start: '2026-12-20T11:00:00.000Z', end: '2026-12-20T13:00:00.000Z' }]);
  assert.equal(timing(p, new Date('2026-12-17T10:00:00Z')), 'geplant');
  assert.equal(timing(p, new Date('2026-12-20T11:30:00Z')), 'aktiv');
  assert.equal(timing(p, new Date('2026-12-20T13:30:00Z')), 'vorbei');

  const t = parseAutobahnTimes([
    'Beginn: 18.12.26 um 22:00 Uhr',
    '18.12.26 22:00 bis zum 19.12.26 05:00 Uhr.',
    '19.12.26 von 22:00 bis 05:00 Uhr',
  ]);
  assert.equal(t.start, '2026-12-18T21:00:00.000Z');
  assert.equal(t.windows.length, 2);
  assert.equal(t.windows[1].end, '2026-12-20T04:00:00.000Z'); // über Mitternacht
  assert.equal(t.end, '2026-12-20T04:00:00.000Z');
});

test('Straßennummern aus Meldungen', () => {
  assert.deepEqual([...roadRefs('K79 · Brückenneubau')], ['K79']);
  assert.deepEqual([...roadRefs('G')], ['G']);
  assert.deepEqual([...roadRefs('A 1 Richtung Lübeck, Abfahrt B 75')], ['A1', 'B75']);
  assert.deepEqual([...roadRefs('Baustelle Lohbrügger Landstraße, km 12')], []);
});

test('DWD: Warnungen zusammenfassen, Abfrage mit Breite vor Länge', () => {
  const w = parseWarnings(fx('dwd-warnung.json').features);
  assert.equal(w.length, 1);
  assert.equal(w[0].category, 'wetter');
  assert.match(w[0].title, /WINDBÖEN/);
  assert.equal(w[0].relationOverride.relation, 'strecke');
  assert.equal(routeLineForQuery([[10.2, 53.4], [10.3, 53.5]]), '53.40000 10.20000, 53.50000 10.30000');
});

test('TomTom: Verkehrsmeldung und Route', () => {
  const inc = parseTomtomIncident({
    type: 'Feature',
    geometry: { type: 'LineString', coordinates: [[10.2, 53.48], [10.201, 53.481]] },
    properties: {
      id: 'abc',
      iconCategory: 8,
      magnitudeOfDelay: 4,
      events: [{ description: 'Gesperrt', code: 401, iconCategory: 8 }, { description: 'Baustelle', code: 701 }],
      startTime: '2026-12-14T04:38:15Z',
      endTime: '2026-12-18T17:00:00Z',
      from: 'Sander Damm',
      to: 'Sander Damm',
      length: 133,
      delay: 0,
      timeValidity: 'present',
    },
  });
  assert.equal(inc.category, 'sperrung');
  assert.equal(inc.street, 'Sander Damm');
  assert.equal(inc.end, '2026-12-18T17:00:00.000Z');

  const route = parseRouteResponse({
    routes: [
      {
        summary: { lengthInMeters: 2803, travelTimeInSeconds: 479, trafficDelayInSeconds: 0, noTrafficTravelTimeInSeconds: 462 },
        legs: [{ points: [{ latitude: 53.4895, longitude: 10.2073 }, { latitude: 53.488, longitude: 10.206 }, { latitude: 53.488, longitude: 10.206 }] }],
        guidance: { instructions: [{ street: 'Weidenbaumsweg' }, { street: 'Bergedorfer Straße', roadNumbers: ['B5'] }] },
        sections: [{ sectionType: 'TRAFFIC', simpleCategory: 'JAM', delayInSeconds: 120, startPointIndex: 0, endPointIndex: 1 }],
      },
    ],
  });
  assert.equal(route.coords.length, 2); // doppelter Punkt entfernt
  assert.deepEqual(route.streets, ['Weidenbaumsweg', 'Bergedorfer Straße']);
  assert.deepEqual(route.roads, ['B5']);
  assert.equal(route.trafficSections[0].delaySeconds, 120);
});
