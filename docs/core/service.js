// Alles, was die Oberfläche braucht: Strecken verwalten, Routen berechnen, Checks ausführen.
// (Früher lief das auf einem Server; jetzt läuft es direkt im Browser.)
import { Store } from './store.js';
import { runCheck } from './check.js';
import { geocode as ttGeocode, calculateRoute, hasTomtomKey, setTomtomKey } from './tomtom.js';
import { sources } from './sources/index.js';
import { simplify } from './geo.js';
import { googleMapsUrl } from './links.js';

export class UserError extends Error {}

function validateWaypoints(list) {
  if (!Array.isArray(list) || list.length < 2) throw new UserError('Bitte Start und Ziel angeben.');
  if (list.length > 10) throw new UserError('Höchstens 10 Punkte (Start, Ziel und 8 Zwischenziele).');
  return list.map((w, i) => {
    const pos = w?.position;
    if (!Array.isArray(pos) || pos.length !== 2 || !pos.every((v) => typeof v === 'number' && Number.isFinite(v))) {
      throw new UserError(`Punkt ${i + 1} hat keine gültige Position.`);
    }
    if (Math.abs(pos[0]) > 180 || Math.abs(pos[1]) > 90) throw new UserError(`Punkt ${i + 1} liegt außerhalb der Karte.`);
    return { label: String(w.label || `${pos[1].toFixed(5)}, ${pos[0].toFixed(5)}`).slice(0, 200), position: [pos[0], pos[1]] };
  });
}

function validateCorridor(v) {
  if (v === undefined || v === null || v === '') return 300;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 50 || n > 2000) throw new UserError('Suchbreite muss zwischen 50 und 2000 m liegen.');
  return Math.round(n);
}

function validateName(v) {
  const name = String(v ?? '').trim().slice(0, 80);
  if (!name) throw new UserError('Bitte einen Namen für die Strecke angeben.');
  return name;
}

async function computeRoute(waypoints) {
  // Ohne Live-Verkehr: so entsteht die „übliche“ Strecke, nicht eine Umfahrung von heute.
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

function summary(route, lastCheck) {
  return {
    ...route,
    googleMapsUrl: googleMapsUrl(route),
    lastCheck: lastCheck
      ? { checkedAt: lastCheck.checkedAt, level: lastCheck.verdict.level, headline: lastCheck.verdict.headline }
      : null,
  };
}

const MAP_STYLE_IDS = ['auto', 'hell', 'dunkel', 'bunt', 'standard', 'satellit'];
export const REPORT_FILTERS = ['alle', 'strecke'];

export function createService(storage) {
  const store = new Store(storage);
  store.init();
  setTomtomKey(store.getSettings().tomtomKey || '');
  const running = new Map();

  return {
    store,
    persistent: store.persistent,

    config() {
      return {
        tomtom: hasTomtomKey(),
        sources: sources.map(({ id, label, provider, license, infoUrl, web }) => ({ id, label, provider, license, infoUrl, web: web || null })),
      };
    },

    getSettings() {
      return store.getSettings();
    },

    saveTomtomKey(key) {
      const k = String(key || '').trim();
      if (k && !/^[A-Za-z0-9_-]{10,100}$/.test(k)) throw new UserError('Der Schlüssel sieht ungültig aus (nur Buchstaben und Ziffern erwartet).');
      store.saveSettings({ tomtomKey: k });
      setTomtomKey(k);
    },

    // Optionaler CARTO-Schlüssel für die schöneren Karten (Hell, Dunkel, Bunt)
    saveCartoKey(key) {
      const k = String(key || '').trim();
      if (k && !/^[A-Za-z0-9_.-]{8,200}$/.test(k)) throw new UserError('Der CARTO-Schlüssel sieht ungültig aus (nur Buchstaben und Ziffern erwartet).');
      store.saveSettings({ cartoKey: k });
    },

    // Kartenstil und Live-Verkehr merken
    saveMapSettings({ mapStyle, traffic } = {}) {
      const patch = {};
      if (mapStyle !== undefined) {
        if (!MAP_STYLE_IDS.includes(mapStyle)) throw new UserError('Unbekannter Kartenstil.');
        patch.mapStyle = mapStyle;
      }
      if (traffic !== undefined) patch.traffic = Boolean(traffic);
      return store.saveSettings(patch);
    },

    // Welche Meldungen die Streckenseite zeigt: nur auf der Strecke oder mit Umgebung
    saveReportFilter(filter) {
      if (!REPORT_FILTERS.includes(filter)) throw new UserError('Unbekannter Filter.');
      return store.saveSettings({ reportFilter: filter });
    },

    async geocode(q) {
      q = String(q || '').trim();
      if (q.length < 3) return [];
      if (q.length > 200) throw new UserError('Suchtext ist zu lang.');
      return ttGeocode(q);
    },

    async previewRoute(waypoints) {
      const wps = validateWaypoints(waypoints);
      const r = await computeRoute(wps);
      return { ...r, waypoints: wps, googleMapsUrl: googleMapsUrl({ waypoints: wps }) };
    },

    listRoutes() {
      return store.listRoutes().map((r) => summary(r, store.listChecks(r.id)[0]));
    },

    getRoute(id) {
      const r = store.getRoute(id);
      if (!r) throw new UserError('Strecke nicht gefunden.');
      return summary(r, store.listChecks(id)[0]);
    },

    async createRoute({ name, waypoints, corridorM }) {
      const data = { name: validateName(name), corridorM: validateCorridor(corridorM) };
      data.waypoints = validateWaypoints(waypoints);
      Object.assign(data, await computeRoute(data.waypoints));
      return summary(store.createRoute(data));
    },

    async updateRoute(id, { name, waypoints, corridorM }) {
      if (!store.getRoute(id)) throw new UserError('Strecke nicht gefunden.');
      const patch = {};
      if (name !== undefined) patch.name = validateName(name);
      if (corridorM !== undefined) patch.corridorM = validateCorridor(corridorM);
      if (waypoints !== undefined) {
        patch.waypoints = validateWaypoints(waypoints);
        Object.assign(patch, await computeRoute(patch.waypoints));
      }
      return summary(store.updateRoute(id, patch));
    },

    deleteRoute(id) {
      return store.deleteRoute(id);
    },

    /** Führt den Check aus; ein zweiter Klick während eines laufenden Checks startet keinen neuen. */
    checkRoute(id) {
      const route = store.getRoute(id);
      if (!route) return Promise.reject(new UserError('Strecke nicht gefunden.'));
      let job = running.get(id);
      if (!job) {
        job = runCheck(route)
          .then((result) => store.addCheck(id, result))
          .finally(() => running.delete(id));
        running.set(id, job);
      }
      return job;
    },

    listChecks(id) {
      return store.listChecks(id);
    },

    exportAll() {
      return store.exportAll();
    },

    importAll(data) {
      return store.importAll(data);
    },
  };
}
