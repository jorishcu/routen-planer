// Oberfläche des Pendel-Checks (ohne Framework, damit sie leicht zu verstehen bleibt).
// Alles läuft im Browser: Strecken und Checks werden auf diesem Gerät gespeichert.
/* global L */
import { createService } from './core/service.js';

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

function fmtRelative(iso) {
  if (!iso) return '';
  const diff = (Date.now() - Date.parse(iso)) / 60000;
  if (diff < 1) return 'gerade eben';
  if (diff < 60) return `vor ${Math.round(diff)} min`;
  if (diff < 24 * 60) return `vor ${Math.round(diff / 60)} h`;
  return fmtDate(iso);
}

const fmtMin = (s) => (s === null || s === undefined ? '–' : `${Math.round(s / 60)} min`);
const fmtKm = (m) => (m === null || m === undefined ? '–' : m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);

function clearMaps() {
  for (const m of currentMaps) {
    try {
      m.stop();
      m.remove();
    } catch {
      /* Karte war schon entfernt */
    }
  }
  currentMaps = [];
}

function makeMap(el) {
  const map = L.map(el, { scrollWheelZoom: false, zoomAnimation: false, fadeAnimation: false });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-Mitwirkende',
  }).addTo(map);
  map.setView([53.55, 10.0], 10);
  currentMaps.push(map);
  return map;
}

const latLngs = (coords) => coords.map((c) => [c[1], c[0]]);

const SEVERITY_COLOR = { rot: '#c62828', gelb: '#f0a020', info: '#546e7a' };

function drawGroups(map, groups) {
  const layer = L.featureGroup();
  for (const g of groups) {
    if (!g.geometry) continue;
    const color = SEVERITY_COLOR[g.severity] || SEVERITY_COLOR.info;
    L.geoJSON(g.geometry, {
      style: { color, weight: 6, opacity: 0.85 },
      pointToLayer: (_, latlng) => L.circleMarker(latlng, { radius: 8, color: '#fff', weight: 2, fillColor: color, fillOpacity: 1 }),
    })
      .bindPopup(`<b>${esc(g.categoryLabel)}</b><br>${esc(g.title)}`)
      .addTo(layer);
  }
  layer.addTo(map);
  return layer;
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
  div.className = 'error';
  div.textContent = err.message || String(err);
  where.prepend(div);
  setTimeout(() => div.remove(), 15000);
}

// ---------- Seiten ----------

async function pageList() {
  app.innerHTML = '<p class="muted">Lade Strecken …</p>';
  const routes = svc.listRoutes();
  if (!routes.length) {
    app.innerHTML = `
      <div class="empty card">
        <p>Noch keine Strecke angelegt.</p>
        <a class="btn" href="#/neu">Erste Strecke anlegen</a>
      </div>`;
    return;
  }
  app.innerHTML = `
    <h1>Meine Strecken</h1>
    ${routes
      .map((r) => {
        const lc = r.lastCheck;
        const from = r.waypoints[0]?.label || '';
        const to = r.waypoints[r.waypoints.length - 1]?.label || '';
        return `
        <a class="card route-card" href="#/strecke/${encodeURIComponent(r.id)}">
          <span class="dot ${lc ? esc(lc.level) : 'none'}" aria-hidden="true"></span>
          <span>
            <h3>${esc(r.name)}</h3>
            <span class="muted small">${esc(from)} → ${esc(to)} · ${fmtKm(r.lengthM)}, ca. ${fmtMin(r.travelTimeS)}</span><br>
            <span class="small">${lc ? `${esc(lc.headline)} <span class="muted">(${fmtRelative(lc.checkedAt)})</span>` : '<span class="muted">Noch nicht geprüft</span>'}</span>
          </span>
        </a>`;
      })
      .join('')}`;
}

// --- Strecke anlegen / bearbeiten ---

