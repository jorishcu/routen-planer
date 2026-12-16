// Einfache Ablage in JSON-Dateien. Für eine Person mit wenigen Strecken reicht das völlig.
//   data/routes.json            alle Strecken
//   data/checks/<id>.json       die letzten Checks je Strecke (für die Testphase)
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const MAX_CHECKS = 60;

export class Store {
  constructor(dir = process.env.DATA_DIR || path.join(here, '..', 'data')) {
    this.dir = dir;
    this.routesFile = path.join(dir, 'routes.json');
    this.checksDir = path.join(dir, 'checks');
    this.queue = Promise.resolve();
  }

  async init({ seed = true } = {}) {
    await fs.mkdir(this.checksDir, { recursive: true });
    try {
      await fs.access(this.routesFile);
    } catch {
      const routes = [];
      if (seed) {
        const example = JSON.parse(await fs.readFile(path.join(here, 'seed', 'beispielroute.json'), 'utf8'));
        const now = new Date().toISOString();
        routes.push({ ...example, createdAt: now, updatedAt: now });
      }
      await this.#write(this.routesFile, routes);
    }
  }

  // Schreibvorgänge nacheinander ausführen, damit nichts verloren geht.
  #serial(fn) {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  async #write(file, data) {
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(data, null, 1));
    await fs.rename(tmp, file);
  }

  async #read(file, fallback) {
    try {
      return JSON.parse(await fs.readFile(file, 'utf8'));
    } catch (err) {
      if (err.code === 'ENOENT') return fallback;
      throw err;
    }
  }

  async listRoutes() {
    return this.#read(this.routesFile, []);
  }

  async getRoute(id) {
    return (await this.listRoutes()).find((r) => r.id === id) || null;
  }

  createRoute(data) {
    return this.#serial(async () => {
      const routes = await this.listRoutes();
      const now = new Date().toISOString();
      const route = { ...data, id: crypto.randomUUID(), createdAt: now, updatedAt: now };
      routes.push(route);
      await this.#write(this.routesFile, routes);
      return route;
    });
  }

  updateRoute(id, patch) {
    return this.#serial(async () => {
      const routes = await this.listRoutes();
      const i = routes.findIndex((r) => r.id === id);
      if (i < 0) return null;
      routes[i] = { ...routes[i], ...patch, id, updatedAt: new Date().toISOString() };
      await this.#write(this.routesFile, routes);
      return routes[i];
    });
  }

  deleteRoute(id) {
    return this.#serial(async () => {
      const routes = await this.listRoutes();
      const next = routes.filter((r) => r.id !== id);
      if (next.length === routes.length) return false;
      await this.#write(this.routesFile, next);
      await fs.rm(this.#checksFile(id), { force: true });
      return true;
    });
  }

  #checksFile(routeId) {
    return path.join(this.checksDir, `${routeId.replace(/[^a-zA-Z0-9-]/g, '_')}.json`);
  }

  async listChecks(routeId) {
    return this.#read(this.#checksFile(routeId), []);
  }

  addCheck(routeId, result) {
    return this.#serial(async () => {
      const file = this.#checksFile(routeId);
      const list = await this.#read(file, []);
      list.unshift(result);
      await this.#write(file, list.slice(0, MAX_CHECKS));
      return result;
    });
  }
}
