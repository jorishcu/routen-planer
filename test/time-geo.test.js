import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDate, parseRange } from '../docs/core/time.js';
import { RouteIndex, chunkBboxes, bboxAreaKm2, pointInPolygon, haversineM, simplify } from '../docs/core/geo.js';

test('Datumsformate der Quellen werden richtig gelesen', () => {
  // Winterzeit: deutsche Ortszeit = UTC+1
  assert.equal(parseDate('28.10.2026 17:00 Uhr'), '2026-10-28T16:00:00.000Z');
  assert.equal(parseDate('03.12.2026 12:55 Uh'), '2026-12-03T11:55:00.000Z');
  assert.equal(parseDate('2026-12-18, 17:00:00', { zone: 'utc' }), '2026-12-18T17:00:00.000Z');
  assert.equal(parseDate('2026-07-13T16:37:57'), '2026-07-13T14:37:57.000Z'); // Sommerzeit UTC+2
  assert.equal(parseDate('2026-12-16T21:16:00Z'), '2026-12-16T21:16:00.000Z');
  assert.equal(parseDate('19.12.26 um 00:00'), '2026-12-18T23:00:00.000Z');
  // Reines Datum als Ende: bis Tagesende
  assert.equal(parseDate('30.11.2027', { endOfDay: true }), '2027-11-30T22:59:59.000Z');
  assert.equal(parseDate(''), null);
  assert.equal(parseDate('unbekannt'), null);
});

test('Zeiträume "von bis" werden zerlegt', () => {
  const [a, b] = parseRange('2026-06-22 23:00:00 bis 2026-12-31 22:59:00', { zone: 'utc' });
  assert.equal(a, '2026-06-22T23:00:00.000Z');
  assert.equal(b, '2026-12-31T22:59:00.000Z');
  const [c, d] = parseRange('2026-11-05 - 2026-12-22');
  assert.equal(c, '2026-11-04T23:00:00.000Z');
  assert.equal(d, '2026-12-22T22:59:59.000Z');
});

const line = [
  [10.0, 53.5],
  [10.01, 53.5],
  [10.02, 53.5],
];

test('Abstand zur Strecke und Lage entlang der Strecke', () => {
  const idx = new RouteIndex(line);
  // Etwa 111 m nördlich der Strecke
  const r = idx.nearest([10.005, 53.501]);
  assert.ok(Math.abs(r.dist - 111) < 3, `Abstand ${r.dist}`);
  assert.ok(Math.abs(r.alongM - haversineM([10, 53.5], [10.005, 53.5])) < 2);
  assert.equal(idx.nearest([10.005, 53.6], 1000).dist, Infinity);
});

test('Meldung auf der Strecke vs. kreuzende Straße', () => {
  const idx = new RouteIndex(line);
  const along = idx.relate({ type: 'LineString', coordinates: [[10.004, 53.50001], [10.012, 53.50001]] });
  assert.ok(along.overlapM > 400, `Überlappung ${along.overlapM}`);
  const crossing = idx.relate({ type: 'LineString', coordinates: [[10.015, 53.495], [10.015, 53.505]] });
  assert.ok(crossing.distanceM < 10); // abgetastet in 15-m-Schritten
  assert.ok(crossing.overlapM < 20, `Überlappung ${crossing.overlapM}`);
  // Kurze Brücke quer über die Strecke (110 m): zählt nicht als gemeinsames Stück
  const bridge = idx.relate({ type: 'LineString', coordinates: [[10.01, 53.4995], [10.01, 53.5005]] });
  assert.equal(bridge.overlapM, 0);
  // Schräg (20°) entlang der Strecke zählt weiter
  const slant = idx.relate({ type: 'LineString', coordinates: [[10.004, 53.4999], [10.012, 53.50007]] });
  assert.ok(slant.overlapM > 300, `Überlappung ${slant.overlapM}`);
});

test('Lange Strecken werden für TomTom in kleine Boxen zerlegt', () => {
  const long = [];
  for (let i = 0; i <= 100; i++) long.push([8 + i * 0.05, 50 + i * 0.03]);
  const boxes = chunkBboxes(long, { maxKm2: 2000, padM: 500 });
  assert.ok(boxes.length > 1);
  for (const b of boxes) assert.ok(bboxAreaKm2(b) <= 2000.1);
});

test('Punkt im Polygon', () => {
  const sq = [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]];
  assert.equal(pointInPolygon([0.5, 0.5], sq), true);
  assert.equal(pointInPolygon([1.5, 0.5], sq), false);
});

test('Vereinfachen behält Start und Ende', () => {
  const pts = [];
  for (let i = 0; i <= 50; i++) pts.push([10 + i * 0.0001, 53.5]);
  const s = simplify(pts, 5);
  assert.equal(s.length, 2);
  assert.deepEqual(s[0], pts[0]);
  assert.deepEqual(s[1], pts[50]);
});
