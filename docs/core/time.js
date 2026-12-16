// Datumshilfen. Die Quellen liefern Zeiten in vielen Schreibweisen,
// teils in deutscher Ortszeit, teils in UTC.

const TZ = 'Europe/Berlin';

function tzOffsetMinutes(date, tz = TZ) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const m = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+m.year, +m.month - 1, +m.day, +m.hour, +m.minute, +m.second);
  return Math.round((asUtc - date.getTime()) / 60000);
}

/** Wandelt eine Uhrzeit in deutscher Ortszeit in ein Date um. */
export function berlinToDate(y, mo, d, h = 0, mi = 0, s = 0) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  const off1 = tzOffsetMinutes(new Date(guess));
  let ts = guess - off1 * 60000;
  const off2 = tzOffsetMinutes(new Date(ts));
  if (off2 !== off1) ts = guess - off2 * 60000;
  return new Date(ts);
}

/**
 * Liest ein Datum aus einem Text.
 * @param {string} str
 * @param {object} opts
 * @param {'berlin'|'utc'} opts.zone  Zeitzone, wenn der Text keine nennt
 * @param {boolean} opts.endOfDay  bei reinem Datum ohne Uhrzeit: Ende des Tages
 * @returns {string|null} ISO-Zeit in UTC
 */
export function parseDate(str, { zone = 'berlin', endOfDay = false } = {}) {
  if (str === null || str === undefined) return null;
  if (typeof str === 'number') return new Date(str).toISOString();
  const s = String(str).trim();
  if (!s) return null;

  // ISO mit Zeitzone (Z oder +01:00)
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    const d = new Date(s);
    return isNaN(d) ? null : d.toISOString();
  }

  let y, mo, d, h, mi, sec;
  let hasTime = false;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    [, y, mo, d, h, mi, sec] = m;
    hasTime = h !== undefined;
  } else {
    m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})(?:[ ,]*(?:um\s*)?(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (!m) return null;
    [, d, mo, y, h, mi, sec] = m;
    if (y.length === 2) y = `20${y}`;
    hasTime = h !== undefined;
  }
  y = +y;
  mo = +mo;
  d = +d;
  if (!hasTime) {
    if (endOfDay) {
      h = 23;
      mi = 59;
      sec = 59;
    } else {
      h = 0;
      mi = 0;
      sec = 0;
    }
  }
  h = +h;
  mi = +mi;
  sec = +(sec || 0);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const date = zone === 'utc' ? new Date(Date.UTC(y, mo - 1, d, h, mi, sec)) : berlinToDate(y, mo, d, h, mi, sec);
  return isNaN(date) ? null : date.toISOString();
}

/** "2026-06-22 23:00:00 bis 2026-12-31 22:59:00" -> [start, ende] */
export function parseRange(str, opts = {}) {
  if (!str) return [null, null];
  const parts = String(str).split(/\s+(?:bis|-)\s+/i);
  if (parts.length < 2) return [parseDate(parts[0], opts), null];
  return [parseDate(parts[0], opts), parseDate(parts[1], { ...opts, endOfDay: true })];
}

export function formatBerlin(iso, withTime = true) {
  if (!iso) return '';
  const opts = { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' };
  if (withTime) Object.assign(opts, { hour: '2-digit', minute: '2-digit' });
  return new Intl.DateTimeFormat('de-DE', opts).format(new Date(iso));
}
