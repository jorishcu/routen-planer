// Oberfläche des Pendel-Checks (ohne Framework, damit sie leicht zu verstehen bleibt).
// Alles läuft im Browser: Strecken und Checks werden auf diesem Gerät gespeichert.
/* global L */
import { createService } from './core/service.js';
import { icon, VERDICT_ICON } from './ui/icons.js';
import { createMapKit, drawRoute, drawGroups, focusOn, highlight, latLngs, pinHtml } from './ui/map.js';
import { explainGroup, explainSource, flagsOf } from './ui/explain.js';

const svc = createService();

const app = document.getElementById('app');
const notice = document.getElementById('notice');
let config = { tomtom: true, sources: [] };
let currentMaps = [];

// ---------- Hilfen ----------

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function fmtDate(iso, withTime = true) {
  if (!iso) return '';
  const opts = { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' };
  if (withTime) Object.assign(opts, { hour: '2-digit', minute: '2-digit' });
  return new Intl.DateTimeFormat('de-DE', opts).format(new Date(iso));
}

// Kurz: „18.12., 18:00“ – mit Jahr nur, wenn es nicht dieses Jahr ist
function fmtShort(iso, withTime = true) {
  if (!iso) return '';
  const d = new Date(iso);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  const opts = { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit' };
  if (!sameYear) opts.year = 'numeric';
  if (withTime) Object.assign(opts, { hour: '2-digit', minute: '2-digit' });
  return new Intl.DateTimeFormat('de-DE', opts).format(d).replace(/(\d\d\.\d\d)(,|$)/, '$1.$2');
}

function fmtRelative(iso) {
  if (!iso) return '';
  const diff = (Date.now() - Date.parse(iso)) / 60000;
  if (diff < 1) return 'gerade eben';
  if (diff < 60) return `vor ${Math.round(diff)} min`;
  if (diff < 24 * 60) return `vor ${Math.round(diff / 60)} h`;
  return `am ${fmtShort(iso)}`;
}

const fmtMin = (s) => (s === null || s === undefined ? '–' : `${Math.round(s / 60)} min`);
const fmtKm = (m) => (m === null || m === undefined ? '–' : m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);
const shortLabel = (s) => String(s || '').split(',')[0].trim();
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const mapKit = createMapKit({
  prefs: () => {
    const s = svc.getSettings();
    return { mapStyle: s.mapStyle || 'auto', traffic: Boolean(s.traffic), key: s.tomtomKey || '', cartoKey: s.cartoKey || '' };
  },
  save: (patch) => svc.saveMapSettings(patch),
  esc,
});

// Ereignisse, die nur für die aktuelle Seite gelten (werden beim Seitenwechsel entfernt)
const pageCleanup = [];
function onPage(el, type, fn) {
  el.addEventListener(type, fn);
  pageCleanup.push(() => el.removeEventListener(type, fn));
}

function makeMap(el) {
  const entry = mapKit.create(el);
  currentMaps.push(entry);
  return entry.map;
}

function clearMaps() {
  for (const m of currentMaps) m.destroy();
  currentMaps = [];
}

function setLoading(btn, loading, text) {
  if (loading) {
    btn.dataset.text = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner"></span> ${esc(text || 'Bitte warten …')}`;
  } else {
    btn.disabled = false;
    if (btn.dataset.text) btn.innerHTML = btn.dataset.text;
  }
}

function showError(where, err) {
  if (!where || !where.isConnected) return; // Seite wurde inzwischen gewechselt
  const div = document.createElement('div');
  div.className = 'alert alert-error';
  div.setAttribute('role', 'alert');
  div.textContent = err.message || String(err);
  where.prepend(div);
  div.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
  setTimeout(() => div.remove(), 15000);
}

const keyMissingHtml = () =>
  config.tomtom
    ? ''
    : `<div class="alert">${icon('key')}<span>Ohne TomTom-Schlüssel kann die App keine Adressen suchen und keine Routen berechnen.
       <a href="#/einstellungen">Schlüssel eintragen</a></span></div>`;

// ---------- Seite: Meine Strecken ----------

function pageList() {
  const routes = svc.listRoutes();
  if (!routes.length) {
    app.innerHTML = `
      <div class="empty">
        ${icon('route', 'empty-icon')}
        <h1>Noch keine Strecke</h1>
        <p class="muted">Lege deinen Arbeitsweg an. Danach prüfst du ihn mit einem Tipp vor jeder Fahrt.</p>
        <a class="btn btn-primary" href="#/neu">${icon('plus')} Strecke anlegen</a>
      </div>`;
    return;
  }
  app.innerHTML = `
    <h1 class="page-title">Meine Strecken</h1>
    <div class="route-list">
      ${routes
        .map((r) => {
          const lc = r.lastCheck;
          const from = shortLabel(r.waypoints[0]?.label);
          const to = shortLabel(r.waypoints[r.waypoints.length - 1]?.label);
          return `
          <a class="route-card" href="#/strecke/${encodeURIComponent(r.id)}">
            <span class="lvl-badge lvl-${lc ? esc(lc.level) : 'none'}">${icon(lc ? VERDICT_ICON[lc.level] || 'unknown' : 'route')}</span>
            <span class="rc-body">
              <span class="rc-name">${esc(r.name)}</span>
              <span class="rc-sub">${esc(from)} → ${esc(to)} · ${fmtKm(r.lengthM)}</span>
              <span class="rc-status">${lc ? `${esc(lc.headline)} · <span class="muted">${fmtRelative(lc.checkedAt)}</span>` : '<span class="muted">Noch nicht geprüft</span>'}</span>
            </span>
            ${icon('chevron', 'rc-chevron')}
          </a>`;
        })
        .join('')}
    </div>
    <a class="btn btn-ghost btn-block" href="#/neu">${icon('plus')} Neue Strecke</a>`;
}

// ---------- Seite: Strecke anlegen / bearbeiten ----------

const CORRIDORS = [100, 200, 300, 500, 1000];

function pageEditor(id) {
  const route = id ? svc.getRoute(id) : null;
  const state = {
    corridorM: route?.corridorM || 300,
    waypoints: route
      ? route.waypoints.map((w) => ({ ...w, query: w.label }))
      : [
          { label: '', position: null, query: '' },
          { label: '', position: null, query: '' },
        ],
    active: 0,
    preview: route ? { coords: route.coords, lengthM: route.lengthM, travelTimeS: route.travelTimeS, streets: route.streets } : null,
  };
  const backHref = route ? `#/strecke/${encodeURIComponent(route.id)}` : '#/';

  app.innerHTML = `
    <a class="back" href="${backHref}">${icon('back')} Zurück</a>
    <h1 class="page-title">${route ? 'Strecke bearbeiten' : 'Neue Strecke'}</h1>
    ${keyMissingHtml()}
    <section class="card">
      <label class="field-label" for="name">Name</label>
      <input id="name" type="text" maxlength="80" placeholder="z. B. Arbeitsweg morgens" value="${esc(route?.name || '')}">

      <div class="field-label">Strecke</div>
      <div id="wps" class="wps"></div>
      <div class="text-actions">
        <button class="btn-text" id="add-via" type="button">${icon('plus')} Zwischenziel</button>
        <button class="btn-text" id="reverse" type="button">${icon('swap')} Rückweg</button>
      </div>
      <p class="hint">Adresse eintippen oder ein Feld antippen und dann auf die Karte tippen. Zwischenziele legen fest, über welche Straßen du fährst.</p>
    </section>

    <div id="map" class="map map-editor"></div>
    <div id="preview-info" class="preview-info" aria-live="polite"></div>

    <section class="card">
      <div class="field-label">Meldungen neben der Strecke zeigen bis</div>
      <div class="segmented" role="radiogroup" aria-label="Abstand zur Strecke">
        ${CORRIDORS.map(
          (v) => `<label><input type="radio" name="corridor" value="${v}" ${v === state.corridorM ? 'checked' : ''}><span>${v < 1000 ? `${v} m` : '1 km'}</span></label>`
        ).join('')}
      </div>
    </section>

    <div class="form-actions">
      <button class="btn btn-primary" id="save" type="button">${route ? 'Speichern' : 'Strecke speichern'}</button>
      <a class="btn btn-ghost" href="${backHref}">Abbrechen</a>
    </div>
    ${route ? `<button class="btn-text danger delete-route" id="del" type="button">${icon('trash')} Strecke löschen</button>` : ''}`;

  const map = makeMap(document.getElementById('map'));
  let routeLayer = null;
  let markers = [];
  let previewSeq = 0;
  let previewTimer;

  function drawState(fit = true) {
    for (const m of markers) m.remove();
    markers = state.waypoints
      .map((w, i) => {
        if (!w.position) return null;
        const last = i === state.waypoints.length - 1;
        const tag = i === 0 ? 'A' : last ? 'B' : String(i);
        return L.marker([w.position[1], w.position[0]], {
          icon: L.divIcon({ className: '', html: `<div class="wp-marker ${i === 0 ? 'start' : last ? 'ziel' : ''}">${tag}</div>`, iconSize: [28, 28], iconAnchor: [14, 14] }),
          keyboard: false,
        }).addTo(map);
      })
      .filter(Boolean);
    if (routeLayer) routeLayer.remove();
    routeLayer = null;
    if (state.preview?.coords?.length) {
      routeLayer = drawRoute(map, state.preview.coords, { endpoints: false });
      if (fit) map.fitBounds(routeLayer.getBounds(), { padding: [28, 28], animate: false });
    } else if (markers.length && fit) {
      map.fitBounds(L.featureGroup(markers).getBounds(), { padding: [48, 48], maxZoom: 15, animate: false });
    }
    const info = document.getElementById('preview-info');
    info.innerHTML = state.preview
      ? `<div class="preview">
           <span><b>${fmtKm(state.preview.lengthM)}</b> · ca. <b>${fmtMin(state.preview.travelTimeS)}</b> ohne Verkehr</span>
           ${state.preview.streets?.length ? `<span class="muted small">über ${esc(state.preview.streets.join(' → '))}</span>` : ''}
         </div>`
      : '';
  }

  // Sobald alle Punkte feststehen, wird die Route automatisch berechnet.
  function schedulePreview() {
    clearTimeout(previewTimer);
    const info = document.getElementById('preview-info');
    if (state.waypoints.some((w) => !w.position)) return;
    if (!config.tomtom) return;
    info.innerHTML = '<div class="preview muted"><span class="spinner dark"></span> Route wird berechnet …</div>';
    previewTimer = setTimeout(async () => {
      const my = ++previewSeq;
      try {
        const p = await svc.previewRoute(state.waypoints.map((w) => ({ label: w.label, position: w.position })));
        if (my !== previewSeq || !info.isConnected) return;
        state.preview = p;
        drawState();
      } catch (err) {
        if (my !== previewSeq || !info.isConnected) return;
        info.innerHTML = '';
        showError(info, err);
      }
    }, 250);
  }

  function changed() {
    state.preview = null;
    renderWaypoints();
    drawState();
    schedulePreview();
  }

  function renderWaypoints() {
    const box = document.getElementById('wps');
    box.innerHTML = state.waypoints
      .map((w, i) => {
        const last = i === state.waypoints.length - 1;
        const tag = i === 0 ? 'A' : last ? 'B' : String(i);
        const ph = i === 0 ? 'Start' : last ? 'Ziel' : `Zwischenziel ${i}`;
        const removable = i > 0 && !last;
        return `
        <div class="wp-row ${state.active === i ? 'active' : ''}" data-i="${i}">
          <span class="wp-tag ${i === 0 ? 'start' : last ? 'ziel' : ''}">${tag}</span>
          <input type="search" autocomplete="off" enterkeyhint="search" placeholder="${ph}" value="${esc(w.query)}" aria-label="${ph}">
          ${removable ? `<button class="icon-btn" type="button" data-remove="${i}" aria-label="Zwischenziel entfernen">${icon('close')}</button>` : ''}
          <ul class="suggestions" hidden></ul>
        </div>`;
      })
      .join('');
    box.querySelectorAll('.wp-row').forEach((row) => wireRow(row, Number(row.dataset.i)));
  }

  function wireRow(row, i) {
    const input = row.querySelector('input');
    const list = row.querySelector('.suggestions');
    let timer;
    let seq = 0;
    input.addEventListener('focus', () => {
      state.active = i;
      document.querySelectorAll('.wp-row').forEach((r) => r.classList.toggle('active', Number(r.dataset.i) === i));
    });
    input.addEventListener('input', () => {
      state.waypoints[i].query = input.value;
      clearTimeout(timer);
      const q = input.value.trim();
      if (q.length < 3) {
        list.hidden = true;
        return;
      }
      timer = setTimeout(async () => {
        const my = ++seq;
        try {
          const results = await svc.geocode(q);
          if (my !== seq) return;
          list.innerHTML = results.length
            ? results.map((r, k) => `<li tabindex="0" data-k="${k}">${icon('pin')}<span>${esc(r.label)}</span></li>`).join('')
            : '<li class="muted">Nichts gefunden</li>';
          list.hidden = false;
          list.querySelectorAll('li[data-k]').forEach((li) => {
            const pick = () => {
              const r = results[Number(li.dataset.k)];
              state.waypoints[i] = { label: r.label, position: r.position, query: r.label };
              list.hidden = true;
              const nextEmpty = state.waypoints.findIndex((w) => !w.position);
              if (nextEmpty >= 0) state.active = nextEmpty;
              changed();
            };
            li.addEventListener('click', pick);
            li.addEventListener('keydown', (e) => e.key === 'Enter' && pick());
          });
        } catch (err) {
          list.innerHTML = `<li class="muted">${esc(err.message)}</li>`;
          list.hidden = false;
        }
      }, 350);
    });
    input.addEventListener('blur', () => setTimeout(() => (list.hidden = true), 250));
    row.querySelector('[data-remove]')?.addEventListener('click', () => {
      state.waypoints.splice(i, 1);
      state.active = Math.min(state.active, state.waypoints.length - 1);
      changed();
    });
  }

  map.on('click', (e) => {
    const i = state.active;
    const pos = [Number(e.latlng.lng.toFixed(6)), Number(e.latlng.lat.toFixed(6))];
    const label = `Punkt auf der Karte (${pos[1].toFixed(5)}, ${pos[0].toFixed(5)})`;
    state.waypoints[i] = { label, position: pos, query: label };
    const nextEmpty = state.waypoints.findIndex((w) => !w.position);
    if (nextEmpty >= 0) state.active = nextEmpty;
    state.preview = null;
    renderWaypoints();
    drawState(false);
    schedulePreview();
  });

  document.getElementById('add-via').addEventListener('click', () => {
    if (state.waypoints.length >= 10) return;
    state.waypoints.splice(state.waypoints.length - 1, 0, { label: '', position: null, query: '' });
    state.active = state.waypoints.length - 2;
    state.preview = null;
    renderWaypoints();
    drawState();
    document.querySelector(`.wp-row[data-i="${state.active}"] input`)?.focus();
  });
  document.getElementById('reverse').addEventListener('click', () => {
    state.waypoints.reverse();
    const nameInput = document.getElementById('name');
    if (nameInput.value && !/rückweg/i.test(nameInput.value)) nameInput.value = `${nameInput.value} (Rückweg)`;
    changed();
  });

  function collect() {
    const missing = state.waypoints.findIndex((w) => !w.position);
    if (missing >= 0)
      throw new Error(
        missing === 0 ? 'Bitte einen Start wählen.' : missing === state.waypoints.length - 1 ? 'Bitte ein Ziel wählen.' : `Bitte Zwischenziel ${missing} wählen oder entfernen.`
      );
    return state.waypoints.map((w) => ({ label: w.label, position: w.position }));
  }

  document.getElementById('save').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    try {
      const waypoints = collect();
      const name = document.getElementById('name').value.trim();
      if (!name) throw new Error('Bitte einen Namen für die Strecke eingeben.');
      const corridorM = Number(document.querySelector('input[name="corridor"]:checked')?.value || 300);
      setLoading(btn, true, 'Speichere …');
      const body = { name, corridorM, waypoints };
      const saved = route ? await svc.updateRoute(route.id, body) : await svc.createRoute(body);
      location.hash = `#/strecke/${encodeURIComponent(saved.id)}`;
    } catch (err) {
      showError(btn.closest('.form-actions'), err);
      setLoading(btn, false);
    }
  });

  document.getElementById('del')?.addEventListener('click', () => {
    if (!confirm(`Strecke „${route.name}“ wirklich löschen?`)) return;
    svc.deleteRoute(route.id);
    location.hash = '#/';
  });

  renderWaypoints();
  drawState();
}

