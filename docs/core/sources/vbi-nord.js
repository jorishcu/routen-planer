// Baustelleninformationen des Landesbetriebs Straßenbau und Verkehr Schleswig-Holstein (LBV.SH).
// Der Dienst bündelt mehrere Länder: Schleswig-Holstein, Mecklenburg-Vorpommern, Hamburg,
// Niedersachsen, Autobahnen und Umleitungsstrecken. Lizenz: CC BY 4.0 (Namensnennung nötig).
import { fetchData } from '../http.js';
import { padBbox } from '../geo.js';
import { classifyText, hasTrafficLight } from '../incident.js';
import { parseDate, parseRange } from '../time.js';
import { clean, joinText, lowerKeys, routeTouches, wfsBbox4326, newestIso } from './common.js';

const BASE = 'https://dienste.gdi-sh.de/WFS_SH_Baustelleninformationen';

const REGIONS = {
  SH: [7.8, 53.35, 11.35, 55.1],
  MV: [10.55, 53.1, 14.45, 54.7],
  HH: [9.7, 53.39, 10.33, 53.97],
  NI: [6.6, 51.29, 11.6, 53.9],
};
const NORD = [6.6, 51.29, 14.45, 55.1];

function url(layer, bbox) {
  const params = new URLSearchParams({
    SERVICE: 'WFS',
    VERSION: '2.0.0',
    REQUEST: 'GetFeature',
    TYPENAMES: `Baustelleninformationen:${layer}`,
    OUTPUTFORMAT: 'GEOJSON',
    SRSNAME: 'EPSG:4326',
    BBOX: wfsBbox4326(bbox),
  });
  return `${BASE}?${params}`;
}

// Datumsangaben: "2026-06-22 23:00:00" ist UTC, "28.10.2026 17:00 Uhr" ist deutsche Ortszeit.
function zoneFor(s) {
  return /^\d{4}-\d{2}-\d{2}/.test(String(s || '').trim()) ? 'utc' : 'berlin';
}

function rangeOf(s) {
  return parseRange(s, { zone: zoneFor(s) });
}

const RE_TEMPORARY = /(kurzzeitig|zeitweise|zeitweilig)\w*\s+(\S+\s+)?(voll)?sperrung\w*/gi;

/** Baustellen als Linien (SH, Niedersachsen, Autobahn) – gleiche Feldnamen. */
export function parseLineLayer(f, sourceId, regionLabel) {
  const p = lowerKeys(f.properties);
  const [start, end] = rangeOf(p.dauer_der_bauphase);
  const restriction = clean(p['verkehrseinschränkung']);
  const hints = clean(p['hinweise_zur_verkehrsführung']);
  const measure = clean(p['art_der_maßnahme']);
  const text = joinText(restriction, hints, measure);
  let category = classifyText(text.replace(RE_TEMPORARY, ''), 'baustelle');
  if (/keine verkehrseinschränkung/i.test(restriction) && category === 'sperrung') category = 'baustelle';
  if (hasTrafficLight(text)) category = 'ampel';
  const road = clean(p['straßenname']);
  const details = {
    Bauphase: clean(p.typ_der_bauphase),
    Fahrtrichtung: clean(p.betroffene_fahrtrichtung),
    'Höchstgeschwindigkeit': p['höchstgeschwindigkeit_in_km_h'] ? `${p['höchstgeschwindigkeit_in_km_h']} km/h` : null,
    Restbreite: p.verbleibende_restbreite_in_m ? `${p.verbleibende_restbreite_in_m} m` : null,
    'Höhe max.': p['höhenbeschränkung_in_m'] ? `${p['höhenbeschränkung_in_m']} m` : null,
    'Gewicht max.': p['gewichtsbeschränkung_in_t'] ? `${p['gewichtsbeschränkung_in_t']} t` : null,
    Länge: p['länge_in_m'] ? `${p['länge_in_m']} m` : null,
  };
  return {
    id: `${sourceId}:${p.gmlid || p.objectid || f.id}`,
    source: sourceId,
    category,
    title: joinText(road, measure || 'Baustelle'),
    street: road,
    description: joinText(restriction, hints, p.umleitungsempfehlung ? `Umleitung: ${clean(p.umleitungsempfehlung)}` : ''),
    start,
    end,
    updated: parseDate(p.letztes_aktualisierungsdatum, { zone: zoneFor(p.letztes_aktualisierungsdatum) }),
    geometry: f.geometry,
    details: { Region: regionLabel, ...details },
  };
}

