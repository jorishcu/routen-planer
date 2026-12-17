// Geometrie-Hilfen. Alle Koordinaten im GeoJSON-Format: [Länge, Breite].
// Für die kurzen Abstände, um die es hier geht (Meter bis wenige Kilometer),
// reicht eine lokale ebene Näherung völlig aus.

const EARTH_RADIUS_M = 6371008.8;
const DEG = Math.PI / 180;

export function haversineM(a, b) {
  const dLat = (b[1] - a[1]) * DEG;
  const dLon = (b[0] - a[0]) * DEG;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a[1] * DEG) * Math.cos(b[1] * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function lineLengthM(coords) {
  let sum = 0;
  for (let i = 1; i < coords.length; i++) sum += haversineM(coords[i - 1], coords[i]);
  return sum;
}

// Projiziert in lokale Meter um eine Bezugsbreite.
function toXY(p, cosLat) {
  return [p[0] * DEG * EARTH_RADIUS_M * cosLat, p[1] * DEG * EARTH_RADIUS_M];
}

function pointSegmentDistM(p, a, b, cosLat) {
  const [px, py] = toXY(p, cosLat);
  const [ax, ay] = toXY(a, cosLat);
  const [bx, by] = toXY(b, cosLat);
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return { dist: Math.hypot(px - cx, py - cy), t };
}

export function bboxOf(coords, bbox = [Infinity, Infinity, -Infinity, -Infinity]) {
  for (const c of coords) {
    if (c[0] < bbox[0]) bbox[0] = c[0];
    if (c[1] < bbox[1]) bbox[1] = c[1];
    if (c[0] > bbox[2]) bbox[2] = c[0];
    if (c[1] > bbox[3]) bbox[3] = c[1];
  }
  return bbox;
}

// Vergrößert eine Box [W, S, O, N] um `meters` in jede Richtung.
export function padBbox(bbox, meters) {
  const midLat = (bbox[1] + bbox[3]) / 2;
  const dLat = meters / (EARTH_RADIUS_M * DEG);
  const dLon = meters / (EARTH_RADIUS_M * DEG * Math.cos(midLat * DEG));
  return [bbox[0] - dLon, bbox[1] - dLat, bbox[2] + dLon, bbox[3] + dLat];
}

export function bboxAreaKm2(bbox) {
  const w = haversineM([bbox[0], bbox[1]], [bbox[2], bbox[1]]);
  const h = haversineM([bbox[0], bbox[1]], [bbox[0], bbox[3]]);
  return (w * h) / 1e6;
}

export function bboxesIntersect(a, b) {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

// Alle Punkte einer GeoJSON-Geometrie als Liste von Linien (Punkte = Linie mit 1 Punkt).
export function geometryToLines(geom) {
  if (!geom) return [];
  switch (geom.type) {
    case 'Point':
      return [[geom.coordinates]];
    case 'MultiPoint':
      return geom.coordinates.map((c) => [c]);
    case 'LineString':
      return [geom.coordinates];
    case 'MultiLineString':
      return geom.coordinates;
    case 'Polygon':
      return geom.coordinates;
    case 'MultiPolygon':
      return geom.coordinates.flat();
    case 'GeometryCollection':
      return geom.geometries.flatMap(geometryToLines);
    default:
      return [];
  }
}

// Unterteilt eine Linie so, dass zwischen zwei Punkten höchstens `stepM` Meter liegen.
export function densify(coords, stepM = 25) {
  if (coords.length < 2) return coords.slice();
  const out = [coords[0]];
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1];
    const b = coords[i];
    const d = haversineM(a, b);
    const n = Math.ceil(d / stepM);
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

// Vereinfacht eine Linie (Douglas-Peucker) mit Toleranz in Metern.
export function simplify(coords, toleranceM = 20) {
  if (coords.length <= 2) return coords.slice();
  const cosLat = Math.cos(coords[0][1] * DEG);
  const keep = new Uint8Array(coords.length);
  keep[0] = 1;
  keep[coords.length - 1] = 1;
  const stack = [[0, coords.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    let maxD = -1;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const { dist } = pointSegmentDistM(coords[i], coords[s], coords[e], cosLat);
      if (dist > maxD) {
        maxD = dist;
        idx = i;
      }
    }
    if (maxD > toleranceM && idx > 0) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return coords.filter((_, i) => keep[i]);
}

/**
 * Index über die Strecke, um schnell Abstände zu berechnen.
 * Die Strecke wird in Abschnitte zerlegt, die in einem Raster abgelegt werden.
 */
export class RouteIndex {
  constructor(coords, cellDeg = 0.01) {
    if (!coords || coords.length < 2) throw new Error('Strecke braucht mindestens zwei Punkte');
    this.coords = coords;
    this.cellDeg = cellDeg;
    this.cosLat = Math.cos(coords[0][1] * DEG);
    this.grid = new Map();
    this.bbox = bboxOf(coords);
    // Kumulierte Länge, um "nach x km" angeben zu können.
    this.cum = [0];
    for (let i = 1; i < coords.length; i++) {
      this.cum.push(this.cum[i - 1] + haversineM(coords[i - 1], coords[i]));
      const a = coords[i - 1];
      const b = coords[i];
      const minX = Math.floor(Math.min(a[0], b[0]) / cellDeg);
      const maxX = Math.floor(Math.max(a[0], b[0]) / cellDeg);
      const minY = Math.floor(Math.min(a[1], b[1]) / cellDeg);
      const maxY = Math.floor(Math.max(a[1], b[1]) / cellDeg);
      for (let x = minX; x <= maxX; x++) {
        for (let y = minY; y <= maxY; y++) {
          const key = `${x}:${y}`;
          let list = this.grid.get(key);
          if (!list) this.grid.set(key, (list = []));
          list.push(i - 1);
        }
      }
    }
    this.lengthM = this.cum[this.cum.length - 1];
  }

  /**
   * Kürzester Abstand eines Punktes zur Strecke (in Metern), gesucht bis maxM.
   * Gibt { dist, alongM } zurück; dist = Infinity, wenn weiter weg als maxM.
   */
  nearest(p, maxM = 5000) {
    const cellsLat = maxM / (EARTH_RADIUS_M * DEG) / this.cellDeg;
    const cellsLon = cellsLat / Math.max(0.1, this.cosLat);
    const cx = Math.floor(p[0] / this.cellDeg);
    const cy = Math.floor(p[1] / this.cellDeg);
    const rx = Math.ceil(cellsLon);
    const ry = Math.ceil(cellsLat);
    let best = { dist: Infinity, alongM: null };
    const seen = new Set();
    for (let x = cx - rx; x <= cx + rx; x++) {
      for (let y = cy - ry; y <= cy + ry; y++) {
        const list = this.grid.get(`${x}:${y}`);
        if (!list) continue;
        for (const i of list) {
          if (seen.has(i)) continue;
          seen.add(i);
          const { dist, t } = pointSegmentDistM(p, this.coords[i], this.coords[i + 1], this.cosLat);
          if (dist < best.dist) {
            best = { dist, alongM: this.cum[i] + t * (this.cum[i + 1] - this.cum[i]), seg: i };
          }
        }
      }
    }
    if (best.dist > maxM) return { dist: Infinity, alongM: null };
    return best;
  }

  /**
   * Beschreibt, wie eine Geometrie (Meldung) zur Strecke liegt.
   * - distanceM: kürzester Abstand
   * - overlapM: wie viele Meter der Meldung näher als onRouteM an der Strecke liegen
   * - alongM: an welcher Stelle der Strecke (Meter ab Start) die Meldung beginnt
   */
  relate(geom, { onRouteM = 30, maxM = 5000 } = {}) {
    const lines = geometryToLines(geom);
    let distanceM = Infinity;
    let alongM = null;
    let overlapM = 0;
    let lengthM = 0;
    for (const line of lines) {
      const pts = line.length > 1 ? densify(line, 15) : line;
      let prevInside = false;
      let prevPt = null;
      for (const pt of pts) {
        const r = this.nearest(pt, maxM);
        if (r.dist < distanceM) distanceM = r.dist;
        const inside = r.dist <= onRouteM;
        if (inside && (alongM === null || r.alongM < alongM)) alongM = r.alongM;
        if (prevPt) {
          const seg = haversineM(prevPt, pt);
          lengthM += seg;
          // Nur Stücke zählen, die in Fahrtrichtung der Strecke verlaufen. Eine Straße, die die
          // Strecke quert (z. B. eine Brücke über die Autobahn), liegt nur kurz „auf“ ihr.
          if (inside && prevInside && this.isParallel(prevPt, pt, r.seg)) overlapM += seg;
        }
        prevInside = inside;
        prevPt = pt;
      }
    }
    if (alongM === null && distanceM !== Infinity) {
      // nicht auf der Strecke: Stelle des nächstgelegenen Punktes merken
      for (const line of lines) {
        for (const pt of line) {
          const r = this.nearest(pt, maxM);
          if (Math.abs(r.dist - distanceM) < 1) {
            alongM = r.alongM;
            break;
          }
        }
        if (alongM !== null) break;
      }
    }
    return { distanceM, overlapM, lengthM, alongM };
  }

  /** Verläuft das Stück a→b ungefähr parallel zum Streckenabschnitt seg (höchstens maxDeg Abweichung)? */
  isParallel(a, b, seg, maxDeg = 35) {
    if (seg === undefined || seg === null || !this.coords[seg + 1]) return true;
    const angle = (p, q) => Math.atan2(q[1] - p[1], (q[0] - p[0]) * this.cosLat);
    let d = Math.abs(angle(a, b) - angle(this.coords[seg], this.coords[seg + 1])) * (180 / Math.PI);
    d %= 180;
    return Math.min(d, 180 - d) <= maxDeg;
  }

  /** Anteil der Strecke (0..1), der weiter als toleranceM von einer anderen Linie entfernt ist. */
  deviationFrom(otherCoords, toleranceM = 60) {
    const other = new RouteIndex(otherCoords);
    const pts = densify(this.coords, 30);
    let off = 0;
    for (const p of pts) if (other.nearest(p, toleranceM * 2).dist > toleranceM) off++;
    return off / pts.length;
  }
}

/** Ist der Punkt im Polygon (GeoJSON Polygon-Koordinaten, erste Linie = Außenring)? */
export function pointInPolygon(p, rings) {
  let inside = false;
  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    let inRing = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0];
      const yi = ring[i][1];
      const xj = ring[j][0];
      const yj = ring[j][1];
      if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inRing = !inRing;
    }
    if (r === 0) inside = inRing;
    else if (inRing) inside = false; // Loch
  }
  return inside;
}

export function geometryContainsPoint(geom, p) {
  if (!geom) return false;
  if (geom.type === 'Polygon') return pointInPolygon(p, geom.coordinates);
  if (geom.type === 'MultiPolygon') return geom.coordinates.some((poly) => pointInPolygon(p, poly));
  return false;
}

/** Zerlegt eine lange Strecke in Teilstücke, deren Box höchstens maxKm2 groß ist. */
export function chunkBboxes(coords, { maxKm2 = 2000, padM = 500 } = {}) {
  const boxes = [];
  let start = 0;
  while (start < coords.length - 1) {
    let end = start + 1;
    let box = padBbox(bboxOf(coords.slice(start, end + 1)), padM);
    while (end < coords.length - 1) {
      const next = padBbox(bboxOf(coords.slice(start, end + 2)), padM);
      if (bboxAreaKm2(next) > maxKm2) break;
      box = next;
      end++;
    }
    boxes.push(box);
    start = end;
  }
  return boxes;
}