// ---------- Fenster (Erklärungen, Quellen, Verlauf) ----------

const sheet = document.getElementById('sheet');

function openSheet(html, wire) {
  sheet.innerHTML = `
    <div class="sheet-grip" aria-hidden="true"></div>
    <button type="button" class="icon-btn sheet-close" data-close-sheet aria-label="Schließen">${icon('close')}</button>
    <div class="sheet-body">${html}</div>`;
  sheet.querySelector('[data-close-sheet]').addEventListener('click', closeSheet);
  wire?.(sheet);
  if (!sheet.open) {
    if (typeof sheet.showModal === 'function') sheet.showModal();
    else sheet.setAttribute('open', '');
  }
  sheet.querySelector('.sheet-body').scrollTop = 0;
}

function closeSheet() {
  if (!sheet.open) return;
  if (typeof sheet.close === 'function') sheet.close();
  else sheet.removeAttribute('open');
}
// Tippen neben das Fenster schließt es
sheet.addEventListener('click', (e) => {
  if (e.target === sheet) closeSheet();
});

// ---------- Seite: Strecke ansehen und prüfen ----------

const STATUS_TEXT = { ok: 'OK', fehler: 'Ausgefallen', veraltet: 'Veraltet', uebersprungen: 'Nicht zuständig' };
const HEADLINE = {
  rot: 'Behinderung auf deiner Strecke',
  gelb: 'Einschränkungen möglich',
  gruen: 'Keine Meldungen auf deiner Strecke',
  unsicher: 'Nicht vollständig geprüft',
};