export function parseMV(f) {
  const p = lowerKeys(f.properties);
  const endZero = /00:00:00$/.test(clean(p.bauende));
  const text = joinText(p.sperrart, p['erläuterung'], p.verkehrslenkung, p['andere_maßnahmen']);
  let category = classifyText(text, 'baustelle');
  if (hasTrafficLight(text)) category = 'ampel';
  return {
    id: `vbi-mv:${p.gmlid || f.id}`,
    source: 'vbi-mv',
    category,
    title: joinText(`${clean(p.von)} – ${clean(p.nach)}`, p.sperrart),
    street: '',
    description: joinText(p['erläuterung'], p.verkehrslenkung, p['andere_maßnahmen'], p['sperrlänge'] ? `Länge ca. ${p['sperrlänge']} m` : ''),
    start: parseDate(p.baubeginn),
    end: parseDate(endZero ? clean(p.bauende).slice(0, 10) : p.bauende, { endOfDay: true }),
    updated: null,
    geometry: f.geometry,
    details: { Region: 'Mecklenburg-Vorpommern' },
    pointOnly: true,
  };
}

// Im Hamburger Text fehlen oft Leerzeichen: "Achterdwarszwischen Grabendamm ...gesperrt"
export function fixHamburgText(s) {
  return clean(s).replace(
    /([a-zäöüß.)])(zwischen|in Höhe|in beiden|in Richtung|Richtung|gesperrt|halbseitig|stadteinwärts|stadtauswärts|Fahrstreifen|ein Fahrstreifen|Einmündung|Kreuzung|Höhe)/g,
    '$1 $2'
  );
}

export function parseFHH(f) {
  const p = lowerKeys(f.properties);
  const info = fixHamburgText(p.informationen);
  const street = clean(info.replace(/^Hamburg,\s*/, '').split(/\s(zwischen|in Höhe|Höhe|in beiden|gesperrt|halbseitig|,)/)[0]);
  let category = classifyText(info, clean(p.header).toLowerCase() === 'sperrung' ? 'sperrung' : 'baustelle');
  if (hasTrafficLight(info)) category = 'ampel';
  return {
    id: `vbi-hh:${p.gmlid || f.id}`,
    source: 'vbi-hh',
    category,
    title: joinText(clean(p.header), street),
    street,
    description: info.replace(/^Hamburg,\s*/, ''),
    start: parseDate(p.baubeginn, { zone: 'utc' }),
    end: parseDate(p.bauende, { zone: 'utc', endOfDay: true }),
    updated: null,
    geometry: f.geometry,
    details: {},
    pointOnly: true,
  };
}

export function parseDetour(f) {
  const p = lowerKeys(f.properties);
  const [start, end] = parseRange(p['gültigkeit'], { zone: 'berlin' });
  return {
    id: `vbi-umleitung:${p.gmlid || f.id}`,
    source: 'vbi-umleitung',
    category: 'umleitung',
    title: 'Umleitungsstrecke',
    street: '',
    description: joinText(p['streckenführung'], p['geeignet_für'] ? `für ${clean(p['geeignet_für'])}` : '', p['zusätzlicher_zeitbedarf_in_min'] ? `+${p['zusätzlicher_zeitbedarf_in_min']} min` : ''),
    start,
    end,
    updated: null,
    geometry: f.geometry,
    details: {},
  };
}

