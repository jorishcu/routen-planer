// Erklärt Meldungen und Widersprüche in einfacher Sprache – für Menschen, nicht für Entwickler.
import { CATEGORY_LABELS, CATEGORY_WEIGHT } from '../core/incident.js';

const LABEL_TO_CAT = Object.fromEntries(Object.entries(CATEGORY_LABELS).map(([k, v]) => [v, k]));

// „… meldet hier eine Sperrung“
const PHRASE = {
  sperrung: 'eine Sperrung',
  ampel: 'eine Baustellenampel',
  spur: 'eine gesperrte Fahrspur',
  baustelle: 'eine Baustelle',
  stau: 'Stau',
  unfall: 'einen Unfall',
  gefahr: 'eine Gefahrenstelle',
  wetter: 'eine Wetterwarnung',
  umleitung: 'eine Umleitung',
  sonstiges: 'eine sonstige Meldung',
};
const phrase = (label) => PHRASE[LABEL_TO_CAT[label]] || label;

const WHAT = {
  sperrung: ['Die Straße ist hier gesperrt.', 'Hier soll die Straße gesperrt werden.'],
  ampel: [
    'Hier regelt eine Baustellenampel den Verkehr – meist ist nur eine Spur frei. Rechne mit Wartezeit.',
    'Hier ist eine Baustellenampel geplant – meist ist dann nur eine Spur frei.',
  ],
  spur: ['Hier ist mindestens eine Fahrspur gesperrt. Es kann eng werden und sich stauen.', 'Hier soll mindestens eine Fahrspur gesperrt werden.'],
  baustelle: ['Hier ist eine Baustelle.', 'Hier ist eine Baustelle geplant.'],
  stau: ['Hier staut sich gerade der Verkehr.', 'Hier wird Stau erwartet.'],
  unfall: ['Hier gab es einen Unfall.', 'Hier gab es einen Unfall.'],
  gefahr: ['Hier wird vor einer Gefahr auf der Straße gewarnt.', 'Hier wird vor einer Gefahr auf der Straße gewarnt.'],
  wetter: [
    'Der Deutsche Wetterdienst warnt in diesem Gebiet vor dem Wetter. Fahr vorsichtig.',
    'Der Deutsche Wetterdienst kündigt für dieses Gebiet Wetter an, das die Fahrt erschweren kann.',
  ],
  umleitung: ['Hier ist eine Umleitung ausgeschildert.', 'Hier ist eine Umleitung geplant.'],
  sonstiges: ['Hier gibt es eine Verkehrsmeldung.', 'Hier ist etwas geplant.'],
};

/** Kurze Stichworte für die Liste (mit Warnschild). */
export function flagsOf(g) {
  const flags = [];
  const info = conflictList(g);
  if (info.some((c) => c.kind === 'tomtom-frei')) flags.push('Nicht bestätigt');
  if (info.some((c) => c.kind === 'art' || c.kind === 'text')) flags.push('Quellen uneinig');
  if (info.some((c) => c.kind === 'ende')) flags.push('Ende unklar');
  if (g.relation === 'strasse') flags.push('Lage ungenau');
  return flags;
}

function conflictList(g) {
  if (Array.isArray(g.conflictInfo)) return g.conflictInfo;
  // ältere gespeicherte Checks kennen nur Text
  return (g.conflicts || []).map((text) => ({ kind: 'text', text }));
}

// „TomTom (Live-Verkehr und Meldungen)“ → „TomTom“ – im Satz reicht der kurze Name
const shortName = (label) => String(label || '').replace(/\s*\(.*\)\s*$/, '') || label;

