// Webserver: liefert die Oberfläche aus und stellt die Schnittstellen bereit.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import express from 'express';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');

// Einstellungen aus .env laden (falls vorhanden), bevor andere Module sie lesen.
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile) && typeof process.loadEnvFile === 'function') process.loadEnvFile(envFile);

const { Store } = await import('./store.js');
const { runCheck } = await import('./check.js');
const { geocode, calculateRoute, hasTomtomKey } = await import('./tomtom.js');
const { sources } = await import('./sources/index.js');
const { simplify } = await import('./geo.js');
const { googleMapsUrl } = await import('./links.js');

const PORT = Number(process.env.PORT || 3000);
const store = new Store();
await store.init();

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '200kb' }));

// Optionaler Passwortschutz: APP_PASSWORD setzen (Benutzername beliebig).
const password = process.env.APP_PASSWORD;
if (password) {
  app.use((req, res, next) => {
    const header = req.headers.authorization || '';
    const [, b64] = header.split(' ');
    const given = b64 ? Buffer.from(b64, 'base64').toString().split(':').slice(1).join(':') : '';
    const a = Buffer.from(given);
    const b = Buffer.from(password);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return next();
    res.set('WWW-Authenticate', 'Basic realm="Pendel-Check"').status(401).send('Anmeldung nötig');
  });
}

app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'same-origin');
  next();
});

app.use('/vendor/leaflet', express.static(path.join(root, 'node_modules', 'leaflet', 'dist'), { maxAge: '7d' }));
app.use(express.static(path.join(root, 'public')));

const api = express.Router();

function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

function validateWaypoints(list) {
  if (!Array.isArray(list) || list.length < 2) throw badRequest('Bitte Start und Ziel angeben.');
  if (list.length > 10) throw badRequest('Höchstens 10 Punkte (Start, Ziel und 8 Zwischenziele).');
  return list.map((w, i) => {
    const pos = w?.position;
    if (!Array.isArray(pos) || pos.length !== 2 || !pos.every((v) => typeof v === 'number' && Number.isFinite(v))) {
      throw badRequest(`Punkt ${i + 1} hat keine gültige Position.`);
    }
    if (Math.abs(pos[0]) > 180 || Math.abs(pos[1]) > 90) throw badRequest(`Punkt ${i + 1} liegt außerhalb der Karte.`);
    return { label: String(w.label || `${pos[1].toFixed(5)}, ${pos[0].toFixed(5)}`).slice(0, 200), position: [pos[0], pos[1]] };
  });
}

function validateCorridor(v) {
  if (v === undefined || v === null || v === '') return 300;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 50 || n > 2000) throw badRequest('Suchbreite muss zwischen 50 und 2000 m liegen.');
  return Math.round(n);
}

async function computeRoute(waypoints) {
  // Ohne Live-Verkehr: so entsteht die "übliche" Strecke, nicht eine Umfahrung von heute.
  const r = await calculateRoute(
    waypoints.map((w) => w.position),
    { traffic: false }
  );
  return {
    coords: simplify(r.coords, 3),
    streets: r.streets,
    roads: r.roads,
    lengthM: r.summary.lengthM,
    travelTimeS: r.summary.travelTimeS,
    routeSource: `TomTom-Route vom ${new Date().toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin' })}`,
  };
}

function routeSummary(route, lastCheck) {
  return {
    id: route.id,
    name: route.name,
    waypoints: route.waypoints,
    lengthM: route.lengthM,
    travelTimeS: route.travelTimeS,
    corridorM: route.corridorM,
    streets: route.streets,
    roads: route.roads,
    routeSource: route.routeSource,
    createdAt: route.createdAt,
    updatedAt: route.updatedAt,
    googleMapsUrl: googleMapsUrl(route),
    lastCheck: lastCheck
      ? { checkedAt: lastCheck.checkedAt, level: lastCheck.verdict.level, headline: lastCheck.verdict.headline }
      : null,
  };
}

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

api.get(
  '/config',
  wrap(async (req, res) => {
    res.json({
      tomtom: hasTomtomKey(),
      sources: sources.map(({ id, label, provider, license, infoUrl }) => ({ id, label, provider, license, infoUrl })),
    });
  })
);

api.get(
  '/geocode',
  wrap(async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 3) return res.json([]);
    if (q.length > 200) throw badRequest('Suchtext ist zu lang.');
    res.json(await geocode(q));
  })
);

api.post(
  '/routes/preview',
  wrap(async (req, res) => {
    const waypoints = validateWaypoints(req.body.waypoints);
    const r = await computeRoute(waypoints);
    res.json({ ...r, waypoints, googleMapsUrl: googleMapsUrl({ waypoints }) });
  })
);