function fmtDay(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const opts = { timeZone: 'Europe/Berlin', weekday: 'short', day: '2-digit', month: '2-digit' };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
  return new Intl.DateTimeFormat('de-DE', opts).format(d);
}
function fmtWhen(iso) {
  if (!iso) return '';
  const t = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  return t === '00:00' || t === '23:59' ? fmtDay(iso) : `${fmtDay(iso)}, ${t} Uhr`;
}
const FMT = { km: fmtKm, min: fmtMin, day: fmtDay, when: fmtWhen };

function relShort(g) {
  switch (g.relation) {
    case 'strasse':
      return 'auf deiner Straße';
    case 'umleitung':
      return 'Umleitung über deine Strecke';
    case 'kreuzt':
      return 'kreuzt deine Strecke';
    case 'andere':
      return g.otherRoad === 'G' ? 'Querstraße, nicht deine Strecke' : `${g.otherRoad} kreuzt, nicht deine Strecke`;
    case 'nahe':
      return `${fmtKm(g.distanceM)} daneben`;
    default:
      return '';
  }
}

function whenShort(g) {
  if (g.timing === 'geplant') return g.start ? `ab ${fmtShort(g.start, false)}` : 'geplant';
  if (g.end) return `bis ${fmtShort(g.end, false)}`;
  return '';
}

