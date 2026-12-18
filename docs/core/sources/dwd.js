// Amtliche Wetterwarnungen des Deutschen Wetterdienstes (DWD), auf Gemeinde-Ebene.
// Abgefragt werden nur Gemeinden, durch die die Strecke führt.
import { fetchData } from '../http.js';
import { simplify } from '../geo.js';
import { parseDate } from '../time.js';
import { clean, newestIso } from './common.js';

const BASE = 'https://maps.dwd.de/geoserver/dwd/ows';
const GERMANY = [5.8, 47.2, 15.1, 55.1];
const SEVERITY_DE = { Minor: 'Wetterwarnung', Moderate: 'Markante Wetterwarnung', Severe: 'Unwetterwarnung', Extreme: 'Extreme Unwetterwarnung' };

/** Strecke auf höchstens maxPoints Punkte vereinfachen, damit die Anfrage kurz bleibt. */
export function routeLineForQuery(coords, maxPoints = 120) {
  let tol = 25;
  let line = simplify(coords, tol);
  while (line.length > maxPoints && tol < 50000) {
    tol *= 2;
    line = simplify(coords, tol);
  }
  // Der DWD-Filter erwartet "Breite Länge".
  return line.map((c) => `${c[1].toFixed(5)} ${c[0].toFixed(5)}`).join(', ');
}

/** Fasst gleiche Warnungen für mehrere Gemeinden zusammen. */
export function parseWarnings(features) {
  const groups = new Map();
  for (const f of features) {
    const p = f.properties || {};
    if (p.STATUS && p.STATUS !== 'Actual') continue;
    const key = `${p.EVENT}|${p.ONSET}|${p.EXPIRES}|${p.SEVERITY}`;
    let g = groups.get(key);
    if (!g) {
      g = { p, areas: new Set() };
      groups.set(key, g);
    }
    if (p.AREADESC || p.NAME) g.areas.add(clean(p.AREADESC || p.NAME));
  }
  return [...groups.values()].map(({ p, areas }) => {
    const areaList = [...areas];
    return {
      id: `dwd:${p.EVENT}:${p.ONSET}:${p.EXPIRES}`,
      source: 'dwd',
      category: 'wetter',
      title: clean(p.HEADLINE) || `${SEVERITY_DE[p.SEVERITY] || 'Warnung'}: ${clean(p.EVENT)}`,
      street: '',
      description: clean(p.DESCRIPTION),
      longText: clean(p.INSTRUCTION),
      start: parseDate(p.ONSET),
      end: parseDate(p.EXPIRES),
      updated: parseDate(p.SENT),
      geometry: null,
      relationOverride: { relation: 'strecke', distanceM: 0 },
      severity: p.SEVERITY,
      details: {
        Stufe: SEVERITY_DE[p.SEVERITY] || p.SEVERITY,
        Gebiet: areaList.length > 4 ? `${areaList.slice(0, 4).join(', ')} und ${areaList.length - 4} weitere` : areaList.join(', '),
      },
    };
  });
}

export default {
  id: 'dwd',
  label: 'Wetterwarnungen (Deutscher Wetterdienst)',
  provider: 'Deutscher Wetterdienst, GeoServer',
  license: 'Quelle: Deutscher Wetterdienst',
  infoUrl: 'https://www.dwd.de/DE/leistungen/opendata/opendata.html',
  web: { name: 'dwd.de', url: 'https://www.dwd.de/DE/wetter/warnungen/warnWetter_node.html' },

  appliesTo(route) {
    const b = route.bbox;
    return b[2] >= GERMANY[0] && b[0] <= GERMANY[2] && b[3] >= GERMANY[1] && b[1] <= GERMANY[3]
      ? true
      : 'Strecke liegt nicht in Deutschland';
  },

  async fetch(route) {
    const params = new URLSearchParams({
      service: 'WFS',
      version: '2.0.0',
      request: 'GetFeature',
      typeName: 'dwd:Warnungen_Gemeinden',
      outputFormat: 'application/json',
      propertyName: 'NAME,AREADESC,EVENT,SEVERITY,ONSET,EXPIRES,HEADLINE,DESCRIPTION,INSTRUCTION,SENT,STATUS,EC_GROUP',
      CQL_FILTER: `INTERSECTS(THE_GEOM, LINESTRING(${routeLineForQuery(route.coords)}))`,
    });
    const data = await fetchData(`${BASE}?${params}`, { cacheMs: 5 * 60 * 1000, timeoutMs: 25000 });
    const incidents = parseWarnings(data.features || []);
    return {
      incidents,
      dataUpdated: newestIso(incidents.map((i) => i.updated)) || (data.timeStamp ? new Date(data.timeStamp).toISOString() : null),
    };
  },
};
