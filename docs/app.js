// Oberfläche des Pendel-Checks (ohne Framework, damit sie leicht zu verstehen bleibt).
// Alles läuft im Browser: Strecken und Checks werden auf diesem Gerät gespeichert.
/* global L */
import { createService } from './core/service.js';
import { icon, VERDICT_ICON } from './ui/icons.js';
import { createMapKit, drawRoute, drawGroups, focusOn, highlight, latLngs, pinHtml } from './ui/map.js';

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
    return { mapStyle: s.mapStyle || 'auto', traffic: Boolean(s.traffic), key: s.tomtomKey || '' };
  },
  save: (patch) => svc.saveMapSettings(patch),
  esc,
});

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

// ---------- Seite: Strecke ansehen und prüfen ----------

const RELATION_TEXT = {
  strecke: 'Auf deiner Strecke',
  strasse: 'Auf einer Straße deiner Strecke (genaue Lage unsicher)',
  umleitung: 'Umleitung über deine Strecke',
  kreuzt: 'Kreuzt deine Strecke',
  nahe: 'Neben der Strecke',
};

const STATUS_TEXT = { ok: 'OK', fehler: 'Ausgefallen', veraltet: 'Veraltet?', uebersprungen: 'Nicht zuständig' };

function whereText(g) {
  let where = RELATION_TEXT[g.relation] || '';
  if (g.relation === 'nahe' || g.relation === 'umleitung' || g.relation === 'strasse') where += ` · ${fmtKm(g.distanceM)} entfernt`;
  if (g.alongM !== null && g.alongM !== undefined && g.relation !== 'nahe') where += ` · nach ${fmtKm(g.alongM)}`;
  return where;
}

function whenText(g) {
  if (g.timing === 'geplant') return `Geplant ab ${fmtShort(g.start)}${g.end ? ` bis ${fmtShort(g.end)}` : ''}`;
  if (g.end) return `Bis ${fmtShort(g.end)}`;
  if (g.start) return `Seit ${fmtShort(g.start, false)}`;
  return 'Aktuell';
}

function popupHtml(g) {
  return `
    <div class="pop">
      <div class="pop-cat sev-${esc(g.severity)}">${esc(g.categoryLabel)}</div>
      <div class="pop-title">${esc(g.title)}</div>
      <div class="pop-meta">${esc(whenText(g))}</div>
      <button type="button" class="pop-btn" data-goto="${esc(g._i)}">Details ansehen</button>
    </div>`;
}