async function pageEditor(id) {
  let route = null;
  if (id) route = svc.getRoute(id);
  const state = {
    name: route?.name || '',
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

  app.innerHTML = `
    <h1>${route ? 'Strecke bearbeiten' : 'Neue Strecke'}</h1>
    ${config.tomtom ? '' : '<div class="error">Es ist noch kein TomTom-Schlüssel eingetragen. Ohne ihn können keine Adressen gesucht und keine Routen berechnet werden. <a href="#/einstellungen">Zu den Einstellungen</a></div>'}
    <div class="card">
      <label for="name">Name der Strecke</label>
      <input id="name" type="text" maxlength="80" placeholder="z. B. Arbeitsweg morgens" value="${esc(state.name)}">
      <label>Start, Zwischenziele und Ziel</label>
      <p class="muted small">Adresse eintippen und aus der Liste wählen – oder ein Feld anklicken und dann auf die Karte tippen.
      Mit Zwischenzielen legst du fest, über welche Straßen du wirklich fährst.</p>
      <div id="wps"></div>
      <div class="btn-row">
        <button class="btn btn-secondary btn-small" id="add-via" type="button">+ Zwischenziel</button>
        <button class="btn btn-secondary btn-small" id="reverse" type="button">⇅ Richtung umdrehen (Rückweg)</button>
      </div>
      <label for="corridor">Wie weit neben der Strecke sollen Meldungen angezeigt werden?</label>
      <select id="corridor">
        ${[100, 200, 300, 500, 1000]
          .map((v) => `<option value="${v}" ${v === state.corridorM ? 'selected' : ''}>${v} m</option>`)
          .join('')}
      </select>
    </div>
    <div id="map" class="map"></div>
    <div id="preview-info"></div>
    <div class="btn-row">
      <button class="btn btn-secondary" id="calc" type="button">Route berechnen</button>
      <button class="btn" id="save" type="button">Speichern</button>
      <a class="btn btn-secondary" href="${route ? `#/strecke/${encodeURIComponent(route.id)}` : '#/'}">Abbrechen</a>
    </div>`;

  const map = makeMap(document.getElementById('map'));
  let routeLayer = null;
  let markers = [];

  function drawState() {
    for (const m of markers) m.remove();
    markers = state.waypoints
      .map((w, i) => {
        if (!w.position) return null;
        const tag = i === 0 ? 'S' : i === state.waypoints.length - 1 ? 'Z' : String(i);
        return L.marker([w.position[1], w.position[0]], {
          icon: L.divIcon({ className: '', html: `<div class="wp-tag" style="width:28px;height:28px;border-radius:50%;background:#1f4e79;color:#fff;display:grid;place-items:center;font-weight:700;border:2px solid #fff">${tag}</div>`, iconSize: [28, 28], iconAnchor: [14, 14] }),
        }).addTo(map);
      })
      .filter(Boolean);
    if (routeLayer) routeLayer.remove();
    routeLayer = null;
    if (state.preview?.coords?.length) {
      routeLayer = L.polyline(latLngs(state.preview.coords), { color: '#2f6fab', weight: 6, opacity: 0.85 }).addTo(map);
      map.fitBounds(routeLayer.getBounds(), { padding: [20, 20], animate: false });
    } else if (markers.length) {
      map.fitBounds(L.featureGroup(markers).getBounds(), { padding: [40, 40], maxZoom: 15, animate: false });
    }
    const info = document.getElementById('preview-info');
    info.innerHTML = state.preview
      ? `<div class="card"><b>${fmtKm(state.preview.lengthM)}</b>, ca. <b>${fmtMin(state.preview.travelTimeS)}</b> ohne Verkehr<br>
         <span class="muted small">Über: ${esc((state.preview.streets || []).join(' → ') || '–')}</span></div>`
      : '';
  }

  function renderWaypoints() {
    const box = document.getElementById('wps');
    box.innerHTML = state.waypoints
      .map((w, i) => {
        const last = i === state.waypoints.length - 1;
        const tag = i === 0 ? 'S' : last ? 'Z' : String(i);
        const ph = i === 0 ? 'Start' : last ? 'Ziel' : `Zwischenziel ${i}`;
        const removable = i > 0 && !last;
        return `
        <div class="wp-row ${state.active === i ? 'active' : ''}" data-i="${i}">
          <span class="wp-tag">${tag}</span>
          <input type="search" autocomplete="off" placeholder="${ph}" value="${esc(w.query)}" aria-label="${ph}">
          ${removable ? `<button class="icon-btn" type="button" data-remove="${i}" title="Entfernen">✕</button>` : ''}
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
            ? results.map((r, k) => `<li tabindex="0" data-k="${k}">${esc(r.label)}</li>`).join('')
            : '<li class="muted">Nichts gefunden</li>';
          list.hidden = false;
          list.querySelectorAll('li[data-k]').forEach((li) => {
            const pick = () => {
              const r = results[Number(li.dataset.k)];
              state.waypoints[i] = { label: r.label, position: r.position, query: r.label };
              state.preview = null;
              list.hidden = true;
              renderWaypoints();
              drawState();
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
      state.preview = null;
      renderWaypoints();
      drawState();
    });
  }

  map.on('click', (e) => {
    const i = state.active;
    const pos = [Number(e.latlng.lng.toFixed(6)), Number(e.latlng.lat.toFixed(6))];
    const label = `Punkt auf Karte (${pos[1].toFixed(5)}, ${pos[0].toFixed(5)})`;
    state.waypoints[i] = { label, position: pos, query: label };
    state.preview = null;
    // nächstes leeres Feld aktivieren
    const nextEmpty = state.waypoints.findIndex((w) => !w.position);
    if (nextEmpty >= 0) state.active = nextEmpty;
    renderWaypoints();
    drawState();
  });

  document.getElementById('add-via').addEventListener('click', () => {
    if (state.waypoints.length >= 10) return;
    state.waypoints.splice(state.waypoints.length - 1, 0, { label: '', position: null, query: '' });
    state.active = state.waypoints.length - 2;
    state.preview = null;
    renderWaypoints();
    drawState();
  });
  document.getElementById('reverse').addEventListener('click', () => {
    state.waypoints.reverse();
    state.preview = null;
    const nameInput = document.getElementById('name');
    if (nameInput.value && !/rückweg/i.test(nameInput.value)) nameInput.value = `${nameInput.value} (Rückweg)`;
    renderWaypoints();
    drawState();
  });

  function collect() {
    state.name = document.getElementById('name').value.trim();
    state.corridorM = Number(document.getElementById('corridor').value);
    const missing = state.waypoints.findIndex((w) => !w.position);
    if (missing >= 0) throw new Error(missing === 0 ? 'Bitte einen Start wählen.' : missing === state.waypoints.length - 1 ? 'Bitte ein Ziel wählen.' : `Bitte Zwischenziel ${missing} wählen oder entfernen.`);
    return state.waypoints.map((w) => ({ label: w.label, position: w.position }));
  }

  document.getElementById('calc').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    try {
      const waypoints = collect();
      setLoading(btn, true, 'Berechne …');
      state.preview = await svc.previewRoute(waypoints);
      drawState();
    } catch (err) {
      showError(app, err);
    } finally {
      setLoading(btn, false);
    }
  });

  document.getElementById('save').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    try {
      const waypoints = collect();
      if (!state.name) throw new Error('Bitte einen Namen für die Strecke eingeben.');
      setLoading(btn, true, 'Speichere …');
      const body = { name: state.name, corridorM: state.corridorM, waypoints };
      const saved = route
        ? await svc.updateRoute(route.id, body)
        : await svc.createRoute(body);
      location.hash = `#/strecke/${encodeURIComponent(saved.id)}`;
    } catch (err) {
      showError(app, err);
      setLoading(btn, false);
    }
  });

  renderWaypoints();
  drawState();
}