function popupHtml(g) {
  return `
    <div class="pop">
      <div class="pop-cat sev-${esc(g.severity)}">${esc(g.categoryLabel)}</div>
      <div class="pop-title">${esc(g.title)}</div>
      <div class="pop-meta">${esc([relShort(g), whenShort(g)].filter(Boolean).join(' · '))}</div>
      <button type="button" class="pop-btn" data-goto="${esc(g._i)}">Was ist da los?</button>
    </div>`;
}

function rowHtml(g) {
  const planned = g.timing === 'geplant' ? 'is-planned' : '';
  const canFocus = Boolean(g.geometry);
  const flags = flagsOf(g);
  const sub = [g.categoryLabel, relShort(g), whenShort(g)].filter(Boolean).join(' · ');
  return `
  <div class="row sev-${esc(g.severity)}" data-key="${esc(g.key)}" data-idx="${g._i}">
    <button type="button" class="row-main" ${canFocus ? 'data-focus' : 'data-info'} aria-label="${esc(`${g.title} – ${canFocus ? 'auf der Karte zeigen' : 'Erklärung öffnen'}`)}">
      ${pinHtml(g.category, g.severity, `small ${planned}`)}
      <span class="row-text">
        <span class="row-title">${esc(g.title)}</span>
        <span class="row-sub">${esc(sub)}${g.delaySeconds ? ` · <b class="late">+${fmtMin(g.delaySeconds)}</b>` : ''}</span>
      </span>
    </button>
    <button type="button" class="row-more" data-info aria-label="Was ist da los?">${icon('info')}</button>
    ${
      flags.length
        ? `<button type="button" class="row-flags" data-info aria-label="Hinweis erklären">${flags
            .map((f) => `<span class="flag">${icon('warn')}${esc(f)}</span>`)
            .join('')}</button>`
        : ''
    }
  </div>`;
}

function sectionHtml(title, list) {
  if (!list.length) return '';
  return `
    <section class="block">
      <h3 class="section-title">${esc(title)} <span class="count">${list.length}</span></h3>
      <div class="list">${list.map(rowHtml).join('')}</div>
    </section>`;
}

function sourceProblems(c) {
  const failed = c.sources.filter((s) => s.status === 'fehler').length;
  const stale = c.sources.filter((s) => s.status === 'veraltet').length;
  const parts = [];
  if (failed) parts.push(`${failed} ${failed === 1 ? 'Quelle' : 'Quellen'} nicht erreichbar`);
  if (stale) parts.push(`${stale} ${stale === 1 ? 'Quelle' : 'Quellen'} veraltet`);
  return parts.join(' · ');
}

function statusHtml(c) {
  const runBtn = `<button class="btn btn-primary btn-block" id="run" type="button">${icon('refresh')} ${c ? 'Erneut prüfen' : 'Jetzt prüfen'}</button>`;
  if (!c) {
    return `
      <section class="status lvl-none">
        <div class="status-top">
          <span class="status-icon">${icon('route')}</span>
          <div><h2>Noch nicht geprüft</h2><p class="status-time">Ein Tipp – die App fragt alle Quellen ab.</p></div>
        </div>
        ${runBtn}
      </section>`;
  }
  const v = c.verdict;
  const live = c.live;
  const problems = sourceProblems(c);
  return `
    <section class="status lvl-${esc(v.level)}">
      <div class="status-top">
        <span class="status-icon">${icon(VERDICT_ICON[v.level] || 'unknown')}</span>
        <div>
          <h2>${esc(HEADLINE[v.level] || v.headline)}</h2>
          <p class="status-time">Geprüft ${esc(fmtRelative(c.checkedAt))}</p>
        </div>
      </div>
      ${
        live
          ? `<div class="stats">
              <div><span>Fahrzeit jetzt</span><b>${fmtMin(live.travelTimeS)}</b><small>normal ${fmtMin(live.noTrafficTimeS)}</small></div>
              <div><span>Durch Verkehr</span><b class="${live.trafficDelayS >= 60 ? 'late' : ''}">${live.trafficDelayS >= 60 ? `+${fmtMin(live.trafficDelayS)}` : 'keine Verzögerung'}</b></div>
            </div>`
          : ''
      }
      ${live && live.deviation !== null && live.deviation > 0.15 ? `<p class="status-note">${icon('route')} TomTom schlägt heute eine andere Route vor (lila auf der Karte).</p>` : ''}
      ${problems ? `<button type="button" class="status-warn" data-sources>${icon('warn')}<span>${esc(problems)}</span>${icon('chevron')}</button>` : ''}
      ${runBtn}
    </section>`;
}

// „Nur meine Strecke“: Meldungen, die auf deinen Straßen liegen (auch Umleitungen über deine Straßen).
// Weg fallen Stellen daneben und Straßen, die deine Strecke nur kreuzen.
const ON_MY_ROUTE = new Set(['strecke', 'strasse', 'umleitung']);

function reportFilter() {
  return svc.getSettings().reportFilter === 'strecke' ? 'strecke' : 'alle';
}

function visibleSections(c, filter = reportFilter()) {
  const s = c.sections;
  if (filter !== 'strecke') return s;
  const keep = (list) => list.filter((g) => ON_MY_ROUTE.has(g.relation));
  return { strecke: keep(s.strecke), auswirkung: keep(s.auswirkung), geplant: keep(s.geplant), nahe: [] };
}

const countSections = (s) => s.strecke.length + s.auswirkung.length + s.geplant.length + s.nahe.length;

function reportsHtml(c) {
  const total = countSections(c.sections);
  if (!total) return `<div class="empty-small">${icon('check')}<span>Keine Meldungen auf oder neben deiner Strecke.</span></div>`;
  const filter = reportFilter();
  const s = visibleSections(c, filter);
  const shown = countSections(s);
  const hidden = total - shown;
  const opt = (value, label) =>
    `<label><input type="radio" name="rfilter" value="${value}" ${filter === value ? 'checked' : ''}><span>${label}</span></label>`;
  return `
    <div class="segmented report-filter" role="radiogroup" aria-label="Welche Meldungen zeigen">
      ${opt('strecke', 'Nur meine Strecke')}
      ${opt('alle', 'Mit Umgebung')}
    </div>
    ${shown ? '' : `<div class="empty-small">${icon('check')}<span>Auf deiner Strecke selbst gibt es keine Meldungen.</span></div>`}
    ${sectionHtml('Auf deiner Strecke', s.strecke)}
    ${sectionHtml('Kann dich betreffen', s.auswirkung)}
    ${sectionHtml('Geplant', s.geplant)}
    ${sectionHtml('In der Nähe', s.nahe)}
    ${
      hidden
        ? `<button type="button" class="hidden-note" data-show-all>${hidden} ${hidden === 1 ? 'Meldung' : 'Meldungen'} neben deiner Strecke ausgeblendet – anzeigen</button>`
        : ''
    }`;
}

