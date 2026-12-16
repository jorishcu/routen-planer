// Startet den echten Webserver mit nachgebautem TomTom und prüft die Schnittstellen.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startFakeTomtom } from './helpers/fake-tomtom.js';

let fake;
let proc;
let base;
let dataDir;

before(async () => {
  fake = await startFakeTomtom();
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pendel-test-'));
  const port = 3900 + Math.floor(Math.random() * 90);
  base = `http://127.0.0.1:${port}`;
  proc = spawn(process.execPath, ['server/index.js'], {
    cwd: path.join(import.meta.dirname, '..'),
    env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, TOMTOM_API_KEY: 'test-key', TOMTOM_BASE_URL: fake.url, APP_PASSWORD: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Server startet nicht')), 10000);
    proc.stdout.on('data', (d) => {
      if (String(d).includes('läuft auf')) {
        clearTimeout(t);
        resolve();
      }
    });
  });
});

after(async () => {
  proc?.kill();
  await fake?.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const call = async (p, opts = {}) => {
  const res = await fetch(base + p, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  return { status: res.status, body: res.status === 204 ? null : await res.json() };
};

test('Beispielstrecke ist nach dem ersten Start vorhanden', async () => {
  const { body } = await call('/api/routes');
  assert.equal(body.length, 1);
  assert.match(body[0].name, /Beispiel/);
  assert.match(body[0].googleMapsUrl, /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&origin=53\.489450%2C10\.207070/);
});

test('Adresssuche über den Server (Schlüssel bleibt auf dem Server)', async () => {
  const { status, body } = await call('/api/geocode?q=Sternwarte%20Bergedorf');
  assert.equal(status, 200);
  assert.equal(body[0].label, 'Hamburger Sternwarte, Gojenbergsweg 112, 21029 Hamburg');
  assert.deepEqual(body[0].position, [10.239214, 53.479709]);
  const cfg = await call('/api/config');
  assert.equal(cfg.body.tomtom, true);
  assert.ok(!JSON.stringify(cfg.body).includes('test-key'));
});

test('Strecke anlegen, ändern und löschen', async () => {
  const waypoints = [
    { label: 'Bahnhof', position: [10.20707, 53.48945] },
    { label: 'Sternwarte', position: [10.239214, 53.479709] },
  ];
  const prev = await call('/api/routes/preview', { method: 'POST', body: { waypoints } });
  assert.equal(prev.status, 200);
  assert.equal(prev.body.lengthM, 2803);
  assert.ok(prev.body.coords.length >= 2);

  const bad = await call('/api/routes', { method: 'POST', body: { name: '', waypoints } });
  assert.equal(bad.status, 400);
  const bad2 = await call('/api/routes', { method: 'POST', body: { name: 'X', waypoints: [waypoints[0]] } });
  assert.equal(bad2.status, 400);

  const created = await call('/api/routes', { method: 'POST', body: { name: 'Arbeitsweg', waypoints, corridorM: 200 } });
  assert.equal(created.status, 201);
  assert.deepEqual(created.body.streets, ['Am Bahnhof', 'Weidenbaumsweg', 'Bergedorfer Straße', 'Gojenbergsweg']);
  assert.deepEqual(created.body.roads, ['B5']);
  assert.equal(created.body.corridorM, 200);

  const id = created.body.id;
  const upd = await call(`/api/routes/${id}`, { method: 'PUT', body: { name: 'Arbeitsweg morgens' } });
  assert.equal(upd.body.name, 'Arbeitsweg morgens');

  const del = await call(`/api/routes/${id}`, { method: 'DELETE' });
  assert.equal(del.status, 204);
  assert.equal((await call(`/api/routes/${id}`)).status, 404);
});
