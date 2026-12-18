// Baustellen der Freien und Hansestadt Hamburg (Geodienste Hamburg, WFS).
// Zwei Listen: allgemeine Baustellen (Straßenbau, Bezirke, Leitungsbau ...) und Baustellen der Hamburger Energienetze.
import { fetchData } from '../http.js';
import { padBbox } from '../geo.js';
import { classifyText, hasTrafficLight } from '../incident.js';
import { parseDate } from '../time.js';
import { clean, fixAxisGermany, joinText, routeTouches } from './common.js';

const BASE = 'https://geodienste.hamburg.de/hh_wfs_baustellen';
const HAMBURG_BBOX = [9.7, 53.39, 10.33, 53.97];
const STALE_DAYS = 10;

function featureUrl(typeName, bbox) {
  const params = new URLSearchParams({
    SERVICE: 'WFS',
    VERSION: '2.0.0',
    REQUEST: 'GetFeature',
    TYPENAMES: typeName,
    OUTPUTFORMAT: 'application/geo+json',
    SRSNAME: 'EPSG:4326',
  });
  // BBOX in Ost/Nord-Reihenfolge passend zu SRSNAME=EPSG:4326 (Länge, Breite)
  if (bbox) params.set('BBOX', `${bbox.map((v) => v.toFixed(5)).join(',')},EPSG:4326`);
  return `${BASE}?${params}`;
}

// "kurzzeitige Vollsperrungen werden angekündigt" ist keine aktuelle Sperrung.
const RE_TEMPORARY = /(kurzzeitig|zeitweise|zeitweilig|einzelne)\w*\s+(\S+\s+)?(voll)?sperrung\w*/gi;

export function parseBaustelle(f) {
  const p = f.properties || {};
  const restriction = clean(p.einschraenkungsbegruendung);
  const classText = joinText(p.titel, restriction).replace(RE_TEMPORARY, '');
  const allText = joinText(p.titel, p.umfang, restriction, p.umleitungsbeschreibung);
  let category = classifyText(classText, 'baustelle');
  if (category !== 'ampel' && hasTrafficLight(allText)) category = 'ampel';
  const notes = [];
  if (RE_TEMPORARY.test(joinText(restriction, p.umfang))) notes.push('Zeitweise Vollsperrungen möglich (werden laut Stadt vorher angekündigt).');
  RE_TEMPORARY.lastIndex = 0;
  const street = clean(String(p.titel || '').split('/')[0]);
  return {
    id: `hamburg:${f.id}`,
    source: 'hamburg',
    category,
    title: clean(p.titel),
    street,
    description: joinText(restriction, p.umleitungsbeschreibung ? `Umleitung: ${clean(p.umleitungsbeschreibung)}` : ''),
    longText: clean(p.umfang),
    notes,
    start: parseDate(p.baubeginn),
    end: parseDate(p.bauende, { endOfDay: true }),
    updated: parseDate(p.letzteaktualisierung),
    geometry: fixAxisGermany(f.geometry),
    link: p.hatinternetlink && p.internetlink ? p.internetlink : null,
    details: {
      Träger: clean(p.organisation),
      'Busverkehr betroffen': p.istoepnveingeschraenkt ? clean(p.oevnveinschraenkungen) || 'ja' : null,
    },
    pointOnly: true,
  };
}

export function parseEnergienetze(f) {
  const p = f.properties || {};
  const where = joinText(p.strasse, p.hausnummer);
  return {
    id: `hamburg-hne:${f.id}`,
    source: 'hamburg',
    category: 'baustelle',
    title: `Leitungsarbeiten Energienetze: ${clean(p.strasse)} ${clean(p.hausnummer)}`.trim(),
    street: clean(p.strasse),
    description: joinText(where, p.ortsteil, p.laenge ? `ca. ${p.laenge} m` : ''),
    start: parseDate(p.begin),
    end: parseDate(p.end, { endOfDay: true }),
    updated: null,
    geometry: fixAxisGermany(f.geometry),
    link: null,
    details: { Träger: 'Hamburger Energienetze' },
    pointOnly: true,
  };
}

export default {
  id: 'hamburg',
  label: 'Baustellen Hamburg (Stadt)',
  provider: 'Freie und Hansestadt Hamburg, Geodienste',
  license: 'Datenlizenz Deutschland Namensnennung 2.0',
  infoUrl: 'https://geodienste.hamburg.de/hh_wfs_baustellen?SERVICE=WFS&REQUEST=GetCapabilities',
  web: { name: 'hamburg.de', url: 'https://www.hamburg.de/verkehr/stau-und-baustellen/baustellenkarte-1073996' },

  appliesTo(route) {
    return routeTouches(route, HAMBURG_BBOX) ? true : 'Strecke liegt nicht in Hamburg';
  },

  async fetch(route, ctx) {
    // Punktmeldungen stehen oft mitten in einer langen Baustelle: großzügig um die Strecke suchen.
    const bbox = padBbox(route.bbox, Math.max(ctx.corridorM, 1500));
    const [main, hne, newest] = await Promise.all([
      fetchData(featureUrl('de.hh.up:baustelle', bbox), { cacheMs: 5 * 60 * 1000 }),
      fetchData(featureUrl('de.hh.up:hamburger_energienetze', bbox), { cacheMs: 5 * 60 * 1000 }),
      // Neueste Änderung der gesamten Liste: zeigt, ob der Dienst aktuelle Daten liefert.
      fetchData(
        `${BASE}?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=de.hh.up:baustelle&OUTPUTFORMAT=application/geo%2Bjson&COUNT=1&SORTBY=letzteaktualisierung%20DESC`,
        { cacheMs: 30 * 60 * 1000 }
      ).catch(() => null),
    ]);
    const incidents = [
      ...(main.features || []).map(parseBaustelle),
      ...(hne.features || []).map(parseEnergienetze),
    ];
    const dataUpdated = parseDate(newest?.features?.[0]?.properties?.letzteaktualisierung);
    const warnings = [];
    if (dataUpdated && ctx.now - Date.parse(dataUpdated) > STALE_DAYS * 86400000) {
      warnings.push(`Neueste Änderung in der Hamburger Liste ist vom ${dataUpdated.slice(0, 10)} – Daten sind möglicherweise veraltet.`);
    }
    if (!dataUpdated) warnings.push('Stand der Hamburger Liste konnte nicht ermittelt werden.');
    return { incidents, dataUpdated, warnings, stale: warnings.length > 0 && Boolean(dataUpdated) };
  },
};
