// Speichert Strecken, Checks und Einstellungen im Browser (localStorage).
// Die Daten bleiben auf diesem Gerät in diesem Browser. Über „Einstellungen → Sichern“
// lassen sie sich als Datei exportieren und auf einem anderen Gerät wieder einlesen.
import example from './beispielroute.js';

const PREFIX = 'pendel-check.';
const ROUTES = `${PREFIX}routes.v1`;
const SETTINGS = `${PREFIX}settings.v1`;
const SEEDED = `${PREFIX}seeded.v1`;
const checksKey = (id) => `${PREFIX}checks.v1.${id}`;
const MAX_CHECKS = 30;

/** Speicher im Arbeitsspeicher, falls der Browser localStorage verweigert (z. B. privater Modus). */
class MemoryStorage {
  constructor() {
    this.map = new Map();
  }
  getItem(k) {
    return this.map.has(k) ? this.map.get(k) : null;
  }
  setItem(k, v) {
    this.map.set(k, String(v));
  }
  removeItem(k) {
    this.map.delete(k);
  }
}

function usableStorage(storage) {
  try {
    const s = storage ?? globalThis.localStorage;
    s.setItem(`${PREFIX}test`, '1');
    s.removeItem(`${PREFIX}test`);
    return { storage: s, persistent: true };
  } catch {
    return { storage: new MemoryStorage(), persistent: false };
  }
}

function newId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export class Store {
  constructor(storage) {
    const { storage: s, persistent } = usableStorage(storage);
    this.s = s;
    this.persistent = persistent;
  }

  #read(key, fallback) {
    try {
      const raw = this.s.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  #write(key, value) {
    this.s.setItem(key, JSON.stringify(value));
  }

  /** Legt beim allerersten Öffnen die Beispielstrecke an. */
  init() {
    if (this.s.getItem(SEEDED)) return;
    if (!this.s.getItem(ROUTES)) {
      const now = new Date().toISOString();
      this.#write(ROUTES, [{ ...example, createdAt: now, updatedAt: now }]);
    }
    this.s.setItem(SEEDED, '1');
  }

  // ---- Einstellungen ----
  getSettings() {
    return this.#read(SETTINGS, {});
  }

  saveSettings(patch) {
    const next = { ...this.getSettings(), ...patch };
    this.#write(SETTINGS, next);
    return next;
  }

  // ---- Strecken ----
  listRoutes() {
    return this.#read(ROUTES, []);
  }

  getRoute(id) {
    return this.listRoutes().find((r) => r.id === id) || null;
  }

  createRoute(data) {
    const routes = this.listRoutes();
    const now = new Date().toISOString();
    const route = { ...data, id: newId(), createdAt: now, updatedAt: now };
    routes.push(route);
    this.#write(ROUTES, routes);
    return route;
  }

  updateRoute(id, patch) {
    const routes = this.listRoutes();
    const i = routes.findIndex((r) => r.id === id);
    if (i < 0) return null;
    routes[i] = { ...routes[i], ...patch, id, updatedAt: new Date().toISOString() };
    this.#write(ROUTES, routes);
    return routes[i];
  }

  deleteRoute(id) {
    const routes = this.listRoutes();
    const next = routes.filter((r) => r.id !== id);
    if (next.length === routes.length) return false;
    this.#write(ROUTES, next);
    this.s.removeItem(checksKey(id));
    return true;
  }

  // ---- Checks (Verlauf) ----
  listChecks(routeId) {
    return this.#read(checksKey(routeId), []);
  }

  addCheck(routeId, result) {
    let list = [result, ...this.listChecks(routeId)].slice(0, MAX_CHECKS);
    // Wenn der Speicher voll ist, ältere Checks verwerfen.
    while (list.length) {
      try {
        this.#write(checksKey(routeId), list);
        return result;
      } catch {
        if (list.length === 1) return result; // nicht speicherbar, aber anzeigen
        list = list.slice(0, Math.max(1, Math.floor(list.length / 2)));
      }
    }
    return result;
  }

  // ---- Sichern / Wiederherstellen ----
  exportAll() {
    const routes = this.listRoutes();
    return {
      app: 'pendel-check',
      version: 1,
      exportedAt: new Date().toISOString(),
      routes,
      checks: Object.fromEntries(routes.map((r) => [r.id, this.listChecks(r.id)])),
    };
  }

  importAll(data) {
    if (!data || data.app !== 'pendel-check' || !Array.isArray(data.routes)) {
      throw new Error('Diese Datei ist keine Sicherung des Pendel-Checks.');
    }
    const existing = this.listRoutes();
    const byId = new Map(existing.map((r) => [r.id, r]));
    for (const r of data.routes) {
      if (!r?.id || !Array.isArray(r.coords) || !Array.isArray(r.waypoints)) continue;
      byId.set(r.id, r);
      const checks = data.checks?.[r.id];
      if (Array.isArray(checks)) this.#write(checksKey(r.id), checks.slice(0, MAX_CHECKS));
    }
    this.#write(ROUTES, [...byId.values()]);
    return data.routes.length;
  }
}