function makeSource({ id, label, web, layer, region, parse }) {
  return {
    id,
    label,
    web,
    provider: 'LBV.SH – Baustelleninformationen (gdi-sh.de)',
    license: 'CC BY 4.0, Landesbetrieb Straßenbau und Verkehr Schleswig-Holstein',
    infoUrl: 'https://opendata.schleswig-holstein.de/dataset/baustellen-schleswig-holstein',
    appliesTo(route) {
      return routeTouches(route, region) ? true : 'Strecke liegt nicht im Gebiet';
    },
    async fetch(route, ctx) {
      const pad = parse.pointOnly ? Math.max(ctx.corridorM, 1500) : ctx.corridorM + 200;
      const data = await fetchData(url(layer, padBbox(route.bbox, pad)), { cacheMs: 5 * 60 * 1000, timeoutMs: 30000 });
      const incidents = (data.features || []).filter((f) => f.geometry).map(parse);
      return { incidents, dataUpdated: newestIso(incidents.map((i) => i.updated)) };
    },
  };
}

parseMV.pointOnly = true;
parseFHH.pointOnly = true;

export const vbiSources = [
  makeSource({
    id: 'vbi-sh',
    web: { name: 'LBV.SH', url: 'https://www.schleswig-holstein.de/DE/landesregierung/ministerien-behoerden/LBVSH/Service/Baustellen' },
    label: 'Baustellen Schleswig-Holstein (LBV.SH)',
    layer: 'Baustellen_SH',
    region: REGIONS.SH,
    parse: (f) => parseLineLayer(f, 'vbi-sh', 'Schleswig-Holstein'),
  }),
  makeSource({
    id: 'vbi-mv',
    // Öffentliche Seite des eigentlichen Herausgebers (die Daten kommen gesammelt über den LBV.SH)
    web: { name: 'strassen-mv.de', url: 'https://www.strassen-mv.de/' },
    label: 'Baustellen Mecklenburg-Vorpommern (über LBV.SH)',
    layer: 'Baustellen_MV',
    region: REGIONS.MV,
    parse: parseMV,
  }),
  makeSource({
    id: 'vbi-hh',
    // Öffentliche Seite des eigentlichen Herausgebers (die Daten kommen gesammelt über den LBV.SH)
    web: { name: 'hamburg.de', url: 'https://www.hamburg.de/verkehr/stau-und-baustellen/baustellenkarte-1073996' },
    label: 'Sperrungen Hamburg (Verkehrsmeldungen über LBV.SH)',
    layer: 'Baustellen_FHH',
    region: REGIONS.HH,
    parse: parseFHH,
  }),
  makeSource({
    id: 'vbi-ni',
    // Öffentliche Seite des eigentlichen Herausgebers (die Daten kommen gesammelt über den LBV.SH)
    web: { name: 'strassenbau.niedersachsen.de', url: 'https://www.strassenbau.niedersachsen.de/' },
    label: 'Baustellen Niedersachsen (über LBV.SH)',
    layer: 'Baustellen_Niedersachsen',
    region: REGIONS.NI,
    parse: (f) => parseLineLayer(f, 'vbi-ni', 'Niedersachsen'),
  }),
  makeSource({
    id: 'vbi-autobahn',
    // Öffentliche Seite des eigentlichen Herausgebers (die Daten kommen gesammelt über den LBV.SH)
    web: { name: 'autobahn.de', url: 'https://www.autobahn.de/' },
    label: 'Autobahn-Baustellen Nord (über LBV.SH)',
    layer: 'Baustellen_Autobahn',
    region: NORD,
    parse: (f) => parseLineLayer(f, 'vbi-autobahn', 'Autobahn'),
  }),
  makeSource({
    id: 'vbi-umleitung',
    web: { name: 'LBV.SH', url: 'https://www.schleswig-holstein.de/DE/landesregierung/ministerien-behoerden/LBVSH/Service/Baustellen' },
    label: 'Umleitungsstrecken Schleswig-Holstein (LBV.SH)',
    layer: 'Umleitungsstrecken',
    region: REGIONS.SH,
    parse: parseDetour,
  }),
];
