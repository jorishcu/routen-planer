// Gemeinsames Format für Meldungen aus allen Quellen.
//
// {
//   id, source, sourceLabel,
//   category: 'sperrung'|'ampel'|'spur'|'baustelle'|'stau'|'unfall'|'gefahr'|'wetter'|'umleitung'|'sonstiges',
//   title, description, street,
//   start, end, updated   (ISO-Zeiten oder null)
//   geometry              (GeoJSON, [Länge, Breite])
//   delaySeconds, link, details: { ... }
// }

export const CATEGORY_LABELS = {
  sperrung: 'Sperrung',
  ampel: 'Baustellenampel / einspurig',
  spur: 'Fahrstreifen eingeschränkt',
  baustelle: 'Baustelle',
  stau: 'Stau',
  unfall: 'Unfall',
  gefahr: 'Gefahr',
  wetter: 'Wetterwarnung',
  umleitung: 'Umleitung',
  sonstiges: 'Sonstiges',
};

// Je höher, desto wichtiger für die Fahrt.
export const CATEGORY_WEIGHT = {
  sperrung: 5,
  unfall: 4,
  stau: 4,
  ampel: 3,
  spur: 3,
  gefahr: 3,
  wetter: 2,
  baustelle: 2,
  umleitung: 1,
  sonstiges: 1,
};

const RE_TRAFFIC_LIGHT = /ampel|lichtsignal|\blsa\b|blockabfertigung|wechselseitig|einspurig|einstreifig|im wechsel/i;
const RE_LANE =
  /halbseitig|fahrstreifen|fahrspur|spur(en)?\s*(gesperrt|verengt|reduziert|eingeschränkt)|einengung|verengt|verschwenk|restbreite|teilsperrung|einseitig gesperrt/i;
const RE_CLOSURE = /vollsperrung|voll gesperrt|gesperrt|sperrung|straße zu|nicht befahrbar|durchfahrt verboten/i;
const RE_JAM = /\bstau\b|stockend|zähfließend|stop and go/i;
const RE_ACCIDENT = /unfall|verunglückt/i;

/**
 * Leitet die Kategorie aus freiem Text ab. Reihenfolge ist wichtig:
 * "halbseitig gesperrt" ist eine Einschränkung, keine Vollsperrung.
 */
export function classifyText(text, fallback = 'baustelle') {
  const t = String(text || '');
  if (RE_ACCIDENT.test(t)) return 'unfall';
  if (RE_TRAFFIC_LIGHT.test(t)) return 'ampel';
  if (RE_LANE.test(t)) return 'spur';
  if (RE_CLOSURE.test(t)) return 'sperrung';
  if (RE_JAM.test(t)) return 'stau';
  return fallback;
}

export function hasTrafficLight(text) {
  return RE_TRAFFIC_LIGHT.test(String(text || ''));
}

/** Kleinschreibung, ohne Sonderzeichen; "Str." -> "straße", für den Vergleich von Straßennamen. */
export function normalizeStreet(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/str\.(\s|$)/g, 'straße$1')
    .replace(/strasse/g, 'straße')
    .replace(/[^a-zäöüß0-9]+/g, ' ')
    .trim();
}

/** Findet heraus, ob der Text eine der Straßen der Strecke nennt. */
export function mentionedStreets(text, routeStreets) {
  const t = ` ${normalizeStreet(text)} `;
  const hits = [];
  for (const s of routeStreets || []) {
    const n = normalizeStreet(s);
    if (n.length < 4) continue;
    if (t.includes(` ${n} `)) hits.push(s);
  }
  return hits;
}

/** Ist eine Meldung im betrachteten Zeitraum aktiv? */
export function timing(inc, now = new Date(), lookaheadDays = 14) {
  const t = now.getTime();
  const start = inc.start ? Date.parse(inc.start) : null;
  const end = inc.end ? Date.parse(inc.end) : null;
  if (end !== null && end < t) return 'vorbei';
  if (start !== null && start > t + lookaheadDays * 86400000) return 'spaeter';
  if (start !== null && start > t) return 'geplant';
  return 'aktiv';
}