// --- Strecke ansehen und prüfen ---

const RELATION_TEXT = {
  strecke: 'auf deiner Strecke',
  strasse: 'auf einer Straße deiner Strecke (genaue Lage unsicher)',
  umleitung: 'Umleitung über deine Strecke',
  kreuzt: 'kreuzt deine Strecke',
  nahe: 'neben der Strecke',
};

const STATUS_TEXT = { ok: 'OK', fehler: 'Ausgefallen', veraltet: 'Veraltet?', uebersprungen: 'Nicht zuständig' };

function groupHtml(g) {
  let where = RELATION_TEXT[g.relation] || '';
  if (g.relation === 'nahe' || g.relation === 'umleitung' || g.relation === 'strasse') where += ` · ${fmtKm(g.distanceM)} entfernt`;
  if (g.alongM !== null && g.alongM !== undefined) where += ` · nach ${fmtKm(g.alongM)}`;
  const when =
    g.timing === 'geplant'
      ? `Geplant ab ${fmtDate(g.start)}${g.end ? ` bis ${fmtDate(g.end)}` : ''}`
      : `${g.start ? `Seit ${fmtDate(g.start, false)}` : 'Aktuell'}${g.end ? ` · bis ${fmtDate(g.end)}` : ''}`;
  const srcNames = [...new Set(g.items.map((i) => i.sourceLabel))];
  return `
  <div class="card inc ${esc(g.severity)}">
    <div class="head">
      <h3>${esc(g.title)}</h3>
      <span class="chip ${esc(g.category)}">${esc(g.categoryLabel)}</span>
    </div>
    <div class="meta">${esc(where)}</div>
    <div class="meta">${esc(when)}${g.delaySeconds ? ` · Verzögerung ca. ${fmtMin(g.delaySeconds)}` : ''}</div>
    <div class="meta">Quelle${srcNames.length > 1 ? 'n' : ''}: <b>${esc(srcNames.join(', '))}</b></div>
    ${g.notes.length ? `<ul class="notes">${g.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
    ${g.conflicts.map((c) => `<div class="conflict">⚠ ${esc(c)}</div>`).join('')}
    <details>
      <summary>Details je Quelle</summary>
      ${g.items
        .map(
          (i) => `
        <div class="src-item">
          <b>${esc(i.sourceLabel)}</b> – ${esc(i.categoryLabel)}<br>
          ${esc(i.title)}
          ${i.description ? `<div>${esc(i.description)}</div>` : ''}
          ${i.longText ? `<div class="muted small">${esc(i.longText)}</div>` : ''}
          <dl>
            ${i.start ? `<dt>Beginn</dt><dd>${fmtDate(i.start)}</dd>` : ''}
            ${i.end ? `<dt>Ende</dt><dd>${fmtDate(i.end)}</dd>` : ''}
            <dt>Stand der Meldung</dt><dd>${i.updated ? fmtDate(i.updated) : 'nicht angegeben'}</dd>
            ${Object.entries(i.details || {}).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}
          </dl>
          ${/^https?:\/\//i.test(i.link || '') ? `<a href="${esc(i.link)}" target="_blank" rel="noopener noreferrer">Weitere Infos der Quelle</a>` : ''}
        </div>`
        )
        .join('')}
    </details>
  </div>`;
}

function sectionHtml(title, list, emptyText) {
  return `<h2>${esc(title)} (${list.length})</h2>${list.length ? list.map(groupHtml).join('') : `<p class="muted">${esc(emptyText)}</p>`}`;
}

function resultHtml(c) {
  const v = c.verdict;
  const live = c.live;
  return `
    <div class="verdict ${esc(v.level)}">
      <h2>${esc(v.headline)}</h2>
      <div class="small">Geprüft am ${fmtDate(c.checkedAt)} (${fmtRelative(c.checkedAt)})</div>
      ${v.reasons.length ? `<ul>${v.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
    </div>
    ${
      live
        ? `<div class="live">
        <div>Fahrzeit jetzt<b>${fmtMin(live.travelTimeS)}</b></div>
        <div>Verzögerung<b>${fmtMin(live.trafficDelayS)}</b></div>
        <div>Normal (ohne Verkehr)<b>${fmtMin(live.noTrafficTimeS)}</b></div>
        <div>Route laut TomTom<b>${live.deviation === null ? '–' : live.deviation > 0.15 ? 'weicht ab' : 'wie gewohnt'}</b></div>
      </div>`
        : '<p class="muted small">Keine Live-Fahrzeit (TomTom nicht verfügbar).</p>'
    }
    ${
      c.contradictions.length
        ? `<div class="contradictions"><b>Widersprüche zwischen den Quellen</b><ul>${c.contradictions.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`
        : ''
    }
    ${sectionHtml('Auf deiner Strecke', c.sections.strecke, 'Keine Meldungen direkt auf der Strecke.')}
    ${c.sections.auswirkung.length ? sectionHtml('Kann deine Strecke beeinflussen', c.sections.auswirkung, '') : ''}
    ${sectionHtml(`Geplant (nächste ${c.lookaheadDays} Tage)`, c.sections.geplant, 'Keine geplanten Maßnahmen gefunden.')}
    ${sectionHtml(`In der Nähe (bis ${c.corridorM} m)`, c.sections.nahe, 'Nichts in der Nähe.')}
    <h2>Abgefragte Quellen</h2>
    <div class="table-wrap"><table>
      <thead><tr><th>Quelle</th><th>Status</th></tr></thead>
      <tbody>
        ${c.sources
          .map((s) => {
            const stand = s.dataUpdated ? `Stand ${fmtDate(s.dataUpdated)}` : s.fetchedAt ? `abgerufen ${fmtDate(s.fetchedAt)}` : '';
            const hits = s.status === 'ok' || s.status === 'veraltet' ? `${s.relevant ?? 0} von ${s.count ?? 0} Meldungen passen` : '';
            return `<tr>
          <td>${esc(s.label)}</td>
          <td><span class="status ${esc(s.status)}">${esc(STATUS_TEXT[s.status] || s.status)}</span>
            <div class="small muted">${esc([stand, hits].filter(Boolean).join(' · '))}</div>
            ${s.message ? `<div class="small">${esc(s.message)}</div>` : ''}</td>
        </tr>`;
          })
          .join('')}
      </tbody>
    </table></div>
    <p class="muted small">„x von y Meldungen passen“: y Meldungen hat die Quelle im Umkreis geliefert, x davon betreffen deine Strecke oder liegen nah dran.</p>`;
}

async function pageRoute(id, checkIndex = null) {
  app.innerHTML = '<p class="muted">Lade Strecke …</p>';
  const route = svc.getRoute(id);
  const check = svc.listChecks(id)[checkIndex ?? 0] || null;
  const from = route.waypoints[0]?.label || '';
  const to = route.waypoints[route.waypoints.length - 1]?.label || '';
  const vias = route.waypoints.slice(1, -1).map((w) => w.label);

  app.innerHTML = `
    <h1>${esc(route.name)}</h1>
    <p class="muted">${esc(from)} → ${vias.length ? `${esc(vias.join(' → '))} → ` : ''}${esc(to)}<br>
      ${fmtKm(route.lengthM)}, ca. ${fmtMin(route.travelTimeS)} ohne Verkehr · über ${esc((route.streets || []).join(', ') || '–')}</p>
    <div class="btn-row">
      <button class="btn" id="run" type="button">Jetzt prüfen</button>
      ${route.googleMapsUrl ? `<a class="btn btn-secondary" href="${esc(route.googleMapsUrl)}" target="_blank" rel="noopener">In Google Maps öffnen</a>` : ''}
      <a class="btn btn-secondary" href="#/strecke/${encodeURIComponent(route.id)}/bearbeiten">Bearbeiten</a>
      <button class="btn btn-danger" id="del" type="button">Löschen</button>
    </div>
    <div id="map" class="map"></div>
    <div id="result">${
      check
        ? (checkIndex !== null ? `<p><a href="#/strecke/${encodeURIComponent(route.id)}">← zum neuesten Check</a></p>` : '') + resultHtml(check)
        : '<div class="card empty">Noch kein Check für diese Strecke. Tippe auf „Jetzt prüfen“.</div>'
    }</div>
    <h2>Letzte Checks</h2>
    <div id="history" class="muted small">Lade …</div>`;

  const map = makeMap(document.getElementById('map'));
  const line = L.polyline(latLngs(route.coords), { color: '#2f6fab', weight: 6, opacity: 0.8 }).addTo(map);
  map.fitBounds(line.getBounds(), { padding: [20, 20], animate: false });
  let incLayer = null;
  let liveLayer = null;
  function drawCheck(c) {
    if (incLayer) incLayer.remove();
    if (liveLayer) liveLayer.remove();
    if (!c) return;
    const all = [...c.sections.strecke, ...c.sections.auswirkung, ...c.sections.geplant, ...c.sections.nahe];
    incLayer = drawGroups(map, all);
    if (c.live?.coords) {
      liveLayer = L.polyline(latLngs(c.live.coords), { color: '#6a1b9a', weight: 4, dashArray: '8 8' })
        .bindPopup('Heutige Route laut TomTom')
        .addTo(map);
    }
  }
  drawCheck(check);

  document.getElementById('run').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    setLoading(btn, true, 'Frage Quellen ab …');
    try {
      const c = await svc.checkRoute(route.id);
      const resultEl = document.getElementById('result');
      if (!resultEl || !btn.isConnected) return; // Seite wurde inzwischen gewechselt
      if (checkIndex !== null) {
        location.hash = `#/strecke/${encodeURIComponent(route.id)}`;
        return;
      }
      resultEl.innerHTML = resultHtml(c);
      drawCheck(c);
      loadHistory();
    } catch (err) {
      showError(document.getElementById('result'), err);
    } finally {
      setLoading(btn, false);
    }
  });

  document.getElementById('del').addEventListener('click', async () => {
    if (!confirm(`Strecke „${route.name}“ wirklich löschen?`)) return;
    svc.deleteRoute(route.id);
    location.hash = '#/';
  });

  async function loadHistory() {
    const list = svc.listChecks(route.id).map((c) => ({
      checkedAt: c.checkedAt,
      level: c.verdict.level,
      headline: c.verdict.headline,
      delayS: c.live?.trafficDelayS ?? null,
    }));
    const el = document.getElementById('history');
    el.innerHTML = list.length
      ? `<ul class="history">${list
          .map(
            (h, i) =>
              `<li><span class="dot ${esc(h.level)}" style="display:inline-block;width:10px;height:10px"></span>
               <a href="#/strecke/${encodeURIComponent(route.id)}/check/${i}">${fmtDate(h.checkedAt)}</a> – ${esc(h.headline)}${h.delayS ? `, ${fmtMin(h.delayS)} Verzögerung` : ''}</li>`
          )
          .join('')}</ul>`
      : 'Noch keine.';
  }
  loadHistory();
}

async function pageSources() {
  app.innerHTML = `
    <h1>Quellen &amp; Lizenzen</h1>
    <p>Der Pendel-Check fragt diese Quellen ab. Jede Meldung zeigt, woher sie stammt und wie aktuell sie ist.</p>
    ${config.sources
      .map(
        (s) => `<div class="card"><h3>${esc(s.label)}</h3>
        <div class="small">${esc(s.provider)}</div>
        <div class="small muted">Lizenz/Nennung: ${esc(s.license)}</div>
        ${s.infoUrl ? `<a class="small" href="${esc(s.infoUrl)}" target="_blank" rel="noopener">Informationen zur Quelle</a>` : ''}</div>`
      )
      .join('')}
    <div class="card small">Kartengrundlage: © OpenStreetMap-Mitwirkende. Routen: © TomTom.</div>`;
}

function pageSettings() {
  const settings = svc.getSettings();
  app.innerHTML = `
    <h1>Einstellungen</h1>
    <div class="card">
      <h3>TomTom-Schlüssel</h3>
      <p class="small">Damit funktionieren Adresssuche, Routen und Live-Verkehr. Der Schlüssel wird <b>nur in diesem Browser
      auf diesem Gerät</b> gespeichert, nicht im Code und nicht auf GitHub.</p>
      <ol class="small">
        <li>Auf <a href="https://developer.tomtom.com" target="_blank" rel="noopener">developer.tomtom.com</a> kostenlos registrieren.</li>
        <li>Im Dashboard unter „Keys“ den angelegten Schlüssel kopieren.</li>
        <li>Empfohlen: beim Schlüssel unter „Domain whitelist“ die Adresse dieser Seite eintragen
          (<code>${esc(location.host || 'deine Adresse')}</code>). Dann kann niemand den Schlüssel auf anderen Seiten nutzen.</li>
        <li>Hier einfügen und speichern.</li>
      </ol>
      <label for="ttkey">Schlüssel</label>
      <input id="ttkey" type="password" autocomplete="off" spellcheck="false" placeholder="z. B. AbCdEf123…" value="${esc(settings.tomtomKey || '')}">
      <div class="btn-row">
        <button class="btn" id="savekey" type="button">Speichern</button>
        <button class="btn btn-secondary" id="showkey" type="button">Anzeigen</button>
        ${settings.tomtomKey ? '<button class="btn btn-danger" id="delkey" type="button">Entfernen</button>' : ''}
      </div>
      <div id="keymsg" class="small"></div>
    </div>
    <div class="card">
      <h3>Daten sichern</h3>
      <p class="small">Strecken und Checks liegen nur in diesem Browser. Mit einer Sicherungsdatei kannst du sie auf ein
      anderes Gerät übertragen oder aufbewahren.</p>
      ${svc.persistent ? '' : '<div class="error">Dieser Browser erlaubt kein dauerhaftes Speichern (z. B. privater Modus). Alles geht beim Schließen verloren.</div>'}
      <div class="btn-row">
        <button class="btn btn-secondary" id="export" type="button">Sicherung herunterladen</button>
        <label class="btn btn-secondary" style="margin:0">Sicherung einlesen<input id="import" type="file" accept="application/json,.json" hidden></label>
      </div>
      <div id="datamsg" class="small"></div>
    </div>`;

  const keyInput = document.getElementById('ttkey');
  const keyMsg = document.getElementById('keymsg');
  document.getElementById('showkey').addEventListener('click', (e) => {
    keyInput.type = keyInput.type === 'password' ? 'text' : 'password';
    e.currentTarget.textContent = keyInput.type === 'password' ? 'Anzeigen' : 'Verbergen';
  });
  document.getElementById('savekey').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    try {
      svc.saveTomtomKey(keyInput.value);
      refreshConfig();
      if (!keyInput.value.trim()) {
        keyMsg.textContent = 'Schlüssel entfernt.';
        return;
      }
      setLoading(btn, true, 'Prüfe …');
      await svc.geocode('Hamburg Rathaus');
      keyMsg.innerHTML = '<span class="status ok">Gespeichert und geprüft – der Schlüssel funktioniert.</span>';
    } catch (err) {
      keyMsg.innerHTML = `<span class="status fehler">${esc(err.message)}</span>`;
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
      msg.innerHTML = `<span class="status ok">${n} Strecke(n) eingelesen.</span>`;
    } catch (err) {
      msg.innerHTML = `<span class="status fehler">${esc(err.message)}</span>`;
    }
  });
}

