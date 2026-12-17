// Karten: Kartenstile, Ebenen-Knopf, Live-Verkehr und Meldungen mit Symbolen.
/* global L */
import { icon } from './icons.js';

const OSM = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-Mitwirkende';
const TOMTOM = '&copy; <a href="https://www.tomtom.com">TomTom</a>';

// Vorschaubild je Stil: eine Kachel von Hamburg (Zoom 12)
const THUMB = { z: 12, x: 2161, y: 1323 };

// Woher die Kartenbilder kommen:
// - CARTO (Hell, Dunkel, Bunt): schönste Optik, braucht einen eigenen, kostenlosen CARTO-Schlüssel
// - TomTom (Hell, Dunkel, Satellit): läuft über den TomTom-Schlüssel
// - OpenStreetMap (Klassisch): ohne Schlüssel, Rückfallebene
const CARTO = `${OSM} &copy; <a href="https://carto.com/attributions">CARTO</a>`;
const TT_TILE = 'https://api.tomtom.com/map/1/tile';
const carto = (path) => `https://basemaps.cartocdn.com/${path}/{z}/{x}/{y}{r}.png?key={ckey}`;

const VARIANTS = {
  hell: [
    { need: 'carto', url: carto('light_all'), maxZoom: 20, attribution: CARTO, dark: false },
    { need: 'tomtom', url: `${TT_TILE}/basic/main/{z}/{x}/{y}.png?key={key}&language=de-DE`, maxZoom: 22, attribution: TOMTOM, dark: false },
  ],
  dunkel: [
    { need: 'carto', url: carto('dark_all'), maxZoom: 20, attribution: CARTO, dark: true },
    { need: 'tomtom', url: `${TT_TILE}/basic/night/{z}/{x}/{y}.png?key={key}&language=de-DE`, maxZoom: 22, attribution: TOMTOM, dark: true },
  ],
  bunt: [{ need: 'carto', url: carto('rastertiles/voyager'), maxZoom: 20, attribution: CARTO, dark: false }],
  standard: [{ need: null, url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', maxZoom: 19, attribution: OSM, dark: false }],
  satellit: [{ need: 'tomtom', url: `${TT_TILE}/sat/main/{z}/{x}/{y}.jpg?key={key}`, maxZoom: 19, attribution: TOMTOM, dark: true }],
};

export const MAP_STYLES = [
  { id: 'auto', label: 'Automatisch' },
  { id: 'hell', label: 'Hell' },
  { id: 'dunkel', label: 'Dunkel' },
  { id: 'bunt', label: 'Bunt' },
  { id: 'standard', label: 'Klassisch' },
  { id: 'satellit', label: 'Satellit' },
];

export const SEVERITY_COLOR = { rot: '#dc2626', gelb: '#f59e0b', info: '#64748b' };

const darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
const isDarkMode = () => Boolean(darkQuery?.matches);

const has = (need, p) => !need || (need === 'carto' ? Boolean(p.cartoKey) : Boolean(p.key));
const variantFor = (id, p) => (VARIANTS[id] || []).find((v) => has(v.need, p)) || null;

/** Welche Kartenbilder für einen Stil tatsächlich geladen werden. */
function resolveStyle(id, p) {
  let sid = VARIANTS[id] || id === 'auto' ? id : 'auto';
  if (sid === 'auto') sid = isDarkMode() ? 'dunkel' : 'hell';
  const v = variantFor(sid, p) || VARIANTS.standard[0];
  return { ...v, sig: `${sid}|${v.url}` };
}

const missingText = (id) => (id === 'bunt' ? 'braucht CARTO-Schlüssel' : 'braucht Schlüssel');

function fillUrl(url, p) {
  return url
    .replace('{z}', THUMB.z)
    .replace('{x}', THUMB.x)
    .replace('{y}', THUMB.y)
    .replace('{r}', '')
    .replace('{key}', encodeURIComponent(p.key || ''))
    .replace('{ckey}', encodeURIComponent(p.cartoKey || ''));
}

/**
 * Gemeinsamer Zustand aller Karten. `prefs` liefert { mapStyle, traffic, key, cartoKey },
 * `save` speichert eine Änderung dauerhaft.
 */
export function createMapKit({ prefs, save, esc }) {
  const maps = new Set();

  function styleOptionsHtml(current, p) {
    return MAP_STYLES.map((st) => {
      const disabled = st.id !== 'auto' && !variantFor(st.id, p);
      return `
        <button type="button" class="style-opt ${st.id === current ? 'is-on' : ''}" data-style="${st.id}" ${disabled ? 'disabled' : ''}
          aria-pressed="${st.id === current}">
          <span class="style-thumb ${st.id === 'auto' ? 'is-auto' : ''}">${
            disabled ? '' : `<img src="${esc(fillUrl(resolveStyle(st.id === 'auto' ? 'hell' : st.id, p).url, p))}" alt="" loading="lazy">`
          }</span>
          <span class="style-name">${esc(st.label)}</span>
          ${disabled ? `<span class="style-hint">${missingText(st.id)}</span>` : ''}
        </button>`;
    }).join('');
  }

  function trafficRowHtml(on, hasKey) {
    return `
      <label class="switch-row ${hasKey ? '' : 'is-disabled'}">
        <span>
          <b>Live-Verkehr</b>
          <span class="muted small">${hasKey ? 'Straßen grün bis rot nach Verkehrsfluss' : 'Braucht einen TomTom-Schlüssel'}</span>
        </span>
        <input type="checkbox" class="switch" data-traffic ${on && hasKey ? 'checked' : ''} ${hasKey ? '' : 'disabled'}>
      </label>`;
  }

  /** Auswahl-Bedienfeld (für die Karte und für die Einstellungen). */
  function pickerHtml() {
    const p = prefs();
    const hasKey = Boolean(p.key);
    return `
      <div class="style-grid">${styleOptionsHtml(p.mapStyle || 'auto', p)}</div>
      ${trafficRowHtml(p.traffic, hasKey)}
      <div class="legend">
        <span><i class="sw rot"></i>Behindert</span>
        <span><i class="sw gelb"></i>Achtung</span>
        <span><i class="sw info"></i>Hinweis</span>
        <span><i class="sw plan"></i>Geplant</span>
      </div>`;
  }

  function wirePicker(root, onChange) {
    root.querySelectorAll('[data-style]').forEach((b) =>
      b.addEventListener('click', () => {
        save({ mapStyle: b.dataset.style });
        root.querySelectorAll('[data-style]').forEach((x) => {
          x.classList.toggle('is-on', x === b);
          x.setAttribute('aria-pressed', String(x === b));
        });
        applyAll();
        onChange?.();
      })
    );
    root.querySelector('[data-traffic]')?.addEventListener('change', (e) => {
      save({ traffic: e.target.checked });
      applyAll();
      onChange?.();
    });
  }

  function applyStyle(entry) {
    const p = prefs();
    const style = resolveStyle(p.mapStyle, p);
    const sig = `${style.sig}|${p.key}|${p.cartoKey}`;
    if (entry.sig !== sig) {
      if (entry.base) entry.base.remove();
      entry.base = L.tileLayer(style.url, {
        maxZoom: style.maxZoom,
        attribution: style.attribution,
        key: encodeURIComponent(p.key || ''),
        ckey: encodeURIComponent(p.cartoKey || ''),
      }).addTo(entry.map);
      entry.base.bringToBack();
      entry.sig = sig;
    }
    entry.el.classList.toggle('is-dark', Boolean(style.dark));
    const wantTraffic = Boolean(p.traffic && p.key);
    const trafficStyle = style.dark ? 'relative0-dark' : 'relative0';
    if (entry.traffic && (!wantTraffic || entry.trafficStyle !== trafficStyle || entry.trafficKey !== p.key)) {
      entry.traffic.remove();
      entry.traffic = null;
    }
    if (wantTraffic && !entry.traffic) {
      entry.traffic = L.tileLayer(
        `https://api.tomtom.com/traffic/map/4/tile/flow/${trafficStyle}/{z}/{x}/{y}.png?key={key}&tileSize=256&thickness=6`,
        { maxZoom: 22, maxNativeZoom: 22, zIndex: 5, opacity: 0.9, attribution: `Verkehr ${TOMTOM}`, key: encodeURIComponent(p.key) }
      ).addTo(entry.map);
      entry.trafficStyle = trafficStyle;
      entry.trafficKey = p.key;
    }
  }

  function applyAll() {
    for (const e of maps) applyStyle(e);
  }
  darkQuery?.addEventListener?.('change', applyAll);

  function addLayerButton(entry) {
    const Ctrl = L.Control.extend({
      options: { position: 'topright' },
      onAdd() {
        const box = L.DomUtil.create('div', 'map-ctrl');
        box.innerHTML = `
          <button type="button" class="map-btn" aria-label="Kartenstil und Live-Verkehr ändern">${icon('layers')}<span>Kartenstil</span></button>
          <div class="map-panel" hidden>
            <div class="map-panel-head"><b>Karte</b><button type="button" class="icon-btn" data-close aria-label="Schließen">${icon('close')}</button></div>
            <div class="map-panel-body"></div>
          </div>`;
        L.DomEvent.disableClickPropagation(box);
        L.DomEvent.disableScrollPropagation(box);
        const panel = box.querySelector('.map-panel');
        const body = box.querySelector('.map-panel-body');
        const open = (yes) => {
          if (yes) {
            body.innerHTML = pickerHtml();
            wirePicker(body);
          }
          panel.hidden = !yes;
          box.classList.toggle('is-open', yes);
        };
        box.querySelector('.map-btn').addEventListener('click', () => open(panel.hidden));
        box.querySelector('[data-close]').addEventListener('click', () => open(false));
        entry.closePanel = () => open(false);
        return box;
      },
    });
    new Ctrl().addTo(entry.map);
  }

  /** Neue Karte in `el`. Gibt ein Objekt mit map und Hilfsfunktionen zurück. */
  function create(el) {
    const wide = window.matchMedia?.('(min-width: 900px)').matches;
    const map = L.map(el, {
      scrollWheelZoom: Boolean(wide),
      zoomAnimation: false,
      fadeAnimation: false,
      markerZoomAnimation: false,
      zoomControl: false,
    });
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    map.attributionControl.setPrefix(false);
    map.setView([53.55, 10.0], 10);
    const entry = { map, el, base: null, traffic: null, sig: null };
    maps.add(entry);
    applyStyle(entry);
    addLayerButton(entry);
    map.on('click', () => entry.closePanel?.());
    entry.destroy = () => {
      maps.delete(entry);
      try {
        map.stop();
        map.remove();
      } catch {
        /* Karte war schon entfernt */
      }
    };
    return entry;
  }

  return { create, pickerHtml, wirePicker, applyAll };
}

// ---------- Zeichnen ----------

export const latLngs = (coords) => coords.map((c) => [c[1], c[0]]);

/** Strecke mit weißem Rand, damit sie auf jeder Karte gut zu sehen ist. */
export function drawRoute(map, coords, { color = '#2563eb', endpoints = true } = {}) {
  const ll = latLngs(coords);
  const g = L.featureGroup([
    L.polyline(ll, { color: '#ffffff', weight: 10, opacity: 0.9, interactive: false }),
    L.polyline(ll, { color, weight: 6, opacity: 0.95, interactive: false }),
  ]).addTo(map);
  if (endpoints && ll.length) {
    endpoint(ll[0], 'start').addTo(g);
    endpoint(ll[ll.length - 1], 'ziel').addTo(g);
  }
  return g;
}

function endpoint(latlng, kind) {
  return L.marker(latlng, {
    icon: L.divIcon({ className: '', html: `<div class="endpoint ${kind}"></div>`, iconSize: [16, 16], iconAnchor: [8, 8] }),
    interactive: false,
    keyboard: false,
  });
}

/** Ein Punkt, an dem das Symbol einer Meldung sitzt. */
function anchorOf(geometry) {
  const t = geometry.type;
  const c = geometry.coordinates;
  if (t === 'Point') return [c[1], c[0]];
  if (t === 'MultiPoint') return [c[0][1], c[0][0]];
  if (t === 'LineString' || t === 'MultiLineString') {
    const line = t === 'LineString' ? c : c.reduce((a, b) => (b.length > a.length ? b : a), []);
    const mid = line[Math.floor(line.length / 2)];
    return mid ? [mid[1], mid[0]] : null;
  }
  const b = L.geoJSON(geometry).getBounds();
  return b.isValid() ? b.getCenter() : null;
}

export function pinHtml(category, severity, extra = '') {
  return `<div class="pin sev-${severity || 'info'} ${extra}">${icon(category)}</div>`;
}

/**
 * Meldungen zeichnen. Gibt eine Zuordnung key → { marker, shape, bounds } zurück,
 * damit man aus der Liste zu einer Meldung auf der Karte springen kann.
 */
export function drawGroups(map, groups, { popupHtml }) {
  const layer = L.featureGroup().addTo(map);
  const index = new Map();
  for (const g of groups) {
    if (!g.geometry) continue;
    const color = SEVERITY_COLOR[g.severity] || SEVERITY_COLOR.info;
    const isArea = /Polygon/.test(g.geometry.type);
    let shape = null;
    if (g.geometry.type !== 'Point' && g.geometry.type !== 'MultiPoint') {
      shape = L.geoJSON(g.geometry, {
        style: isArea
          ? { color, weight: 1.5, opacity: 0.7, fillColor: color, fillOpacity: 0.08 }
          : { color, weight: 6, opacity: 0.85, lineCap: 'round', dashArray: g.timing === 'geplant' ? '2 10' : null },
        interactive: false,
      }).addTo(layer);
    }
    const at = anchorOf(g.geometry);
    if (!at) continue;
    const planned = g.timing === 'geplant' ? 'is-planned' : '';
    const marker = L.marker(at, {
      icon: L.divIcon({ className: 'pin-wrap', html: pinHtml(g.category, g.severity, planned), iconSize: [34, 34], iconAnchor: [17, 17], popupAnchor: [0, -16] }),
      title: `${g.categoryLabel}: ${g.title}`,
      riseOnHover: true,
    })
      .bindPopup(popupHtml(g), { maxWidth: 280, autoPanPadding: [24, 24] })
      .addTo(layer);
    const bounds = shape && !isArea ? shape.getBounds() : null;
    index.set(g.key, { marker, shape: isArea ? null : shape, bounds, severity: g.severity });
  }
  return { layer, index };
}

/** Zur Meldung springen und sie hervorheben. */
export function focusOn(map, hit, active) {
  if (hit.bounds?.isValid() && hit.bounds.getNorthEast().distanceTo(hit.bounds.getSouthWest()) > 60) {
    map.fitBounds(hit.bounds, { padding: [48, 48], maxZoom: 17, animate: false });
  } else {
    map.setView(hit.marker.getLatLng(), Math.max(map.getZoom(), 16), { animate: false });
  }
  highlight(hit, active);
  hit.marker.openPopup();
}

/** Nur hervorheben (z. B. wenn jemand direkt auf das Symbol tippt). */
export function highlight(hit, active) {
  if (active.current && active.current !== hit) setActive(active.current, false);
  setActive(hit, true);
  active.current = hit;
}

function setActive(hit, on) {
  hit.marker.getElement()?.querySelector('.pin')?.classList.toggle('is-active', on);
  hit.marker.setZIndexOffset(on ? 1000 : 0);
  hit.shape?.setStyle({ weight: on ? 10 : 6 });
}