function uniqueParts(parts) {
  const seen = new Set();
  return parts.map((p) => ({ ...p, source: shortName(p.source) })).filter((p) => {
    const k = `${p.source}|${p.value}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * Alles, was das Erklär-Fenster braucht. `f` enthält Formatierer:
 * f.km(m), f.min(s), f.day(iso) → „Do., 18.12.“, f.when(iso) → „Do., 18.12., 18:00 Uhr“
 */
export function explainGroup(g, f) {
  const planned = g.timing === 'geplant';
  const what = (WHAT[g.category] || WHAT.sonstiges)[planned ? 1 : 0];

  const routeNote = (g.notes || []).find((n) => /^Betrifft |^Die Umleitung führt über /.test(n));
  const otherNotes = (g.notes || []).filter((n) => n !== routeNote);
  const along = g.alongM !== null && g.alongM !== undefined ? `, etwa ${f.km(g.alongM)} nach dem Start` : '';
  let where;
  switch (g.relation) {
    case 'strecke':
      where = `Das liegt direkt auf deiner Strecke${along}.`;
      break;
    case 'strasse':
      where = `Die Quelle nennt nur einen ungefähren Punkt an einer Straße, über die du fährst${along}. Ob genau dein Abschnitt betroffen ist, lässt sich nicht sicher sagen.`;
      break;
    case 'umleitung':
      where = `Die Stelle selbst liegt nicht auf deiner Strecke. ${routeNote || 'Aber die Umleitung führt über deine Strecke – dort kann mehr Verkehr sein.'}`;
      break;
    case 'kreuzt':
      where = `Die Stelle kreuzt deine Strecke${along}. Dort kann es beim Queren oder Abbiegen hängen.`;
      break;
    case 'andere': {
      const road = g.otherRoad === 'G' ? 'einer Gemeindestraße' : `der ${g.otherRoad}`;
      where = `Das betrifft ${road} – eine andere Straße, die deine Strecke nur kreuzt${along}, zum Beispiel über eine Brücke. Auf deiner Strecke selbst ist dadurch nichts gesperrt. Wichtig nur, wenn du dort abbiegen willst.`;
      break;
    }
    default:
      where = `Die Stelle liegt etwa ${f.km(g.distanceM)} neben deiner Strecke. Direkt betroffen bist du wahrscheinlich nicht.`;
  }

  let when;
  if (planned) when = `Geplant ab ${f.when(g.start)}${g.end ? ` bis ${f.when(g.end)}` : ''}.`;
  else if (g.end) when = `Voraussichtlich bis ${f.when(g.end)}.`;
  else if (g.start) when = `Besteht seit ${f.day(g.start)}. Ein Ende ist nicht bekannt.`;
  else when = 'Ein Ende ist nicht bekannt.';

  const names = [...new Set((g.items || []).map((i) => i.sourceLabel))];
  const trust =
    names.length > 1
      ? `${names.length} Quellen melden das unabhängig voneinander – das spricht dafür, dass es stimmt.`
      : `Gemeldet von ${shortName(names[0]) || 'einer Quelle'}.`;

  const conflicts = conflictList(g).map((c) => explainConflict(c, f));

  return {
    what,
    where,
    when,
    delay: g.delaySeconds ? `TomTom misst dort gerade etwa ${f.min(g.delaySeconds)} Verzögerung.` : '',
    trust,
    notes: otherNotes,
    conflicts,
  };
}

function explainConflict(c, f) {
  const parts = uniqueParts(c.parts || []);
  if (c.kind === 'art') {
    const said = parts.map((p, i) => (i === 0 ? `${p.source} meldet hier ${phrase(p.value)}` : `${p.source} ${phrase(p.value)}`)).join(', ');
    const worst = parts
      .map((p) => LABEL_TO_CAT[p.value])
      .filter(Boolean)
      .sort((a, b) => (CATEGORY_WEIGHT[b] || 0) - (CATEGORY_WEIGHT[a] || 0))[0];
    return {
      title: 'Die Quellen beschreiben es unterschiedlich',
      text: `${said}. Wahrscheinlich ist es dasselbe – nur unterschiedlich eingeordnet.`,
      advice: worst ? `Rechne sicherheitshalber mit dem Ungünstigeren: ${PHRASE[worst]}.` : '',
    };
  }
  if (c.kind === 'ende') {
    const sorted = parts.slice().sort((a, b) => Date.parse(a.value) - Date.parse(b.value));
    const said = sorted.map((p, i) => (i === 0 ? `${p.source} nennt als Ende ${f.day(p.value)}` : `${p.source} ${f.day(p.value)}`)).join(', ');
    const latest = sorted[sorted.length - 1];
    return {
      title: 'Unterschiedliche Angaben zum Ende',
      text: `${said}.`,
      advice: latest ? `Plane sicherheitshalber mit dem späteren Datum (${f.day(latest.value)}).` : '',
    };
  }
  if (c.kind === 'tomtom-frei') {
    const p = parts[0] || {};
    return {
      title: 'TomTom sieht hier gerade freie Fahrt',
      text: `${p.source || 'Eine Quelle'} meldet hier ${phrase(p.value)}, aber TomTom misst im Moment weder Stau noch Verzögerung.`,
      advice: 'Vielleicht ist die Stelle schon aufgehoben oder behindert gerade kaum. Sicher ist das nicht – prüf im Zweifel kurz vor der Abfahrt noch einmal.',
    };
  }
  return { title: 'Die Quellen sind sich nicht einig', text: c.text || '', advice: '' };
}

/** Status einer Quelle in einfachen Worten. */
export function explainSource(s) {
  switch (s.status) {
    case 'ok':
      return 'Hat geantwortet.';
    case 'fehler':
      return 'War nicht erreichbar. Meldungen von dieser Quelle fehlen in diesem Check.';
    case 'veraltet':
      return 'Die Daten sind älter als üblich. Neue Baustellen könnten fehlen.';
    case 'uebersprungen':
      return 'Für deine Strecke nicht zuständig (andere Region oder keine Autobahn).';
    default:
      return '';
  }
}