function moreHtml(c, route) {
  const n = svc.listChecks(route.id).length;
  const used = c ? c.sources.filter((s) => s.status !== 'uebersprungen') : [];
  const ok = used.filter((s) => s.status === 'ok').length;
  return `
    <div class="list more-list">
      ${c ? `<button type="button" class="link-row" data-sources><span>${icon('info')} Quellen</span><span class="link-sub ${ok < used.length ? 'bad' : ''}">${ok} von ${used.length} OK</span>${icon('chevron')}</button>` : ''}
      ${n ? `<button type="button" class="link-row" data-history><span>${icon('clock')} Letzte Checks</span><span class="link-sub">${n}</span>${icon('chevron')}</button>` : ''}
    </div>`;
}

// --- Fenster-Inhalte ---

const isWebUrl = (u) => /^https:\/\//i.test(u || '');

/** Knopf zur Webseite der Quelle: direkt zur Meldung, wenn die Quelle eine eigene Seite hat, sonst zu ihrer Übersicht. */
function sourceButtonHtml(i) {
  if (isWebUrl(i.link) || /^http:\/\//i.test(i.link || '')) {
    return `<a class="src-btn" href="${esc(i.link)}" target="_blank" rel="noopener noreferrer">${icon('external')} Meldung bei der Quelle öffnen</a>`;
  }
  const web = config.sources.find((s) => s.id === i.source)?.web;
  if (!web || !isWebUrl(web.url)) return '';
  return `<a class="src-btn" href="${esc(web.url)}" target="_blank" rel="noopener noreferrer">${icon('external')} Zur Website: ${esc(web.name)}</a>
    <span class="src-btn-hint">Übersichtsseite der Quelle – einzelne Meldungen haben dort keine eigene Adresse.</span>`;
}

/** Mittelpunkt einer Meldung als [lon, lat] (für den Google-Maps-Vergleich). */
function centerOf(geom) {
  if (!geom) return null;
  const pts = [];
  const walk = (c) => (typeof c[0] === 'number' ? pts.push(c) : c.forEach(walk));
  walk(geom.coordinates || []);
  return pts.length ? pts[Math.floor(pts.length / 2)] : null;
}

