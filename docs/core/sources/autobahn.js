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

const DAY = '(\\d{1,2}\\.\\d{1,2}\\.\\d{2,4})';
const TIME = '(\\d{1,2}:\\d{2})';
const at = (d, t) => parseDate(`${d} ${t === '24:00' ? '23:59' : t}`);

/**
 * Zeitangaben aus dem Beschreibungstext der Autobahn GmbH:
 * „Beginn: 18.12.26 um 22:00 Uhr“, „Ende: 21.12.26 um 04:00 Uhr“, „(Ende der Gesamtmaßnahme: 20.12.26)“
 * und einzelne Zeitfenster wie „20.12.26 von 12:00 bis 14:00 Uhr“ oder „17.12.26 20:00 bis zum 18.12.26 05:00 Uhr.“
 */
export function parseAutobahnTimes(desc) {
  const all = desc.join('\n');
  const one = (label) => {
    const m = all.match(new RegExp(`${label}:\\s*${DAY}(?:\\s*um\\s*${TIME})?`));
    return m ? (m[2] ? at(m[1], m[2]) : parseDate(m[1], { endOfDay: label !== 'Beginn' })) : null;
  };
  let start = one('Beginn');
  let end = one('Ende') || one('Ende der Gesamtmaßnahme');
  const windows = [];
  for (const line of desc) {
    let m = line.match(new RegExp(`^${DAY}\\s+von\\s+${TIME}\\s+bis\\s+${TIME}`));
    if (m) {
      const a = at(m[1], m[2]);
      let b = at(m[1], m[3]);
      if (a && b && Date.parse(b) <= Date.parse(a)) b = new Date(Date.parse(b) + 86400000).toISOString(); // über Mitternacht
      if (a && b) windows.push({ start: a, end: b });
      continue;
    }
    m = line.match(new RegExp(`^${DAY}\\s+${TIME}\\s+bis\\s+(?:zum\\s+)?${DAY}\\s+${TIME}`));
    if (m) {
      const a = at(m[1], m[2]);
      const b = at(m[3], m[4]);
      if (a && b) windows.push({ start: a, end: b });
    }
  }
  if (windows.length) {
    windows.sort((x, y) => Date.parse(x.start) - Date.parse(y.start));
    start = start || windows[0].start;
    const last = windows.reduce((mx, w) => (Date.parse(w.end) > Date.parse(mx) ? w.end : mx), windows[0].end);
    if (!end || Date.parse(last) > Date.parse(end)) end = last;
  }
  return { start, end, windows };
}

export function parseAutobahnItem(item, service, road) {
  const desc = (item.description || []).map(clean).filter(Boolean);
  const text = joinText(item.title, item.subtitle, ...desc);
  const times = parseAutobahnTimes(desc);
  const end = times.end;
  // Die Liste einer Autobahn enthält auch Meldungen anderer Autobahnen (z. B. A226 in der Liste der A1)
  const ownRoad = (String(item.title || '').match(/^\s*(A\s?\d{1,3})\b/)?.[1] || road || '').replace(/\s+/g, '');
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
    title: clean(item.title) || `${ownRoad} ${service}`,
    street: ownRoad,
    roads: ownRoad ? [ownRoad] : [],
    description: joinText(item.subtitle, ...desc.slice(0, 8)),
    start: times.start || parseDate(item.startTimestamp),
    windows: times.windows.length ? times.windows : undefined,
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
  web: { name: 'autobahn.de', url: 'https://www.autobahn.de/' },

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
