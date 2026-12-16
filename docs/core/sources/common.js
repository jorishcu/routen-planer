// Hilfen, die mehrere Quellen brauchen.
import { bboxesIntersect } from '../geo.js';

/** Box [W,S,O,N] als WFS-BBOX-Parameter mit Achsenfolge Breite/Länge (EPSG:4326 als URN). */
export function wfsBbox4326(bbox) {
  const [w, s, e, n] = bbox.map((v) => v.toFixed(5));
  return `${s},${w},${n},${e},urn:ogc:def:crs:EPSG::4326`;
}

/**
 * Manche Dienste liefern [Breite, Länge] statt [Länge, Breite].
 * In Deutschland ist die Breite immer > 45 und die Länge < 16, daran erkennt man es.
 */
export function fixAxisGermany(geom) {
  if (!geom) return geom;
  const first = firstCoord(geom.coordinates);
  if (!first || first[0] < 30) return geom;
  return { ...geom, coordinates: swapDeep(geom.coordinates) };
}

function firstCoord(c) {
  if (!Array.isArray(c)) return null;
  if (typeof c[0] === 'number') return c;
  return firstCoord(c[0]);
}

function swapDeep(c) {
  if (typeof c[0] === 'number') return [c[1], c[0]];
  return c.map(swapDeep);
}

/** Eigenschaften mit kleingeschriebenen Schlüsseln (Dienste schreiben sie uneinheitlich). */
export function lowerKeys(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) out[k.toLowerCase()] = v;
  return out;
}

export function clean(s) {
  if (s === null || s === undefined) return '';
  return String(s).replace(/\s+/g, ' ').trim();
}

export function joinText(...parts) {
  return parts.map(clean).filter(Boolean).join(' · ');
}

export function routeTouches(route, regionBbox, padDeg = 0.05) {
  const b = route.bbox;
  return bboxesIntersect([b[0] - padDeg, b[1] - padDeg, b[2] + padDeg, b[3] + padDeg], regionBbox);
}

export function newestIso(list) {
  let best = null;
  for (const v of list) if (v && (!best || v > best)) best = v;
  return best;
}
