// TomTom: Live-Route (Fahrzeit, Verzögerung, ob heute anders gefahren wird) und Verkehrsmeldungen.
import { calculateRoute, hasTomtomKey, incidentsAlong } from '../tomtom.js';
import { RouteIndex } from '../geo.js';
import { classifyText } from '../incident.js';
import { clean, joinText, newestIso } from './common.js';

const ICON_CATEGORY = {
  0: 'sonstiges',
  1: 'unfall',
  2: 'wetter', // Nebel
  3: 'gefahr',
  4: 'wetter', // Regen
  5: 'wetter', // Glätte
  6: 'stau',
  7: 'spur',
  8: 'sperrung',
  9: 'baustelle',
  10: 'wetter', // Wind
  11: 'gefahr', // Überflutung
  14: 'gefahr', // Pannenfahrzeug
};
const MAGNITUDE = { 0: 'unbekannt', 1: 'gering', 2: 'mittel', 3: 'groß', 4: 'unbestimmt' };

export function parseTomtomIncident(inc) {
  const p = inc.properties || {};
  const events = (p.events || []).map((e) => clean(e.description)).filter(Boolean);
  let category = ICON_CATEGORY[p.iconCategory] || 'sonstiges';
  // Baustellen mit Ampel/einspuriger Führung hervorheben
  if (category === 'baustelle' || category === 'spur') {
    const c = classifyText(events.join(' '), category);
    if (c === 'ampel') category = 'ampel';
  }
  const where = p.from && p.to && p.from !== p.to ? `${clean(p.from)} → ${clean(p.to)}` : clean(p.from || p.to);
  const roads = (p.roadNumbers || []).join(', ');
  return {
    id: `tomtom:${p.id}`,
    source: 'tomtom',
    category,
    title: joinText(events[0] || category, where),
    street: clean(p.from || ''),
    roads: (p.roadNumbers || []).map((r) => String(r).replace(/\s+/g, '')),
    description: joinText(roads, events.slice(1).join(', ')),
    start: p.startTime ? new Date(p.startTime).toISOString() : null,
    end: p.endTime ? new Date(p.endTime).toISOString() : null,
    updated: p.lastReportTime ? new Date(p.lastReportTime).toISOString() : null,
    geometry: inc.geometry,
    delaySeconds: p.delay ?? null,
    details: {
      Verzögerung: p.delay ? `${Math.round(p.delay / 60)} min` : null,
      Ausmaß: MAGNITUDE[p.magnitudeOfDelay] ?? null,
      Länge: p.length ? `${Math.round(p.length)} m` : null,
      Wahrscheinlichkeit: p.probabilityOfOccurrence && p.probabilityOfOccurrence !== 'certain' ? p.probabilityOfOccurrence : null,
    },
    future: p.timeValidity === 'future',
  };
}

export default {
  id: 'tomtom',
  label: 'TomTom (Live-Verkehr und Meldungen)',
  provider: 'TomTom Routing API und Traffic API',
  license: '© TomTom',
  infoUrl: 'https://developer.tomtom.com/',

  appliesTo() {
    return true;
  },

  async fetch(route, ctx) {
    if (!hasTomtomKey()) {
      throw new Error('Kein TomTom-API-Schlüssel eingetragen (siehe „Einstellungen“). Ohne ihn fehlen Live-Verkehr und Staumeldungen.');
    }
    const [live, rawIncidents] = await Promise.all([
      calculateRoute(route.waypoints.map((w) => w.position), { traffic: true }),
      incidentsAlong(route.coords, { corridorM: ctx.corridorM }),
    ]);
    const incidents = rawIncidents.map(parseTomtomIncident);
    // Weicht die heutige Live-Route von der gespeicherten Strecke ab?
    let deviation = null;
    try {
      deviation = new RouteIndex(route.coords).deviationFrom(live.coords, 60);
    } catch {
      deviation = null;
    }
    return {
      incidents,
      dataUpdated: newestIso(incidents.map((i) => i.updated)) || new Date(ctx.now).toISOString(),
      meta: {
        live: {
          lengthM: live.summary.lengthM,
          travelTimeS: live.summary.travelTimeS,
          trafficDelayS: live.summary.trafficDelayS,
          noTrafficTimeS: live.summary.noTrafficTimeS,
          historicTimeS: live.summary.historicTimeS,
          deviation,
          coords: deviation !== null && deviation > 0.1 ? live.coords : null,
        },
      },
    };
  },
};
