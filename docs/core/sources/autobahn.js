// Autobahn-API des Bundes (Die Autobahn GmbH): Baustellen, Warnungen (Stau), Sperrungen.
// Wird nur für Autobahnen abgefragt, die auf der Strecke liegen.
import { fetchData } from '../http.js';
import { padBbox } from '../geo.js';
import { classifyText, hasTrafficLight } from '../incident.js';
import { parseDate } from '../time.js';
import { clean, joinText, newestIso } from './common.js';

const BASE = 'https://verkehr.autobahn.de/o/autobahn';
const SERVICES = ['roadworks', 'warning', 'closure'];

export function motorwaysOf(route) {
  const set = new Set();
  for (const r of route.roads || []) {
    const m = String(r).replace(/\s+/g, '').match(/^A(\d{1,3})$/i);
    if (m) set.add(`A${m[1]}`);
  }
  return [...set];
}

function inBbox(c, b) {
  return c && c[0] >= b[0] && c[0] <= b[2] && c[1] >= b[1] && c[1] <= b[3];
}

export function parseAutobahnItem(item, service, road) {
  const desc = (item.description || []).map(clean).filter(Boolean);
  const text = joinText(item.title, item.subtitle, ...desc);
  const endMatch = desc.join(' ').match(/Ende:\s*(\d{1,2}\.\d{1,2}\.\d{2,4})(?:\s*um\s*(\d{1,2}:\d{2}))?/);
  const end = endMatch ? parseDate(`${endMatch[1]} ${endMatch[2] || ''}`.trim(), { endOfDay: !endMatch[2] }) : null;
  let category;
  if (service === 'closure' || item.isBlocked === 'true' || item.isBlocked === true) category = 'sperrung';
  else if (service === 'warning') category = classifyText(text, 'stau');
  else category = classifyText(text, 'baustelle');
  if (category === 'baustelle' && hasTrafficLight(text)) category = 'ampel';
  // Bei Autobahn-Baustellen steht "gesperrt" oft nur für einzelne Fahrstreifen.
  if (service === 'roadworks' && category === 'sperrung' && !(item.isBlocked === 'true' || item.isBlocked === true)) category = 'spur';

  const coord = item.coordinate ? [Number(item.coordinate.long), Number(item.coordinate.lat)] : null;
  const geometry = item.geometry?.coordinates?.length ? item.geometry : coord ? { type: 'Point', coordinates: coord } : null;
  const delay = item.delayTimeValue ? Number(item.delayTimeValue) * 60 : null;
  return {
    id: `autobahn:${item.identifier}`,
    source: 'autobahn',
    category,
    title: clean(item.title) || `${road} ${service}`,
    street: road,
    description: joinText(item.subtitle, ...desc.slice(0, 8)),
    start: parseDate(item.startTimestamp),
    end,
    updated: null,
    geometry,
    delaySeconds: delay,
    details: {
      Richtung: clean(item.subtitle),
      'Durchschnittstempo': item.averageSpeed ? `${item.averageSpeed} km/h` : null,
    },
    future: item.future === true,
  };
}

export default {
  id: 'autobahn',
  label: 'Autobahn GmbH (Baustellen, Stau, Sperrungen)',
  provider: 'Die Autobahn GmbH des Bundes, verkehr.autobahn.de',
  license: 'Daten der Autobahn GmbH des Bundes',
  infoUrl: 'https://autobahn.api.bund.dev/',

  appliesTo(route) {
    const roads = motorwaysOf(route);
    return roads.length ? true : 'Keine Autobahn auf der Strecke';
  },

  async fetch(route, ctx) {
    const roads = motorwaysOf(route);
    const box = padBbox(route.bbox, ctx.corridorM + 500);
    const incidents = [];
    const errors = [];
    const jobs = [];
    for (const road of roads) {
      for (const service of SERVICES) {
        jobs.push(
          fetchData(`${BASE}/${road}/services/${service}`, { cacheMs: 2 * 60 * 1000, timeoutMs: 20000 })
            .then((data) => {
              const list = data[service] || data.roadworks || data.warning || data.closure || [];
              for (const item of list) {
                const c = item.coordinate ? [Number(item.coordinate.long), Number(item.coordinate.lat)] : null;
                if (c && !inBbox(c, box)) {
                  // auch Linien prüfen, deren Anfangspunkt außerhalb liegt
                  const coords = item.geometry?.coordinates || [];
                  if (!coords.some((p) => inBbox(p, box))) continue;
                }
                incidents.push(parseAutobahnItem(item, service, road));
              }
            })
            .catch((err) => errors.push(`${road}/${service}: ${err.message}`))
        );
      }
    }
    await Promise.all(jobs);
    if (errors.length === jobs.length) throw new Error(errors[0]);
    return {
      incidents,
      dataUpdated: newestIso(incidents.map((i) => i.updated)),
      warnings: errors.length ? [`Teilweise nicht abrufbar: ${errors.join('; ')}`] : [],
      meta: { roads },
    };
  },
};
