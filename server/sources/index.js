// Liste aller Quellen. Eine neue Quelle braucht nur:
//   id, label, provider, license, infoUrl,
//   appliesTo(route) -> true oder ein Grund, warum sie übersprungen wird,
//   async fetch(route, ctx) -> { incidents, dataUpdated, warnings?, stale?, meta? }
import tomtom from './tomtom.js';
import hamburg from './hamburg.js';
import { vbiSources } from './vbi-nord.js';
import autobahn from './autobahn.js';
import dwd from './dwd.js';

export const sources = [tomtom, hamburg, ...vbiSources, autobahn, dwd];

export function sourceById(id) {
  return sources.find((s) => s.id === id);
}

export function sourceLabel(id) {
  return sourceById(id)?.label || id;
}