function infoSheetHtml(g) {
  const x = explainGroup(g, FMT);
  const srcBlock = (i) => {
    const raw = [
      i.start ? ['Beginn', fmtDate(i.start)] : null,
      i.end ? ['Ende', fmtDate(i.end)] : null,
      ...Object.entries(i.details || {}),
    ].filter(Boolean);
    return `
      <div class="src-card">
        <div class="src-card-head"><b>${esc(i.sourceLabel)}</b><span class="muted small">${i.updated ? `Stand ${esc(fmtRelative(i.updated))}` : ''}</span></div>
        <div class="src-card-title">${esc(i.title)}</div>
        ${i.description ? `<p class="src-card-text">${esc(i.description)}</p>` : ''}
        ${i.longText ? `<p class="src-card-text muted clamp">${esc(i.longText)}</p>` : ''}
        ${
          raw.length
            ? `<details class="raw"><summary>Alle Angaben der Quelle</summary><dl>${raw
                .map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`)
                .join('')}</dl></details>`
            : ''
        }
        ${sourceButtonHtml(i)}
      </div>`;
  };
  return `
    <div class="sheet-head">
      ${pinHtml(g.category, g.severity, `small ${g.timing === 'geplant' ? 'is-planned' : ''}`)}
      <div>
        <div class="sheet-cat sev-${esc(g.severity)}">${esc(g.categoryLabel)}</div>
        <h2>${esc(g.title)}</h2>
      </div>
    </div>
    <p class="sheet-lead">${esc(x.what)} ${esc(x.where)}</p>
    <ul class="facts">
      <li>${icon('clock')}<span>${esc(x.when)}</span></li>
      ${x.delay ? `<li>${icon('car')}<span>${esc(x.delay)}</span></li>` : ''}
      <li>${icon('check')}<span>${esc(x.trust)}</span></li>
    </ul>
    ${x.conflicts
      .map(
        (k) => `
      <div class="explain-box">
        ${icon('warn')}
        <div><b>${esc(k.title)}</b><p>${esc(k.text)}</p>${k.advice ? `<p class="advice">${esc(k.advice)}</p>` : ''}</div>
      </div>`
      )
      .join('')}
    ${x.notes.length ? `<h3 class="sheet-h3">Gut zu wissen</h3><ul class="notes">${x.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
    <h3 class="sheet-h3">Was die Quellen melden</h3>
    ${g.items.map(srcBlock).join('')}
    ${g.geometry ? `<button type="button" class="btn btn-ghost btn-block sheet-map" data-show-map>${icon('pin')} Auf der Karte zeigen</button>` : ''}
    ${googleHere(g)}`;
}

function googleHere(g) {
  const c = centerOf(g.geometry);
  if (!c) return '';
  const q = `${c[1].toFixed(5)},${c[0].toFixed(5)}`;
  return `<a class="btn btn-ghost btn-block sheet-google" href="https://www.google.com/maps/search/?api=1&amp;query=${q}" target="_blank" rel="noopener noreferrer">${icon('external')} Stelle in Google Maps ansehen</a>`;
}

function sourcesSheetHtml(c) {
  const used = c.sources.filter((s) => s.status !== 'uebersprungen');
  const ok = used.filter((s) => s.status === 'ok').length;
  return `
    <h2 class="sheet-title">Quellen</h2>
    <p class="sheet-lead">${ok} von ${used.length} zuständigen Quellen haben geantwortet. ${
      ok < used.length ? 'Was eine Quelle nicht geliefert hat, kann im Ergebnis fehlen.' : 'Das Ergebnis ist vollständig.'
    }</p>
    <div class="list">
      ${c.sources
        .map((s) => {
          const stand = s.dataUpdated ? `Stand ${fmtRelative(s.dataUpdated)}` : '';
          const hits = s.status === 'ok' || s.status === 'veraltet' ? `${s.relevant ?? 0} von ${s.count ?? 0} Meldungen betreffen dich` : '';
          return `
          <div class="src-row">
            <span class="badge st-${esc(s.status)}">${esc(STATUS_TEXT[s.status] || s.status)}</span>
            <span class="src-row-body">
              <b>${esc(s.label)}</b>
              <span class="small">${esc(explainSource(s))}</span>
              ${stand || hits ? `<span class="small muted">${esc([stand, hits].filter(Boolean).join(' · '))}</span>` : ''}
              ${s.status === 'fehler' && s.message ? `<span class="small muted">Grund: ${esc(s.message)}</span>` : ''}
            </span>
          </div>`;
        })
        .join('')}
    </div>`;
}

function historySheetHtml(route, current) {
  const list = svc.listChecks(route.id);
  return `
    <h2 class="sheet-title">Letzte Checks</h2>
    <div class="list">
      ${list
        .map(
          (c, i) => `
        <a class="history-row ${i === current ? 'is-current' : ''}" href="#/strecke/${encodeURIComponent(route.id)}${i ? `/check/${i}` : ''}">
          <span class="dot lvl-${esc(c.verdict.level)}"></span>
          <span class="history-date">${fmtDay(c.checkedAt)}, ${new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(new Date(c.checkedAt))}</span>
          <span class="muted">${esc(HEADLINE[c.verdict.level] || c.verdict.headline)}${c.live?.trafficDelayS >= 60 ? ` · +${fmtMin(c.live.trafficDelayS)}` : ''}</span>
        </a>`
        )
        .join('')}
    </div>`;
}

// Meldungen durchnummerieren, damit Liste, Karte und Fenster dieselbe Meldung finden
function numberGroups(c) {
  const byIdx = new Map();
  if (!c) return byIdx;
  let n = 0;
  for (const k of ['strecke', 'auswirkung', 'geplant', 'nahe'])
    for (const g of c.sections[k]) {
      g._i = n++;
      byIdx.set(String(g._i), g);
    }
  return byIdx;
}

function pageRoute(id, checkIndex = null) {
  const route = svc.getRoute(id);
  const checks = svc.listChecks(id);
  const idx = checkIndex ?? 0;
  let check = checks[idx] || null;
  numberGroups(check);
  const isOld = checkIndex !== null && checkIndex > 0;
  const from = shortLabel(route.waypoints[0]?.label);
  const to = shortLabel(route.waypoints[route.waypoints.length - 1]?.label);
  const rid = encodeURIComponent(route.id);

  app.innerHTML = `
    <a class="back" href="#/">${icon('back')} Strecken</a>
    <div class="route-head">
      <h1 class="page-title">${esc(route.name)}</h1>
      <p class="route-sub">${esc(from)} → ${esc(to)} · ${fmtKm(route.lengthM)}</p>
      <div class="head-links">
        ${route.googleMapsUrl ? `<a href="${esc(route.googleMapsUrl)}" target="_blank" rel="noopener">${icon('external')} Google Maps</a>` : ''}
        <a href="#/strecke/${rid}/bearbeiten">${icon('edit')} Bearbeiten</a>
      </div>
    </div>
    ${keyMissingHtml()}
    <div class="route-layout">
      <div class="rl-status">
        ${isOld ? `<div class="alert">${icon('clock')}<span>Älterer Check. <a href="#/strecke/${rid}">Zum neuesten</a></span></div>` : ''}
        <div id="status">${statusHtml(check)}</div>
      </div>
      <div class="rl-map"><div id="map" class="map map-route"></div></div>
      <div class="rl-list">
        <div id="reports">${check ? reportsHtml(check) : ''}</div>
        <div id="more">${moreHtml(check, route)}</div>
      </div>
    </div>`;

  const mapEl = document.getElementById('map');
  const map = makeMap(mapEl);
  const line = drawRoute(map, route.coords);
  map.fitBounds(line.getBounds(), { padding: [24, 24], animate: false });

  let drawn = null;
  let liveLayer = null;
  let groupsByIdx = new Map();
  const active = { current: null };

  function drawCheck(c) {
    if (drawn) drawn.layer.remove();
    if (liveLayer) liveLayer.remove();
    drawn = null;
    liveLayer = null;
    active.current = null;
    groupsByIdx = numberGroups(c);
    if (!c) return;
    const vis = visibleSections(c);
    const all = [...vis.strecke, ...vis.auswirkung, ...vis.geplant, ...vis.nahe];
    // Wichtiges zuletzt zeichnen, damit es oben liegt
    const order = { info: 0, gelb: 1, rot: 2 };
    drawn = drawGroups(map, all.slice().sort((a, b) => (order[a.severity] ?? 0) - (order[b.severity] ?? 0)), { popupHtml });
    for (const [key, hit] of drawn.index) {
      hit.marker.on('click', () => {
        highlight(hit, active);
        markRow(key);
      });
    }
    if (c.live?.coords && c.live.deviation > 0.15) {
      liveLayer = L.polyline(latLngs(c.live.coords), { color: '#7c3aed', weight: 4, dashArray: '8 8' })
        .bindPopup('Heutige Route laut TomTom')
        .addTo(map);
    }
  }

  function markRow(key) {
    document.querySelectorAll('.row.is-active').forEach((el) => el.classList.remove('is-active'));
    const row = [...document.querySelectorAll('.row')].find((el) => el.dataset.key === key);
    row?.classList.add('is-active');
    return row;
  }

  function showOnMap(g) {
    const hit = drawn?.index.get(g.key);
    if (!hit) return;
    markRow(g.key);
    // Nur scrollen, wenn die Karte gerade kaum zu sehen ist
    const r = mapEl.getBoundingClientRect();
    const top = document.querySelector('.topbar')?.offsetHeight || 0;
    const visible = Math.max(0, Math.min(r.bottom, window.innerHeight) - Math.max(r.top, top));
    if (visible < r.height * 0.7) mapEl.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
    focusOn(map, hit, active);
  }

  function openInfo(g) {
    openSheet(infoSheetHtml(g), (el) => {
      el.querySelector('[data-show-map]')?.addEventListener('click', () => {
        closeSheet();
        showOnMap(g);
      });
    });
  }

  // Liste: Zeile antippen → Karte; ⓘ oder Stichwort → Erklärung; Quellen/Verlauf → Fenster
  onPage(app, 'click', (e) => {
    const t = e.target.closest('[data-focus], [data-info], [data-sources], [data-history]');
    if (!t) return;
    if (t.matches('[data-sources]')) {
      if (check) openSheet(sourcesSheetHtml(check));
      return;
    }
    if (t.matches('[data-history]')) {
      openSheet(historySheetHtml(route, idx));
      return;
    }
    const row = t.closest('.row');
    const g = row && groupsByIdx.get(row.dataset.idx);
    if (!g) return;
    if (t.matches('[data-focus]')) showOnMap(g);
    else openInfo(g);
  });

  // Filter „Nur meine Strecke“ / „Mit Umgebung“: merken, Liste und Karte neu zeichnen
  function setFilter(value) {
    svc.saveReportFilter(value);
    if (!check) return;
    drawCheck(check);
    document.getElementById('reports').innerHTML = reportsHtml(check);
  }
  onPage(app, 'change', (e) => {
    if (e.target.name === 'rfilter') setFilter(e.target.value);
  });
  onPage(app, 'click', (e) => {
    if (e.target.closest('[data-show-all]')) setFilter('alle');
  });

  // Im Kartenfenster „Was ist da los?“ → Erklärung
  map.on('popupopen', (e) => {
    const b = e.popup.getElement()?.querySelector('[data-goto]');
    const g = b && groupsByIdx.get(b.dataset.goto);
    if (!g) return;
    b.addEventListener('click', () => {
      map.closePopup();
      markRow(g.key);
      openInfo(g);
    });
  });

  drawCheck(check);

  function wireRun() {
    document.getElementById('run').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      setLoading(btn, true, 'Frage Quellen ab …');
      try {
        const c = await svc.checkRoute(route.id);
        if (!btn.isConnected) return; // Seite wurde inzwischen gewechselt
        if (checkIndex !== null) {
          location.hash = `#/strecke/${rid}`;
          return;
        }
        check = c;
        drawCheck(c);
        document.getElementById('status').innerHTML = statusHtml(c);
        document.getElementById('reports').innerHTML = reportsHtml(c);
        document.getElementById('more').innerHTML = moreHtml(c, route);
        wireRun();
      } catch (err) {
        showError(document.getElementById('status'), err);
        setLoading(btn, false);
      }
    });
  }
  wireRun();
}