function incHtml(g) {
  const srcNames = [...new Set(g.items.map((i) => i.sourceLabel))];
  const planned = g.timing === 'geplant' ? 'is-planned' : '';
  const canFocus = Boolean(g.geometry);
  return `
  <article class="inc sev-${esc(g.severity)}" data-key="${esc(g.key)}" data-idx="${g._i}">
    <button type="button" class="inc-main" ${canFocus ? 'data-focus' : 'disabled'} aria-label="${esc(`${g.categoryLabel}: ${g.title}`)}${canFocus ? ' – auf der Karte zeigen' : ''}">
      ${pinHtml(g.category, g.severity, `small ${planned}`)}
      <span class="inc-body">
        <span class="inc-cat">${esc(g.categoryLabel)}${g.delaySeconds ? ` · <b>+${fmtMin(g.delaySeconds)}</b>` : ''}</span>
        <span class="inc-title">${esc(g.title)}</span>
        <span class="inc-meta">${esc(whereText(g))}</span>
        <span class="inc-meta">${esc(whenText(g))} · ${esc(srcNames.join(', '))}</span>
      </span>
      ${canFocus ? `<span class="inc-go" title="Auf der Karte zeigen">${icon('focus')}</span>` : ''}
    </button>
    ${g.notes.length ? `<ul class="inc-notes">${g.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
    ${g.conflicts.map((c) => `<div class="inc-conflict">${icon('warn')}<span>${esc(c)}</span></div>`).join('')}
    <details class="inc-details">
      <summary>Details &amp; Quellen${srcNames.length > 1 ? ` (${srcNames.length})` : ''}</summary>
      ${g.items
        .map(
          (i) => `
        <div class="src-item">
          <div class="src-head"><b>${esc(i.sourceLabel)}</b><span class="tag">${esc(i.categoryLabel)}</span></div>
          <div>${esc(i.title)}</div>
          ${i.description ? `<div class="src-text">${esc(i.description)}</div>` : ''}
          ${i.longText ? `<div class="src-text muted">${esc(i.longText)}</div>` : ''}
          <dl>
            ${i.start ? `<dt>Beginn</dt><dd>${fmtDate(i.start)}</dd>` : ''}
            ${i.end ? `<dt>Ende</dt><dd>${fmtDate(i.end)}</dd>` : ''}
            <dt>Stand</dt><dd>${i.updated ? fmtDate(i.updated) : 'nicht angegeben'}</dd>
            ${Object.entries(i.details || {}).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}
          </dl>
          ${/^https?:\/\//i.test(i.link || '') ? `<a class="src-link" href="${esc(i.link)}" target="_blank" rel="noopener noreferrer">Mehr bei der Quelle ${icon('external')}</a>` : ''}
        </div>`
        )
        .join('')}
    </details>
  </article>`;
}

function sectionHtml(title, list) {
  if (!list.length) return '';
  return `<section class="inc-section"><h3 class="section-title">${esc(title)} <span class="count">${list.length}</span></h3>${list.map(incHtml).join('')}</section>`;
}

function statusHtml(c, running = false) {
  const runBtn = `<button class="btn btn-primary btn-block" id="run" type="button" ${running ? 'disabled' : ''}>${icon('refresh')} ${c ? 'Erneut prüfen' : 'Jetzt prüfen'}</button>`;
  if (!c) {
    return `
      <section class="status lvl-none">
        <div class="status-top">
          <span class="status-icon">${icon('route')}</span>
          <div><h2>Noch nicht geprüft</h2><p class="status-time">Ein Tipp genügt – die App fragt alle Quellen ab.</p></div>
        </div>
        ${runBtn}
      </section>`;
  }
  const v = c.verdict;
  const live = c.live;
  return `
    <section class="status lvl-${esc(v.level)}">
      <div class="status-top">
        <span class="status-icon">${icon(VERDICT_ICON[v.level] || 'unknown')}</span>
        <div>
          <h2>${esc(v.headline)}</h2>
          <p class="status-time">Geprüft ${esc(fmtRelative(c.checkedAt))} · ${fmtDate(c.checkedAt)}</p>
        </div>
      </div>
      ${v.reasons.length ? `<ul class="status-reasons">${v.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
      ${
        live
          ? `<div class="stats">
              <div><span>Fahrzeit jetzt</span><b>${fmtMin(live.travelTimeS)}</b></div>
              <div><span>Verzögerung</span><b class="${live.trafficDelayS >= 60 ? 'is-late' : ''}">${live.trafficDelayS >= 60 ? '+' : ''}${fmtMin(live.trafficDelayS)}</b></div>
              <div><span>Ohne Verkehr</span><b>${fmtMin(live.noTrafficTimeS)}</b></div>
            </div>
            ${live.deviation !== null && live.deviation > 0.15 ? '<p class="status-note">TomTom schlägt heute eine andere Route vor (lila gestrichelt auf der Karte).</p>' : ''}`
          : `<p class="status-note">Keine Live-Fahrzeit: ${config.tomtom ? 'TomTom hat nicht geantwortet.' : 'dafür braucht es einen TomTom-Schlüssel.'}</p>`
      }
      ${runBtn}
    </section>`;
}

function sourcesHtml(c) {
  const used = c.sources.filter((s) => s.status !== 'uebersprungen');
  const ok = used.filter((s) => s.status === 'ok').length;
  const bad = used.length - ok;
  return `
    <details class="card fold" ${bad ? 'open' : ''}>
      <summary>
        <span class="fold-title">Quellen</span>
        <span class="fold-sub ${bad ? 'is-bad' : ''}">${ok} von ${used.length} OK${bad ? ` · ${bad} mit Problem` : ''}</span>
      </summary>
      <ul class="src-list">
        ${c.sources
          .map((s) => {
            const stand = s.dataUpdated ? `Stand ${fmtShort(s.dataUpdated)}` : s.fetchedAt ? `abgerufen ${fmtShort(s.fetchedAt)}` : '';
            const hits = s.status === 'ok' || s.status === 'veraltet' ? `${s.relevant ?? 0} von ${s.count ?? 0} Meldungen betreffen dich` : '';
            return `<li>
              <span class="badge st-${esc(s.status)}">${esc(STATUS_TEXT[s.status] || s.status)}</span>
              <span class="src-body"><b>${esc(s.label)}</b>
                <span class="muted small">${esc([stand, hits].filter(Boolean).join(' · '))}</span>
                ${s.message ? `<span class="small src-msg">${esc(s.message)}</span>` : ''}
              </span>
            </li>`;
          })
          .join('')}
      </ul>
    </details>`;
}

function reportsHtml(c) {
  const s = c.sections;
  const total = s.strecke.length + s.auswirkung.length + s.geplant.length + s.nahe.length;
  const contra = c.contradictions.length
    ? `<div class="callout callout-purple">${icon('warn')}<div><b>Quellen widersprechen sich</b><ul>${c.contradictions
        .map((x) => `<li>${esc(x)}</li>`)
        .join('')}</ul></div></div>`
    : '';
  if (!total) {
    return `${contra}<div class="card empty-small">${icon('check')}<span>Keine Meldungen auf oder neben deiner Strecke.</span></div>`;
  }
  return `
    ${contra}
    <p class="hint list-hint">${icon('focus')} Tippe auf eine Meldung, um sie auf der Karte zu sehen.</p>
    ${sectionHtml('Auf deiner Strecke', s.strecke)}
    ${sectionHtml('Kann dich betreffen', s.auswirkung)}
    ${sectionHtml(`Geplant (nächste ${c.lookaheadDays} Tage)`, s.geplant)}
    ${sectionHtml(`In der Nähe (bis ${c.corridorM} m)`, s.nahe)}`;
}

function historyHtml(route, current) {
  const list = svc.listChecks(route.id);
  if (!list.length) return '';
  return `
    <details class="card fold">
      <summary><span class="fold-title">Letzte Checks</span><span class="fold-sub">${list.length}</span></summary>
      <ul class="history">
        ${list
          .map(
            (c, i) => `<li>
              <a href="#/strecke/${encodeURIComponent(route.id)}${i ? `/check/${i}` : ''}" class="${i === current ? 'is-current' : ''}">
                <span class="dot lvl-${esc(c.verdict.level)}"></span>
                <span>${fmtShort(c.checkedAt)}</span>
                <span class="muted">${esc(c.verdict.headline)}${c.live?.trafficDelayS >= 60 ? ` · +${fmtMin(c.live.trafficDelayS)}` : ''}</span>
              </a></li>`
          )
          .join('')}
      </ul>
    </details>`;
}

const LEGEND = `
  <div class="legend">
    <span><i class="sw rot"></i>Behindert</span>
    <span><i class="sw gelb"></i>Achtung</span>
    <span><i class="sw info"></i>Hinweis</span>
    <span><i class="sw plan"></i>Geplant</span>
  </div>`;

function pageRoute(id, checkIndex = null) {
  const route = svc.getRoute(id);
  const checks = svc.listChecks(id);
  const idx = checkIndex ?? 0;
  let check = checks[idx] || null;
  const isOld = checkIndex !== null && checkIndex > 0;
  const from = shortLabel(route.waypoints[0]?.label);
  const to = shortLabel(route.waypoints[route.waypoints.length - 1]?.label);
  const rid = encodeURIComponent(route.id);

  app.innerHTML = `
    <a class="back" href="#/">${icon('back')} Strecken</a>
    <div class="route-head">
      <h1 class="page-title">${esc(route.name)}</h1>
      <p class="route-sub">${esc(from)} → ${esc(to)} · ${fmtKm(route.lengthM)} · ca. ${fmtMin(route.travelTimeS)}</p>
    </div>
    ${keyMissingHtml()}
    <div class="route-layout">
      <div class="rl-status">
        ${isOld ? `<div class="alert">${icon('clock')}<span>Du siehst einen älteren Check. <a href="#/strecke/${rid}">Zum neuesten</a></span></div>` : ''}
        <div id="status">${statusHtml(check)}</div>
        <div class="chip-actions">
          ${route.googleMapsUrl ? `<a class="chip-btn" href="${esc(route.googleMapsUrl)}" target="_blank" rel="noopener">${icon('external')} Google Maps</a>` : ''}
          <a class="chip-btn" href="#/strecke/${rid}/bearbeiten">${icon('edit')} Bearbeiten</a>
        </div>
      </div>
      <div class="rl-map">
        <div id="map" class="map map-route"></div>
        ${LEGEND}
      </div>
      <div class="rl-list">
        <div id="reports">${check ? reportsHtml(check) : ''}</div>
        <div id="sources">${check ? sourcesHtml(check) : ''}</div>
        <div id="history">${historyHtml(route, idx)}</div>
      </div>
    </div>`;

  const mapEl = document.getElementById('map');
  const map = makeMap(mapEl);
  const line = drawRoute(map, route.coords);
  map.fitBounds(line.getBounds(), { padding: [24, 24], animate: false });

  let drawn = null;
  let liveLayer = null;
  const active = { current: null };

  function drawCheck(c) {
    if (drawn) drawn.layer.remove();
    if (liveLayer) liveLayer.remove();
    drawn = null;
    liveLayer = null;
    active.current = null;
    if (!c) return;
    const all = [...c.sections.strecke, ...c.sections.auswirkung, ...c.sections.geplant, ...c.sections.nahe];
    // Wichtiges zuletzt zeichnen, damit es oben liegt
    const order = { info: 0, gelb: 1, rot: 2 };
    drawn = drawGroups(map, all.slice().sort((a, b) => (order[a.severity] ?? 0) - (order[b.severity] ?? 0)), { popupHtml });
    for (const [key, hit] of drawn.index) {
      hit.marker.on('click', () => {
        highlight(hit, active);
        markCard(key);
      });
    }
    if (c.live?.coords && c.live.deviation > 0.15) {
      liveLayer = L.polyline(latLngs(c.live.coords), { color: '#7c3aed', weight: 4, dashArray: '8 8' })
        .bindPopup('Heutige Route laut TomTom')
        .addTo(map);
    }
  }

  // Gruppen durchnummerieren, damit Karte und Liste sich finden
  function numberGroups(c) {
    if (!c) return;
    let n = 0;
    for (const k of ['strecke', 'auswirkung', 'geplant', 'nahe']) for (const g of c.sections[k]) g._i = n++;
  }

  function markCard(key) {
    document.querySelectorAll('.inc.is-active').forEach((el) => el.classList.remove('is-active'));
    const card = [...document.querySelectorAll('.inc')].find((el) => el.dataset.key === key);
    card?.classList.add('is-active');
    return card;
  }

  // Meldung in der Liste antippen → Karte springt dorthin
  document.getElementById('reports').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-focus]');
    if (!btn || !drawn) return;
    const card = btn.closest('.inc');
    const hit = drawn.index.get(card.dataset.key);
    if (!hit) return;
    markCard(card.dataset.key);
    // Nur scrollen, wenn die Karte gerade kaum zu sehen ist
    const r = mapEl.getBoundingClientRect();
    const top = document.querySelector('.topbar')?.offsetHeight || 0;
    const visible = Math.max(0, Math.min(r.bottom, window.innerHeight) - Math.max(r.top, top));
    if (visible < r.height * 0.7) {
      mapEl.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
    }
    focusOn(map, hit, active);
  });

  // In der Karte „Details ansehen“ → zurück zur Meldung in der Liste
  map.on('popupopen', (e) => {
    const b = e.popup.getElement()?.querySelector('[data-goto]');
    if (!b) return;
    b.addEventListener('click', () => {
      const card = document.querySelector(`.inc[data-idx="${CSS.escape(b.dataset.goto)}"]`);
      if (!card) return;
      markCard(card.dataset.key);
      card.querySelector('details').open = true;
      card.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
      map.closePopup();
    });
  });

  numberGroups(check);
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
        numberGroups(c);
        document.getElementById('status').innerHTML = statusHtml(c);
        document.getElementById('reports').innerHTML = reportsHtml(c);
        document.getElementById('sources').innerHTML = sourcesHtml(c);
        document.getElementById('history').innerHTML = historyHtml(route, 0);
        drawCheck(c);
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
          ${s.infoUrl ? `<a class="src-link" href="${esc(s.infoUrl)}" target="_blank" rel="noopener">Zur Quelle ${icon('external')}</a>` : ''}</div>`
        )
        .join('')}
      <div class="card small">Karten: © OpenStreetMap-Mitwirkende, © CARTO, Satellit und Verkehr © TomTom. Routen: © TomTom.</div>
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
      <p class="hint">Für Adresssuche, Routen, Live-Verkehr und Satellitenkarte. Der Schlüssel bleibt <b>nur in diesem Browser</b> – nicht im Code, nicht auf GitHub.</p>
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