// ---------- Navigation ----------

async function router() {
  clearMaps();
  const hash = location.hash || '#/';
  const parts = hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  // Auf der Bearbeiten-Seite steht der Hinweis schon im Formular
  notice.hidden = config.tomtom || ['neu', 'einstellungen'].includes(parts[0]) || parts[2] === 'bearbeiten';
  try {
    if (parts[0] === 'neu') await pageEditor(null);
    else if (parts[0] === 'quellen') await pageSources();
    else if (parts[0] === 'einstellungen') await pageSettings();
    else if (parts[0] === 'strecke' && parts[2] === 'bearbeiten') await pageEditor(parts[1]);
    else if (parts[0] === 'strecke' && parts[2] === 'check') await pageRoute(parts[1], Number(parts[3]));
    else if (parts[0] === 'strecke' && parts[1]) await pageRoute(parts[1]);
    else await pageList();
  } catch (err) {
    app.innerHTML = '';
    showError(app, err);
  }
  window.scrollTo(0, 0);
}

function refreshConfig() {
  config = svc.config();
  notice.innerHTML = config.tomtom
    ? ''
    : 'Noch kein TomTom-Schlüssel eingetragen: ohne ihn gibt es keine Live-Verkehrsdaten und keine neuen Strecken. Die übrigen Quellen funktionieren. <a href="#/einstellungen">Schlüssel eintragen</a>';
}

function start() {
  refreshConfig();
  window.addEventListener('hashchange', router);
  router();
}

start();