api.get(
  '/routes',
  wrap(async (req, res) => {
    const routes = await store.listRoutes();
    const out = await Promise.all(routes.map(async (r) => routeSummary(r, (await store.listChecks(r.id))[0])));
    res.json(out);
  })
);

api.post(
  '/routes',
  wrap(async (req, res) => {
    const name = String(req.body.name || '').trim().slice(0, 80);
    if (!name) throw badRequest('Bitte einen Namen für die Strecke angeben.');
    const waypoints = validateWaypoints(req.body.waypoints);
    const corridorM = validateCorridor(req.body.corridorM);
    const r = await computeRoute(waypoints);
    const route = await store.createRoute({ name, waypoints, corridorM, ...r });
    res.status(201).json({ ...routeSummary(route), coords: route.coords });
  })
);

api.get(
  '/routes/:id',
  wrap(async (req, res) => {
    const route = await store.getRoute(req.params.id);
    if (!route) return res.status(404).json({ error: 'Strecke nicht gefunden.' });
    const checks = await store.listChecks(route.id);
    res.json({ ...routeSummary(route, checks[0]), coords: route.coords });
  })
);

api.put(
  '/routes/:id',
  wrap(async (req, res) => {
    const route = await store.getRoute(req.params.id);
    if (!route) return res.status(404).json({ error: 'Strecke nicht gefunden.' });
    const patch = {};
    if (req.body.name !== undefined) {
      patch.name = String(req.body.name).trim().slice(0, 80);
      if (!patch.name) throw badRequest('Der Name darf nicht leer sein.');
    }
    if (req.body.corridorM !== undefined) patch.corridorM = validateCorridor(req.body.corridorM);
    if (req.body.waypoints !== undefined) {
      patch.waypoints = validateWaypoints(req.body.waypoints);
      Object.assign(patch, await computeRoute(patch.waypoints));
    }
    const updated = await store.updateRoute(route.id, patch);
    res.json({ ...routeSummary(updated), coords: updated.coords });
  })
);

api.delete(
  '/routes/:id',
  wrap(async (req, res) => {
    const ok = await store.deleteRoute(req.params.id);
    if (!ok) return res.status(404).json({ error: 'Strecke nicht gefunden.' });
    res.status(204).end();
  })
);

// Laufende Checks merken, damit ein doppelter Klick nicht alles zweimal abfragt.
const running = new Map();

api.post(
  '/routes/:id/check',
  wrap(async (req, res) => {
    const route = await store.getRoute(req.params.id);
    if (!route) return res.status(404).json({ error: 'Strecke nicht gefunden.' });
    let job = running.get(route.id);
    if (!job) {
      job = runCheck(route)
        .then((result) => store.addCheck(route.id, result))
        .finally(() => running.delete(route.id));
      running.set(route.id, job);
    }
    res.json(await job);
  })
);

api.get(
  '/routes/:id/checks',
  wrap(async (req, res) => {
    const checks = await store.listChecks(req.params.id);
    res.json(
      checks.map((c) => ({
        checkedAt: c.checkedAt,
        level: c.verdict.level,
        headline: c.verdict.headline,
        reasons: c.verdict.reasons,
        delayS: c.live?.trafficDelayS ?? null,
        counts: Object.fromEntries(Object.entries(c.sections).map(([k, v]) => [k, v.length])),
      }))
    );
  })
);

api.get(
  '/routes/:id/checks/latest',
  wrap(async (req, res) => {
    const checks = await store.listChecks(req.params.id);
    if (!checks.length) return res.status(404).json({ error: 'Noch kein Check vorhanden.' });
    res.json(checks[0]);
  })
);

api.get(
  '/routes/:id/checks/:index',
  wrap(async (req, res) => {
    const checks = await store.listChecks(req.params.id);
    const c = checks[Number(req.params.index)];
    if (!c) return res.status(404).json({ error: 'Check nicht gefunden.' });
    res.json(c);
  })
);

app.use('/api', api);
app.use('/api', (req, res) => res.status(404).json({ error: 'Unbekannte Adresse.' }));

// Fehler einheitlich als JSON melden
app.use((err, req, res, _next) => {
  let status = err.status || 500;
  if (err.name === 'SourceError') status = err.missingKey ? 503 : 502; // Problem bei einem fremden Dienst
  if (status === 500) console.error(err);
  else if (status >= 502) console.warn(`${req.method} ${req.path}: ${err.message}`);
  res.status(status).json({ error: err.message || 'Unbekannter Fehler' });
});

app.listen(PORT, () => {
  console.log(`Pendel-Check läuft auf http://localhost:${PORT}`);
  if (!hasTomtomKey()) console.log('Hinweis: Kein TOMTOM_API_KEY gesetzt – neue Strecken anlegen und Live-Verkehr gehen erst mit Schlüssel.');
});
