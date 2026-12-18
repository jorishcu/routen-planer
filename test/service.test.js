// Prüft Strecken anlegen/ändern/löschen, Einstellungen und Sicherung – mit nachgebautem TomTom.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startFakeTomtom } from './helpers/fake-tomtom.js';
import { createService } from '../docs/core/service.js';
import { setTomtomBaseUrl, setTomtomKey } from '../docs/core/tomtom.js';

class MemoryStorage {
  constructor() {
    this.m = new Map();
  }
  getItem(k) {
    return this.m.has(k) ? this.m.get(k) : null;
  }
  setItem(k, v) {
    this.m.set(k, String(v));
  }
  removeItem(k) {
    this.m.delete(k);
  }
}

let fake;
before(async () => {
  fake = await startFakeTomtom();
  setTomtomBaseUrl(fake.url);
});
after(async () => {
  setTomtomKey('');
  await fake.close();
});

const waypoints = [
  { label: 'Bahnhof', position: [10.20707, 53.48945] },
  { label: 'Sternwarte', position: [10.239214, 53.479709] },
];

test('Beim ersten Öffnen gibt es die Beispielstrecke, gelöscht bleibt sie weg', () => {
  const storage = new MemoryStorage();
  const svc = createService(storage);
  const list = svc.listRoutes();
  assert.equal(list.length, 1);
  assert.match(list[0].name, /Beispiel/);
  assert.match(list[0].googleMapsUrl, /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&origin=53\.489450%2C10\.207070/);
  svc.deleteRoute(list[0].id);
  assert.equal(createService(storage).listRoutes().length, 0);
});

test('Ohne Schlüssel: verständliche Meldung', async () => {
  const svc = createService(new MemoryStorage());
  assert.equal(svc.config().tomtom, false);
  await assert.rejects(svc.geocode('Sternwarte Bergedorf'), /Kein TomTom-API-Schlüssel/);
});

test('Schlüssel speichern, Adresse suchen, Strecke anlegen, ändern, löschen', async () => {
  const storage = new MemoryStorage();
  const svc = createService(storage);
  assert.throws(() => svc.saveTomtomKey('kurz'), /ungültig/);
  svc.saveTomtomKey('testschluessel123');
  assert.equal(svc.config().tomtom, true);
  // Schlüssel bleibt nach "Neuladen" erhalten
  assert.equal(createService(storage).config().tomtom, true);

  const found = await svc.geocode('Sternwarte Bergedorf');
  assert.equal(found[0].label, 'Hamburger Sternwarte, Gojenbergsweg 112, 21029 Hamburg');
  assert.deepEqual(found[0].position, [10.239214, 53.479709]);

  const prev = await svc.previewRoute(waypoints);
  assert.equal(prev.lengthM, 2803);

  await assert.rejects(svc.createRoute({ name: '', waypoints }), /Namen/);
  await assert.rejects(svc.createRoute({ name: 'X', waypoints: [waypoints[0]] }), /Start und Ziel/);
  await assert.rejects(svc.createRoute({ name: 'X', waypoints, corridorM: 5 }), /Suchbreite/);

  const created = await svc.createRoute({ name: 'Arbeitsweg', waypoints, corridorM: 200 });
  assert.deepEqual(created.streets, ['Am Bahnhof', 'Weidenbaumsweg', 'Bergedorfer Straße', 'Gojenbergsweg']);
  assert.deepEqual(created.roads, ['B5']);
  assert.equal(created.corridorM, 200);

  const upd = await svc.updateRoute(created.id, { name: 'Arbeitsweg morgens' });
  assert.equal(upd.name, 'Arbeitsweg morgens');
  assert.equal(svc.getRoute(created.id).name, 'Arbeitsweg morgens');

  assert.equal(svc.deleteRoute(created.id), true);
  assert.throws(() => svc.getRoute(created.id), /nicht gefunden/);
});

test('Sicherung exportieren und auf einem anderen Gerät einlesen', () => {
  const a = createService(new MemoryStorage());
  const data = JSON.parse(JSON.stringify(a.exportAll()));
  const b = createService(new MemoryStorage());
  b.deleteRoute(b.listRoutes()[0].id);
  assert.equal(b.importAll(data), 1);
  assert.equal(b.listRoutes().length, 1);
  assert.throws(() => b.importAll({ foo: 1 }), /keine Sicherung/);
});

test('Kartenstil und Live-Verkehr werden gemerkt', () => {
  const storage = new MemoryStorage();
  const svc = createService(storage);
  svc.saveMapSettings({ mapStyle: 'dunkel', traffic: true });
  assert.throws(() => svc.saveMapSettings({ mapStyle: 'bunt-gestreift' }), /Unbekannter Kartenstil/);
  const again = createService(storage).getSettings();
  assert.equal(again.mapStyle, 'dunkel');
  assert.equal(again.traffic, true);
  svc.saveCartoKey('carto_Abc123-xyz');
  assert.throws(() => svc.saveCartoKey('kein schlüssel!'), /CARTO-Schlüssel sieht ungültig aus/);
  assert.equal(createService(storage).getSettings().cartoKey, 'carto_Abc123-xyz');
  svc.saveMapSettings({ traffic: false });
  assert.equal(createService(storage).getSettings().mapStyle, 'dunkel');
  assert.equal(createService(storage).getSettings().traffic, false);
});

test('Filter „Nur meine Strecke“ wird gemerkt', () => {
  const storage = new MemoryStorage();
  const svc = createService(storage);
  svc.saveReportFilter('strecke');
  assert.equal(createService(storage).getSettings().reportFilter, 'strecke');
  assert.throws(() => svc.saveReportFilter('irgendwas'), /Unbekannter Filter/);
});

test('Jede Quelle außer TomTom hat eine sichere Webseite für den Knopf', () => {
  const svc = createService(new MemoryStorage());
  for (const s of svc.config().sources) {
    if (s.id === 'tomtom') continue;
    assert.ok(s.web && /^https:\/\//.test(s.web.url) && s.web.name, `Webseite fehlt bei ${s.id}`);
  }
});