// ---------- Seite: Quellen ----------

function pageSources() {
  app.innerHTML = `
    <a class="back" href="#/">${icon('back')} Strecken</a>
    <h1 class="page-title">Quellen &amp; Lizenzen</h1>
    <p class="lead">Der Pendel-Check fragt diese Quellen ab. Jede Meldung zeigt, woher sie stammt und wie aktuell sie ist.</p>
    <div class="stack">
      ${config.sources
        .map(
          (s) => `<div class="card">
          <h3>${esc(s.label)}</h3>
          <div class="small">${esc(s.provider)}</div>
          <div class="small muted">Lizenz/Nennung: ${esc(s.license)}</div>
          <div class="text-actions">
            ${s.web && isWebUrl(s.web.url) ? `<a class="src-link" href="${esc(s.web.url)}" target="_blank" rel="noopener">Website: ${esc(s.web.name)} ${icon('external')}</a>` : ''}
            ${s.infoUrl ? `<a class="src-link" href="${esc(s.infoUrl)}" target="_blank" rel="noopener">Daten-Schnittstelle ${icon('external')}</a>` : ''}
          </div></div>`
        )
        .join('')}
      <div class="card small">Karten: © OpenStreetMap-Mitwirkende, © CARTO (mit CARTO-Schlüssel), © TomTom (Hell/Dunkel ohne CARTO-Schlüssel, Satellit, Verkehr). Routen: © TomTom.</div>
    </div>`;
}

// ---------- Seite: Einstellungen ----------

