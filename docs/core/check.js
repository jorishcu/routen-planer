// Der eigentliche Check: alle Quellen abfragen, Meldungen auf die Strecke beziehen,
// Doppelte zusammenfassen, Widersprüche finden und ein Gesamturteil bilden.
import { RouteIndex, densify, geometryToLines, haversineM } from './geo.js';
import {
  CATEGORY_LABELS,
  CATEGORY_WEIGHT,
  currentWindow,
  mentionedStreets,
  normalizeStreet,
  roadRefs,
  timing,
} from './incident.js';
import { sources as allSources } from './sources/index.js';
import { formatBerlin } from './time.js';
import { googleMapsUrl } from './links.js';

const SOURCE_TIMEOUT_MS = 40000;
const ON_ROUTE_M = 30;
const STREET_MATCH_MAX_M = 1500;

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label}: keine Antwort nach ${ms / 1000} s`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

function isPointGeometry(g) {
  return g && (g.type === 'Point' || g.type === 'MultiPoint');
}

const refsOf = (inc) => roadRefs(inc.street, inc.title, ...(inc.roads || []));

/**
 * Liegt die Meldung nachweislich auf einer anderen Straße als die Strecke?
 * Beispiel: „K79 · Brückenneubau“ an einer Strecke über die A1 – die K79 führt über die Autobahn.
 */
function otherRoadOf(inc, route, { withG = false } = {}) {
  const routeRefs = new Set((route.roads || []).map((r) => String(r).replace(/\s+/g, '').toUpperCase()));
  const refs = [...refsOf(inc)];
  const numbered = refs.filter((r) => r !== 'G');
  if (routeRefs.size && numbered.length && !numbered.some((r) => routeRefs.has(r))) return numbered[0];
  // "G" = Gemeindestraße beim LBV.SH. Nur wenn die Meldung die Strecke ohnehin bloß quert.
  if (withG && !numbered.length && refs.includes('G')) return 'G';
  return null;
}

/** Wie liegt eine Meldung zur Strecke? */
export function relateIncident(inc, route, idx, corridorM) {
  if (inc.relationOverride) return { ...inc.relationOverride, alongM: null, streetHits: [] };
  if (!inc.geometry) return null;
  const r = idx.relate(inc.geometry, { onRouteM: ON_ROUTE_M, maxM: Math.max(corridorM, STREET_MATCH_MAX_M) + 100 });
  const streetHits = mentionedStreets(`${inc.street || ''} ${inc.title || ''}`, route.streets);
  let relation = null;
  if (isPointGeometry(inc.geometry)) {
    if (r.distanceM <= ON_ROUTE_M + 5) relation = 'strecke';
  } else if (r.overlapM >= 20 && r.overlapM >= Math.min(80, 0.5 * r.lengthM)) {
    relation = 'strecke';
  } else if (r.distanceM <= ON_ROUTE_M + 5) {
    relation = 'kreuzt';
  }
  // Meldung auf einer anderen Straße, die die Strecke nur kreuzt (z. B. „K79 · Brückenneubau“ über der A1).
  // Lange gemeinsame Stücke bleiben „auf der Strecke“ – sicher ist sicher.
  let otherRoad = null;
  if (relation === 'strecke' && (isPointGeometry(inc.geometry) || r.overlapM < 300)) otherRoad = otherRoadOf(inc, route);
  else if (relation === 'kreuzt') otherRoad = otherRoadOf(inc, route, { withG: true });
  if (otherRoad) relation = 'andere';
  if (!relation && inc.pointOnly && streetHits.length && r.distanceM <= STREET_MATCH_MAX_M) relation = 'strasse';
  if (!relation) {
    // Umleitung, die über eine Straße der Strecke führt?
    // Nur der Teil nach "über" zählt: "Umleitung U3 über den Sander Damm und den Weidenbaumsweg"
    const detourText = (String(inc.description || '').match(/Umleitung[^·]*/i)?.[0] || '')
      .split(/[.;]/)
      .map((sentence) => sentence.match(/(?:^|\s)über\s(.*)/i)?.[1] || '')
      .join(' ');
    const own = normalizeStreet(inc.street);
    const detourHits = mentionedStreets(detourText, route.streets).filter((s) => normalizeStreet(s) !== own);
    if (detourHits.length && r.distanceM <= STREET_MATCH_MAX_M) {
      relation = 'umleitung';
      streetHits.push(...detourHits);
    }
  }
  if (!relation && r.distanceM <= corridorM) relation = 'nahe';
  if (!relation) return null;
  if (inc.category === 'umleitung' && relation !== 'strecke') return null;
  return {
    relation,
    distanceM: Math.round(r.distanceM),
    alongM: r.alongM === null ? null : Math.round(r.alongM),
    streetHits,
    ...(otherRoad ? { otherRoad } : {}),
  };
}

// ---------- Doppelte Meldungen zusammenfassen ----------

const GROUP_OF = {
  sperrung: 'bau',
  ampel: 'bau',
  spur: 'bau',
  baustelle: 'bau',
  stau: 'verkehr',
  unfall: 'verkehr',
  gefahr: 'verkehr',
  wetter: 'wetter',
  umleitung: 'umleitung',
  sonstiges: 'bau',
};

function samplePoints(geom) {
  const pts = [];
  for (const line of geometryToLines(geom)) {
    for (const p of line.length > 1 ? densify(line, 40) : line) pts.push(p);
  }
  if (pts.length > 300) {
    const step = Math.ceil(pts.length / 300);
    return pts.filter((_, i) => i % step === 0);
  }
  return pts;
}

export function geomDistanceM(a, b) {
  if (!a || !b) return Infinity;
  const pa = samplePoints(a);
  const pb = samplePoints(b);
  let best = Infinity;
  for (const p of pa) for (const q of pb) {
    const d = haversineM(p, q);
    if (d < best) best = d;
  }
  return best;
}

function sameStreet(a, b) {
  const x = normalizeStreet(a);
  const y = normalizeStreet(b);
  if (!x || !y) return null; // unbekannt
  return x === y || x.includes(y) || y.includes(x);
}

export function canMerge(a, b) {
  if (a.source === b.source) return false;
  if (GROUP_OF[a.category] !== GROUP_OF[b.category]) return false;
  // Verschiedene Straßen (z. B. A1 und eine Gemeindestraße darüber) sind nie dieselbe Meldung
  const ra = refsOf(a);
  const rb = refsOf(b);
  if (ra.size && rb.size && ![...ra].some((x) => rb.has(x))) return false;
  if (a.category === 'wetter') return a.title === b.title && a.start === b.start;
  const d = geomDistanceM(a.geometry, b.geometry);
  if (d > 250) return false;
  const endA = a.end ? Date.parse(a.end) : null;
  const endB = b.end ? Date.parse(b.end) : null;
  const street = sameStreet(a.street, b.street);
  if (endA !== null && endB !== null) {
    const diff = Math.abs(endA - endB);
    if (diff <= 3 * 3600000) return true; // gleiches Ende (bis 3 h): sehr wahrscheinlich dieselbe Maßnahme
    if (diff <= 3 * 86400000 && street !== false) return true;
    return d <= 30 && street === true;
  }
  if (street === true) return d <= 150;
  return d <= 40;
}

function unionFind(n) {
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  return { find, union: (a, b) => (parent[find(a)] = find(b)) };
}

const RELATION_RANK = { strecke: 5, strasse: 4, umleitung: 3, kreuzt: 2, andere: 1, nahe: 1 };
const TIMING_RANK = { aktiv: 2, geplant: 1 };

export function groupIncidents(incidents) {
  const uf = unionFind(incidents.length);
  for (let i = 0; i < incidents.length; i++) {
    for (let j = i + 1; j < incidents.length; j++) {
      if (canMerge(incidents[i], incidents[j])) uf.union(i, j);
    }
  }
  const map = new Map();
  incidents.forEach((inc, i) => {
    const root = uf.find(i);
    if (!map.has(root)) map.set(root, []);
    map.get(root).push(inc);
  });
  return [...map.values()];
}

function severityOf(group, ctx) {
  const { category, relation, timing: t, start } = group;
  if (relation === 'nahe' || relation === 'kreuzt' || relation === 'andere') return 'info';
  if (t === 'geplant') {
    const soon = start && Date.parse(start) - ctx.now < 24 * 3600000;
    return soon && relation !== 'umleitung' ? 'gelb' : 'info';
  }
  // Umleitungen über die Strecke bestehen oft monatelang: Hinweis, aber kein Alarm.
  if (relation === 'umleitung') return 'info';
  if (category === 'wetter') {
    const sev = group.items.map((i) => i.severity);
    if (sev.includes('Extreme') || sev.includes('Severe')) return 'rot';
    if (sev.includes('Moderate')) return 'gelb';
    return 'info';
  }
  if (category === 'sperrung') return relation === 'strasse' ? 'gelb' : 'rot';
  if ((category === 'stau' || category === 'unfall') && (group.delaySeconds || 0) >= 600) return 'rot';
  if (category === 'umleitung' || category === 'sonstiges') return 'info';
  return 'gelb';
}

function buildGroup(items, ctx) {
  // Hauptmeldung: wichtigste Kategorie, dann die nächstgelegene
  const sorted = items.slice().sort(
    (a, b) =>
      RELATION_RANK[b.rel.relation] - RELATION_RANK[a.rel.relation] ||
      CATEGORY_WEIGHT[b.category] - CATEGORY_WEIGHT[a.category] ||
      a.rel.distanceM - b.rel.distanceM
  );
  const main = sorted[0];
  const bestTiming = items.reduce((t, i) => (TIMING_RANK[i.timing] > TIMING_RANK[t] ? i.timing : t), 'geplant');
  const lineItem = items.find((i) => i.geometry && !isPointGeometry(i.geometry));
  const conflicts = [];
  // Dieselben Widersprüche noch einmal als Daten, damit die App sie verständlich erklären kann
  const conflictInfo = [];
  const cats = new Set(items.map((i) => i.category));
  if (cats.size > 1) {
    conflicts.push(
      'Quellen beschreiben es unterschiedlich: ' +
        items.map((i) => `${ctx.label(i.source)}: ${CATEGORY_LABELS[i.category]}`).join(' / ')
    );
    conflictInfo.push({ kind: 'art', parts: items.map((i) => ({ source: ctx.label(i.source), value: CATEGORY_LABELS[i.category] })) });
  }
  const ends = items.filter((i) => i.end);
  if (ends.length > 1) {
    const times = ends.map((i) => Date.parse(i.end));
    if (Math.max(...times) - Math.min(...times) > 86400000) {
      conflicts.push('Unterschiedliches Ende: ' + ends.map((i) => `${ctx.label(i.source)}: ${formatBerlin(i.end, false)}`).join(' / '));
      conflictInfo.push({ kind: 'ende', parts: ends.map((i) => ({ source: ctx.label(i.source), value: i.end })) });
    }
  }
  const notes = [];
  const streetHits = [...new Set(items.flatMap((i) => i.rel.streetHits || []))];
  if (main.rel.relation === 'strasse') {
    notes.push(`Betrifft ${streetHits.join(', ')} (Straße deiner Strecke). Die Quelle nennt nur einen Punkt – genaue Lage unsicher.`);
  }
  if (main.rel.relation === 'umleitung') {
    notes.push(`Die Umleitung führt über ${streetHits.join(', ')} – dort kann mehr Verkehr sein.`);
  }
  for (const i of items) for (const n of i.notes || []) if (!notes.includes(n)) notes.push(n);
  const delays = items.map((i) => i.delaySeconds).filter((d) => d > 0);
  const group = {
    key: main.id,
    category: main.category,
    categoryLabel: CATEGORY_LABELS[main.category],
    title: main.title,
    relation: main.rel.relation,
    otherRoad: main.rel.otherRoad || null,
    distanceM: Math.min(...items.map((i) => i.rel.distanceM)),
    alongM: main.rel.alongM,
    timing: bestTiming,
    start: main.start,
    end: main.end,
    delaySeconds: delays.length ? Math.max(...delays) : null,
    geometry: (lineItem || main).geometry,
    sources: [...new Set(items.map((i) => i.source))],
    conflicts,
    conflictInfo,
    notes,
    items: sorted.map((i) => ({
      source: i.source,
      sourceLabel: ctx.label(i.source),
      category: i.category,
      categoryLabel: CATEGORY_LABELS[i.category],
      title: i.title,
      description: i.description,
      longText: i.longText || '',
      start: i.start,
      end: i.end,
      updated: i.updated,
      link: i.link || null,
      details: Object.fromEntries(Object.entries(i.details || {}).filter(([, v]) => v)),
      severity: i.severity,
      distanceM: i.rel.distanceM,
    })),
  };
  group.severity = severityOf(group, ctx);
  return group;
}

const SEVERITY_RANK = { rot: 3, gelb: 2, info: 1 };

function sortGroups(list) {
  return list.sort(
    (a, b) =>
      SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] ||
      (a.alongM ?? 1e12) - (b.alongM ?? 1e12)
  );
}

function fmtMin(s) {
  return `${Math.round(s / 60)} min`;
}

/**
 * Führt den Check für eine gespeicherte Strecke aus.
 * @param {object} route  gespeicherte Strecke (coords, waypoints, streets, roads, corridorM ...)
 * @param {object} [opts]
 */
export async function runCheck(route, { sources = allSources, now = Date.now(), lookaheadDays = 14 } = {}) {
  const corridorM = route.corridorM || 300;
  const idx = new RouteIndex(route.coords);
  const routeCtx = { ...route, bbox: idx.bbox };
  const ctx = { now, corridorM, label: (id) => sources.find((s) => s.id === id)?.label || id };

  const statuses = [];
  const collected = [];
  let live = null;

  await Promise.all(
    sources.map(async (src) => {
      const base = { id: src.id, label: src.label, provider: src.provider, license: src.license, infoUrl: src.infoUrl };
      const applies = src.appliesTo(routeCtx);
      if (applies !== true) {
        statuses.push({ ...base, status: 'uebersprungen', message: applies });
        return;
      }
      const t0 = Date.now();
      try {
        const res = await withTimeout(src.fetch(routeCtx, ctx), SOURCE_TIMEOUT_MS, src.label);
        const incidents = res.incidents || [];
        if (src.id === 'tomtom') live = res.meta?.live || null;
        collected.push(...incidents);
        statuses.push({
          ...base,
          status: res.stale ? 'veraltet' : 'ok',
          message: (res.warnings || []).join(' ') || null,
          fetchedAt: new Date().toISOString(),
          dataUpdated: res.dataUpdated || null,
          count: incidents.length,
          durationMs: Date.now() - t0,
          meta: res.meta && src.id !== 'tomtom' ? res.meta : undefined,
        });
      } catch (err) {
        statuses.push({
          ...base,
          status: 'fehler',
          message: err.message,
          fetchedAt: new Date().toISOString(),
          durationMs: Date.now() - t0,
        });
      }
    })
  );

  // Auf die Strecke beziehen und zeitlich filtern
  const relevant = [];
  let laterCount = 0;
  for (const inc of collected) {
    const t = timing(inc, new Date(now), lookaheadDays);
    if (t === 'vorbei') continue;
    if (t === 'spaeter') {
      laterCount++;
      continue;
    }
    const rel = relateIncident(inc, route, idx, corridorM);
    if (!rel) continue;
    // Bei einzelnen Zeitfenstern das laufende bzw. nächste Fenster anzeigen
    const w = currentWindow(inc, new Date(now));
    relevant.push({ ...inc, ...(w ? { start: w.start, end: w.end } : {}), timing: t, rel });
  }
  for (const s of statuses) {
    if (s.status === 'ok' || s.status === 'veraltet') s.relevant = relevant.filter((i) => i.source === s.id).length;
  }

  const groups = groupIncidents(relevant).map((items) => buildGroup(items, ctx));

  const sections = {
    strecke: sortGroups(groups.filter((g) => g.timing === 'aktiv' && (g.relation === 'strecke' || g.relation === 'strasse'))),
    auswirkung: sortGroups(groups.filter((g) => g.timing === 'aktiv' && (g.relation === 'umleitung' || g.relation === 'kreuzt'))),
    geplant: sortGroups(groups.filter((g) => g.timing === 'geplant' && g.relation !== 'nahe' && g.relation !== 'andere')),
    // „andere“: auf einer anderen Straße, die die Strecke nur kreuzt (Brücke) – wie „in der Nähe“
    nahe: sortGroups(groups.filter((g) => g.relation === 'nahe' || g.relation === 'andere')),
  };

  // Widersprüche zwischen den Quellen
  const contradictions = [];
  const tomtomOk = statuses.find((s) => s.id === 'tomtom')?.status === 'ok';
  if (tomtomOk && live && (live.trafficDelayS || 0) < 60) {
    for (const g of sections.strecke) {
      if (!g.sources.includes('tomtom') && ['sperrung', 'ampel', 'spur', 'stau', 'unfall'].includes(g.category)) {
        contradictions.push(
          `TomTom: freie Fahrt, keine Verzögerung – ${g.items[0].sourceLabel}: ${g.categoryLabel} „${g.title}“`
        );
        g.conflictInfo.push({ kind: 'tomtom-frei', parts: [{ source: g.items[0].sourceLabel, value: g.categoryLabel }] });
      }
    }
  }
  for (const g of groups) {
    if (g.relation === 'nahe' || g.relation === 'andere') continue;
    for (const c of g.conflicts) contradictions.push(`${g.title}: ${c}`);
  }
  if (live && live.deviation !== null && live.deviation > 0.15) {
    contradictions.push(
      `TomTom schickt dich heute über eine andere Strecke (${Math.round(live.deviation * 100)} % weichen von deiner Route ab). Das deutet oft auf ein Hindernis hin.`
    );
  }

  // Gesamturteil
  const failed = statuses.filter((s) => s.status === 'fehler');
  const stale = statuses.filter((s) => s.status === 'veraltet');
  const active = [...sections.strecke, ...sections.auswirkung, ...sections.geplant];
  const reasons = [];
  let level = 'gruen';
  if (active.some((g) => g.severity === 'rot')) level = 'rot';
  else if (active.some((g) => g.severity === 'gelb')) level = 'gelb';
  if (live) {
    if (live.trafficDelayS >= 600) level = 'rot';
    else if (live.trafficDelayS >= 180 && level === 'gruen') level = 'gelb';
    if (live.trafficDelayS >= 60) reasons.push(`TomTom: ${fmtMin(live.trafficDelayS)} Verzögerung durch Verkehr.`);
    if (live.deviation > 0.15 && level === 'gruen') level = 'gelb';
  }
  const onRoute = sections.strecke.length;
  if (onRoute) reasons.push(`${onRoute} Meldung${onRoute === 1 ? '' : 'en'} auf deiner Strecke.`);
  if (sections.auswirkung.length) reasons.push(`${sections.auswirkung.length} Meldung(en), die deine Strecke beeinflussen können.`);
  if (sections.geplant.length) reasons.push(`${sections.geplant.length} geplante Maßnahme(n) in den nächsten ${lookaheadDays} Tagen.`);
  if (failed.length) reasons.push(`Nicht erreichbar: ${failed.map((s) => s.label).join(', ')}.`);
  if (stale.length) reasons.push(`Möglicherweise veraltet: ${stale.map((s) => s.label).join(', ')}.`);

  const headlines = {
    rot: 'Achtung: Behinderung auf deiner Strecke',
    gelb: 'Einschränkungen auf deiner Strecke möglich',
    gruen: 'Keine Meldungen auf deiner Strecke',
    unsicher: 'Keine Meldungen gefunden – aber nicht alle Quellen haben geantwortet',
  };
  if (level === 'gruen' && (failed.length || stale.length)) level = 'unsicher';
  if (level === 'gruen') reasons.push('Alle abgefragten Quellen haben geantwortet.');

  return {
    routeId: route.id,
    routeName: route.name,
    checkedAt: new Date(now).toISOString(),
    corridorM,
    lookaheadDays,
    verdict: {
      level,
      headline: headlines[level],
      incomplete: failed.length > 0 || stale.length > 0,
      reasons,
    },
    live: live ? { ...live } : null,
    sections,
    contradictions,
    laterCount,
    sources: statuses.sort((a, b) => sources.findIndex((s) => s.id === a.id) - sources.findIndex((s) => s.id === b.id)),
    googleMapsUrl: googleMapsUrl(route),
  };
}
