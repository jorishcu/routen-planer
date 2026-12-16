// Zugriff auf die TomTom-Schnittstellen (Adresssuche, Routing, Verkehrsmeldungen).
// Den API-Schlüssel trägt die Person in der App unter „Einstellungen“ ein; er wird nur in ihrem
// Browser gespeichert und steht nirgends im Code oder im Repository.
import { fetchData, SourceError } from './http.js';
import { chunkBboxes } from './geo.js';

let apiKey = '';
let baseUrl = 'https://api.tomtom.com';

export function setTomtomKey(key) {
  apiKey = String(key || '').trim();
}

/** Nur für Tests: nachgebauten TomTom-Server verwenden. */
export function setTomtomBaseUrl(url) {
  baseUrl = url;
}

const BASE = () => baseUrl;

export function hasTomtomKey() {
  return Boolean(apiKey);
}

function requireKey() {
  if (!apiKey) {
    const err = new SourceError('Kein TomTom-API-Schlüssel eingetragen (siehe „Einstellungen“).');
    err.missingKey = true;
    throw err;
  }
  return apiKey;
}

/** Adresssuche. Gibt eine Liste { label, position:[lon,lat], type } zurück. */
export async function geocode(query) {
  const key = requireKey();
  const params = new URLSearchParams({
    key,
    language: 'de-DE',
    countrySet: 'DE,AT,CH,DK,NL,PL,BE,LU,FR,CZ',
    limit: '6',
    typeahead: 'true',
  });
  const url = `${BASE()}/search/2/search/${encodeURIComponent(query)}.json?${params}`;
  const data = await fetchData(url, { timeoutMs: 10000, cacheMs: 10 * 60 * 1000 });
  return (data.results || []).map((r) => ({
    label: r.poi?.name ? `${r.poi.name}, ${r.address?.freeformAddress || ''}` : r.address?.freeformAddress || query,
    position: [r.position.lon, r.position.lat],
    type: r.type,
  }));
}

/**
 * Berechnet eine Autoroute über die angegebenen Punkte ([lon,lat]).
 * @param {number[][]} points
 * @param {{traffic?: boolean}} opts
 */
export async function calculateRoute(points, { traffic = true } = {}) {
  const key = requireKey();
  if (points.length < 2) throw new Error('Mindestens Start und Ziel nötig');
  const locs = points.map((p) => `${p[1]},${p[0]}`).join(':');
  const params = new URLSearchParams({
    key,
    traffic: String(traffic),
    travelMode: 'car',
    routeType: 'fastest',
    routeRepresentation: 'polyline',
    computeTravelTimeFor: 'all',
    instructionsType: 'coded',
    language: 'de-DE',
  });
  params.append('sectionType', 'traffic');
  const url = `${BASE()}/routing/1/calculateRoute/${locs}/json?${params}`;
  const data = await fetchData(url, { timeoutMs: 20000 });
  return parseRouteResponse(data);
}

/** Wandelt die TomTom-Antwort in ein einfaches Format um (auch für Tests nutzbar). */
export function parseRouteResponse(data) {
  const route = data.routes?.[0];
  if (!route) throw new SourceError('TomTom hat keine Route gefunden.');
  const coords = [];
  for (const leg of route.legs || []) {
    for (const p of leg.points || []) {
      const c = [p.longitude, p.latitude];
      const last = coords[coords.length - 1];
      if (!last || last[0] !== c[0] || last[1] !== c[1]) coords.push(c);
    }
  }
  const instructions = route.guidance?.instructions || [];
  const streets = new Set();
  const roads = new Set();
  for (const ins of instructions) {
    if (ins.street) streets.add(ins.street.trim());
    for (const rn of ins.roadNumbers || []) roads.add(rn.replace(/\s+/g, ''));
  }
  const trafficSections = (route.sections || [])
    .filter((s) => s.sectionType === 'TRAFFIC')
    .map((s) => ({
      category: s.simpleCategory,
      delaySeconds: s.delayInSeconds ?? null,
      magnitude: s.magnitudeOfDelay ?? null,
      startIndex: s.startPointIndex,
      endIndex: s.endPointIndex,
      eventId: s.eventId ?? null,
    }));
  const sum = route.summary || {};
  return {
    coords,
    streets: [...streets],
    roads: [...roads],
    summary: {
      lengthM: sum.lengthInMeters,
      travelTimeS: sum.travelTimeInSeconds,
      trafficDelayS: sum.trafficDelayInSeconds ?? 0,
      noTrafficTimeS: sum.noTrafficTravelTimeInSeconds ?? null,
      historicTimeS: sum.historicTrafficTravelTimeInSeconds ?? null,
      liveTimeS: sum.liveTrafficIncidentsTravelTimeInSeconds ?? null,
      departure: sum.departureTime ?? null,
    },
    trafficSections,
  };
}

const INCIDENT_FIELDS =
  '{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description,code,iconCategory},startTime,endTime,from,to,length,delay,roadNumbers,timeValidity,probabilityOfOccurrence,lastReportTime}}}';

/** Holt Verkehrsmeldungen (aktuell und geplant) entlang einer Strecke. */
export async function incidentsAlong(coords, { corridorM = 500 } = {}) {
  const key = requireKey();
  const boxes = chunkBboxes(coords, { maxKm2: 2000, padM: corridorM + 200 });
  const byId = new Map();
  for (const box of boxes) {
    const params = new URLSearchParams({
      key,
      bbox: box.map((v) => v.toFixed(5)).join(','),
      fields: INCIDENT_FIELDS,
      language: 'de-DE',
      timeValidityFilter: 'present,future',
    });
    const url = `${BASE()}/traffic/services/5/incidentDetails?${params}`;
    const data = await fetchData(url, { timeoutMs: 20000, cacheMs: 60 * 1000 });
    for (const inc of data.incidents || []) {
      const id = inc.properties?.id || JSON.stringify(inc.geometry?.coordinates?.[0]);
      byId.set(id, inc);
    }
  }
  return [...byId.values()];
}