function pageSettings() {
  const settings = svc.getSettings();
  app.innerHTML = `
    <a class="back" href="#/">${icon('back')} Strecken</a>
    <h1 class="page-title">Einstellungen</h1>

    <section class="card">
      <h2 class="card-title">${icon('map')} Karte</h2>
      <p class="hint">Gilt für alle Karten. Du kannst den Stil auch direkt auf der Karte über ${icon('layers', 'inline')} ändern.</p>
      <div id="picker" class="picker"></div>
    </section>

    <section class="card">
      <h2 class="card-title">${icon('key')} TomTom-Schlüssel</h2>
      <p class="hint">Für Adresssuche, Routen, Live-Verkehr und die Kartenstile Hell, Dunkel und Satellit. Der Schlüssel bleibt <b>nur in diesem Browser</b> – nicht im Code, nicht auf GitHub.</p>
      <details class="howto">
        <summary>So bekommst du den Schlüssel</summary>
        <ol>
          <li>Auf <a href="https://my.tomtom.com" target="_blank" rel="noopener">my.tomtom.com</a> anmelden (kostenlos registrieren, falls nötig).</li>
          <li>Unter <b>„API &amp; SDK Keys“</b> auf <b>„My first API key“</b> tippen – damit ist er kopiert.</li>
          <li>Hier einfügen und speichern.</li>
          <li>Empfohlen: beim Schlüssel über <b>„…“</b> die erlaubte Domain <code>${esc(location.host || 'deine Adresse')}</code> eintragen.</li>
        </ol>
      </details>
      <div class="key-row">
        <input id="ttkey" type="password" autocomplete="off" spellcheck="false" placeholder="Schlüssel einfügen" value="${esc(settings.tomtomKey || '')}" aria-label="TomTom-Schlüssel">
        <button class="icon-btn" id="showkey" type="button" aria-label="Schlüssel anzeigen">${icon('eye')}</button>
      </div>
      <div class="btn-row">
        <button class="btn btn-primary" id="savekey" type="button">Speichern</button>
        ${settings.tomtomKey ? '<button class="btn btn-ghost danger" id="delkey" type="button">Entfernen</button>' : ''}
      </div>
      <div id="keymsg" class="small" aria-live="polite"></div>
    </section>

    <section class="card">
      <h2 class="card-title">${icon('map')} CARTO-Karten <span class="tag">freiwillig</span></h2>
      <p class="hint">Mit einem eigenen, für private Nutzung kostenlosen CARTO-Schlüssel kommen <b>Hell</b>, <b>Dunkel</b> und <b>Bunt</b> von CARTO.
        Ohne ihn zeigt die App Hell und Dunkel von TomTom.</p>
      <details class="howto">
        <summary>So bekommst du den Schlüssel</summary>
        <ol>
          <li>Auf <a href="https://carto.com/basemaps/apikey/" target="_blank" rel="noopener">carto.com/basemaps/apikey</a> deine E-Mail-Adresse eintragen und die Nutzung als <b>nicht kommerziell</b> angeben.</li>
          <li>Der Schlüssel kommt per E-Mail. Kopieren, hier einfügen und speichern.</li>
          <li>Empfohlen: im <a href="https://dashboard.basemaps.carto.com/" target="_blank" rel="noopener">CARTO-Dashboard</a> beim Schlüssel die Adresse <code>${esc(location.host || 'deine Adresse')}</code> als erlaubte Seite eintragen.</li>
        </ol>
      </details>
      <div class="key-row">
        <input id="cartokey" type="password" autocomplete="off" spellcheck="false" placeholder="CARTO-Schlüssel einfügen" value="${esc(settings.cartoKey || '')}" aria-label="CARTO-Schlüssel">
        <button class="icon-btn" id="showcarto" type="button" aria-label="Schlüssel anzeigen">${icon('eye')}</button>
      </div>
      <div class="btn-row">
        <button class="btn btn-primary" id="savecarto" type="button">Speichern</button>
        ${settings.cartoKey ? '<button class="btn btn-ghost danger" id="delcarto" type="button">Entfernen</button>' : ''}
      </div>
      <div id="cartomsg" class="small" aria-live="polite"></div>
    </section>

    <section class="card">
      <h2 class="card-title">${icon('download')} Daten sichern</h2>
      <p class="hint">Strecken und Checks liegen nur in diesem Browser. Mit einer Sicherungsdatei bringst du sie auf ein anderes Gerät.</p>
      ${svc.persistent ? '' : '<div class="alert alert-error">Dieser Browser erlaubt kein dauerhaftes Speichern (z. B. privater Modus). Alles geht beim Schließen verloren.</div>'}
      <div class="btn-row">
        <button class="btn btn-ghost" id="export" type="button">${icon('download')} Sicherung herunterladen</button>
        <label class="btn btn-ghost">${icon('upload')} Sicherung einlesen<input id="import" type="file" accept="application/json,.json" hidden></label>
      </div>
      <div id="datamsg" class="small" aria-live="polite"></div>
    </section>
`;

  const picker = document.getElementById('picker');
  const renderPicker = () => {
    picker.innerHTML = mapKit.pickerHtml();
    mapKit.wirePicker(picker);
  };
  renderPicker();

  const keyInput = document.getElementById('ttkey');
  const keyMsg = document.getElementById('keymsg');
  document.getElementById('showkey').addEventListener('click', () => {
    keyInput.type = keyInput.type === 'password' ? 'text' : 'password';
  });
  document.getElementById('savekey').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    try {
      svc.saveTomtomKey(keyInput.value);
      refreshConfig();
      renderPicker();
      if (!keyInput.value.trim()) {
        keyMsg.textContent = 'Schlüssel entfernt.';
        return;
      }
      setLoading(btn, true, 'Prüfe …');
      await svc.geocode('Hamburg Rathaus');
      keyMsg.innerHTML = `<span class="ok-text">${icon('check')} Gespeichert – der Schlüssel funktioniert.</span>`;
    } catch (err) {
      keyMsg.innerHTML = `<span class="bad-text">${esc(err.message)}</span>`;
    } finally {
      setLoading(btn, false);
    }
  });
  document.getElementById('delkey')?.addEventListener('click', () => {
    svc.saveTomtomKey('');
    refreshConfig();
    pageSettings();
  });
  const cartoInput = document.getElementById('cartokey');
  const cartoMsg = document.getElementById('cartomsg');
  document.getElementById('showcarto').addEventListener('click', () => {
    cartoInput.type = cartoInput.type === 'password' ? 'text' : 'password';
  });
  document.getElementById('savecarto').addEventListener('click', () => {
    try {
      svc.saveCartoKey(cartoInput.value);
      renderPicker();
      cartoMsg.innerHTML = cartoInput.value.trim()
        ? `<span class="ok-text">${icon('check')} Gespeichert. Oben in der Vorschau siehst du, ob die CARTO-Karten jetzt ohne Hinweis erscheinen.</span>`
        : 'Schlüssel entfernt.';
    } catch (err) {
      cartoMsg.innerHTML = `<span class="bad-text">${esc(err.message)}</span>`;
    }
  });
  document.getElementById('delcarto')?.addEventListener('click', () => {
    svc.saveCartoKey('');
    pageSettings();
  });
  document.getElementById('export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(svc.exportAll(), null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `pendel-check-sicherung-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  document.getElementById('import').addEventListener('change', async (e) => {
    const msg = document.getElementById('datamsg');
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const n = svc.importAll(JSON.parse(await file.text()));
      msg.innerHTML = `<span class="ok-text">${icon('check')} ${n} Strecke(n) eingelesen.</span>`;
    } catch (err) {
      msg.innerHTML = `<span class="bad-text">${esc(err.message)}</span>`;
    }
  });
}

// ---------- Navigation ----------

function router() {
  closeSheet();
  for (const off of pageCleanup.splice(0)) off();
  clearMaps();
  const hash = location.hash || '#/';
  const parts = hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  const isRoute = parts[0] === 'strecke' && parts[1] && !parts[2]?.startsWith('bearbeiten');
  app.className = isRoute ? 'wide' : '';
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('is-current', a.dataset.nav === (parts[0] || 'start')));
  // Der Schlüssel-Hinweis steht auf den Seiten selbst; oben nur auf der Startseite
  notice.hidden = config.tomtom || (parts[0] || '') !== '';
  try {
    if (parts[0] === 'neu') pageEditor(null);
    else if (parts[0] === 'quellen') pageSources();
    else if (parts[0] === 'einstellungen') pageSettings();
    else if (parts[0] === 'strecke' && parts[2] === 'bearbeiten') pageEditor(parts[1]);
    else if (parts[0] === 'strecke' && parts[2] === 'check') pageRoute(parts[1], Number(parts[3]));
    else if (parts[0] === 'strecke' && parts[1]) pageRoute(parts[1]);
    else pageList();
  } catch (err) {
    app.innerHTML = `<a class="back" href="#/">${icon('back')} Strecken</a>`;
    showError(app, err);
  }
  window.scrollTo(0, 0);
}

function refreshConfig() {
  config = svc.config();
  notice.innerHTML = config.tomtom
    ? ''
    : `${icon('key')}<span>Noch kein TomTom-Schlüssel: ohne ihn gibt es keine Live-Fahrzeit und keine neuen Strecken. Die übrigen Quellen funktionieren. <a href="#/einstellungen">Schlüssel eintragen</a></span>`;
}

function start() {
  refreshConfig();
  window.addEventListener('hashchange', router);
  router();
}

start();
