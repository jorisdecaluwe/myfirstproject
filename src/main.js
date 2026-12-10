import {
  CATEGORIES,
  LAUNCH_SITES,
  OBJECT_TYPES,
  OPS_STATUS,
  ORBITS,
  OWNERS,
  categoryById,
  loadCatalog,
} from './catalog.js';
import { createGlobe } from './globe.js?v=13';
import { findObjectPasses, findOverhead, findPasses } from './passes.js';

const canvas = document.querySelector('#scene');
const labels = document.querySelector('#labels');
const globe = createGlobe(canvas, labels);

const els = {
  loader: document.querySelector('#loader'),
  loaderMsg: document.querySelector('#loader-msg'),
  status: document.querySelector('#status'),
  search: document.querySelector('#search'),
  searchSelected: document.querySelector('#search-selected'),
  passSelected: document.querySelector('#pass-selected'),
  filterHits: document.querySelector('#filter-hits'),
  trackName: document.querySelector('#track-name'),
  trackObject: document.querySelector('#track-object'),
  categories: document.querySelector('#categories'),
  orbits: document.querySelector('#orbits'),
  list: document.querySelector('#list'),
  resultCount: document.querySelector('#result-count'),
  quick: document.querySelector('#quick'),
  detail: document.querySelector('#detail'),
  clock: document.querySelector('#clock'),
  range: document.querySelector('#range'),
  tooltip: document.querySelector('#tooltip'),
  pause: document.querySelector('#pause'),
  follow: document.querySelector('#follow'),
  passList: document.querySelector('#pass-list'),
  passCount: document.querySelector('#pass-count'),
  placeLat: document.querySelector('#place-lat'),
  placeLon: document.querySelector('#place-lon'),
  skyStatus: document.querySelector('#sky-status'),
  skyHours: document.querySelector('#sky-hours'),
  passQuery: document.querySelector('#pass-query'),
  passQueryStatus: document.querySelector('#pass-query-status'),
  placeFind: document.querySelector('#place-find'),
  placeStatus: document.querySelector('#place-status'),
  placeList: document.querySelector('#place-list'),
  placeTime: document.querySelector('#place-time'),
  placeAt: document.querySelector('#place-at'),
  placeAtStatus: document.querySelector('#place-at-status'),
  placeAtList: document.querySelector('#place-at-list'),
  visStatus: document.querySelector('#d-vis-status'),
  visList: document.querySelector('#d-vis-list'),
  notify: document.querySelector('#notify'),
  notifySummary: document.querySelector('#notify-summary'),
  notifyEmail: document.querySelector('#notify-email'),
  notifyPhone: document.querySelector('#notify-phone'),
  notifyMail: document.querySelector('#notify-mail'),
  notifySms: document.querySelector('#notify-sms'),
  notifySave: document.querySelector('#notify-save'),
  remindStatus: document.querySelector('#remind-status'),
  remindList: document.querySelector('#remind-list'),
};

const enabledCats = new Set(CATEGORIES.map((c) => c.id));
const enabledOrbits = new Set(ORBITS.map((o) => o.id));
const state = {
  sats: [],
  query: '',
  selected: null,
  hovered: null,
  sim: Date.now(),
  speed: 1,
  paused: false,
  revealed: false,
  catalogDone: false,
  satcatFor: null,
  place: null,
  alert: null,
};

const QUICK = [
  { label: 'ISS', test: (s) => s.norad === 25544 },
  { label: 'Tiangong', test: (s) => s.norad === 48274 },
  { label: 'Hubble', test: (s) => s.norad === 20580 },
  { label: 'GPS', test: (s) => /GPS|NAVSTAR/i.test(s.name) && s.category === 'navigation' },
];

function formatKm(value, digits = 0) {
  if (!Number.isFinite(value)) return '—';
  return `${value.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits })} km`;
}

function formatLatLon(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return '—';
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(2)}° ${ns}  ${Math.abs(lon).toFixed(2)}° ${ew}`;
}

function epochDate(iso) {
  if (!iso) return null;
  return new Date(iso.endsWith('Z') ? iso : `${iso}Z`);
}

function ageOf(iso) {
  const date = epochDate(iso);
  if (!date) return '—';
  const hours = (Date.now() - date.getTime()) / 36e5;
  if (hours < 48) return `${hours.toFixed(1)} hours ago`;
  return `${(hours / 24).toFixed(1)} days ago`;
}

function matches(sat) {
  if (!enabledCats.has(sat.category) || !enabledOrbits.has(sat.regime)) return false;
  if (!state.query) return true;
  const q = state.query.toLowerCase();
  return (
    sat.name.toLowerCase().includes(q) ||
    String(sat.norad).includes(q) ||
    sat.objectId.toLowerCase().includes(q)
  );
}

function applyVisibility() {
  for (const sat of state.sats) sat.visible = matches(sat);
}

function filtered() {
  const list = state.sats.filter((sat) => sat.visible);
  const q = state.query.toLowerCase();
  list.sort((a, b) => {
    if (q) {
      const as = a.name.toLowerCase().startsWith(q) || String(a.norad).startsWith(q) ? 0 : 1;
      const bs = b.name.toLowerCase().startsWith(q) || String(b.norad).startsWith(q) ? 0 : 1;
      if (as !== bs) return as - bs;
    }
    const ac = CATEGORIES.findIndex((c) => c.id === a.category);
    const bc = CATEGORIES.findIndex((c) => c.id === b.category);
    if (ac !== bc) return ac - bc;
    return a.name.localeCompare(b.name);
  });
  return list;
}

function renderChips() {
  const counts = Object.fromEntries(CATEGORIES.map((c) => [c.id, 0]));
  for (const sat of state.sats) counts[sat.category] = (counts[sat.category] || 0) + 1;
  els.categories.replaceChildren(
    ...CATEGORIES.map((cat) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(enabledCats.has(cat.id)));
      const swatch = document.createElement('i');
      swatch.style.background = cat.color;
      swatch.style.color = cat.color;
      const name = document.createElement('span');
      name.textContent = cat.label;
      const count = document.createElement('b');
      count.textContent = counts[cat.id] ? counts[cat.id].toLocaleString('en-US') : '0';
      button.append(swatch, name, count);
      button.addEventListener('click', (event) => {
        if (event.shiftKey) {
          enabledCats.clear();
          enabledCats.add(cat.id);
        } else if (enabledCats.has(cat.id)) enabledCats.delete(cat.id);
        else enabledCats.add(cat.id);
        renderChips();
        refreshList();
      });
      return button;
    }),
  );
}

function renderOrbits() {
  els.orbits.replaceChildren(
    ...ORBITS.map((orbit) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(enabledOrbits.has(orbit.id)));
      button.innerHTML = `${orbit.label}<small>${orbit.hint}</small>`;
      button.addEventListener('click', () => {
        if (enabledOrbits.has(orbit.id)) enabledOrbits.delete(orbit.id);
        else enabledOrbits.add(orbit.id);
        renderOrbits();
        refreshList();
      });
      return button;
    }),
  );
}

function renderQuick() {
  els.quick.replaceChildren(
    ...QUICK.map((item) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = item.label;
      button.addEventListener('click', () => {
        const sat = state.sats.find(item.test);
        if (!sat) return;
        enabledCats.add(sat.category);
        enabledOrbits.add(sat.regime);
        renderChips();
        renderOrbits();
        select(sat, true);
      });
      return button;
    }),
  );
}

function refreshList() {
  applyVisibility();
  const list = filtered();
  const shown = list.slice(0, 80);
  els.resultCount.textContent = `${list.length.toLocaleString('en-US')} / ${state.sats.length.toLocaleString('en-US')}`;
  if (!shown.length) {
    els.list.replaceChildren(Object.assign(document.createElement('p'), { className: 'empty', textContent: 'Nothing matches these filters.' }));
    renderFilterHits();
    syncTrackBar();
    return;
  }
  const nodes = shown.map((sat) => {
    const row = document.createElement('div');
    row.className = 'list-row';
    const button = document.createElement('button');
    button.type = 'button';
    if (state.selected?.norad === sat.norad) button.setAttribute('aria-current', 'true');
    const swatch = document.createElement('i');
    swatch.style.background = sat.color;
    const name = document.createElement('strong');
    name.textContent = sat.name;
    const meta = document.createElement('span');
    const cat = categoryById(sat.category);
    meta.textContent = `${cat?.label ?? sat.category} · ${sat.regime.toUpperCase()} · ${Math.round(sat.perigee).toLocaleString('en-US')}–${Math.round(sat.apogee).toLocaleString('en-US')} km`;
    button.append(swatch, name, meta);
    button.addEventListener('click', () => select(sat, true));
    const track = document.createElement('button');
    track.type = 'button';
    const tracking = state.selected?.norad === sat.norad && globe.isFollowing();
    track.textContent = tracking ? 'Following' : 'Follow';
    track.setAttribute('aria-pressed', String(tracking));
    track.addEventListener('click', () => {
      if (tracking) {
        globe.setFollow(false);
        syncFollowButton();
        refreshList();
        return;
      }
      goTo(sat, true);
    });
    row.append(button, track);
    return row;
  });
  if (list.length > shown.length) {
    const more = document.createElement('p');
    more.className = 'empty';
    more.textContent = `Showing ${shown.length} of ${list.length.toLocaleString('en-US')}. Search to narrow the list.`;
    nodes.push(more);
  }
  els.list.replaceChildren(...nodes);
  renderFilterHits();
}

function setRealtime() {
  state.sim = Date.now();
  state.speed = 1;
  state.paused = false;
  els.pause.setAttribute('aria-pressed', 'false');
  els.pause.textContent = 'Pause';
  for (const node of document.querySelectorAll('#speeds button')) {
    node.setAttribute('aria-pressed', String(node.dataset.speed === '1'));
  }
}

function goTo(sat, live) {
  if (live) setRealtime();
  select(sat, true);
  if (live) {
    globe.setFollow(true);
    syncFollowButton();
    revealTrackedView();
    refreshList();
  }
}

function queryMatch(sat, q) {
  return sat.name.toLowerCase().includes(q) || String(sat.norad).includes(q) || sat.objectId.toLowerCase().includes(q);
}

function searchCatalog() {
  const q = state.query.toLowerCase();
  const list = state.sats.filter((sat) => queryMatch(sat, q));
  list.sort((a, b) => {
    const as = a.name.toLowerCase().startsWith(q) || String(a.norad).startsWith(q) ? 0 : 1;
    const bs = b.name.toLowerCase().startsWith(q) || String(b.norad).startsWith(q) ? 0 : 1;
    if (as !== bs) return as - bs;
    return a.name.localeCompare(b.name);
  });
  return list;
}

function ensureDrawn(sat) {
  enabledCats.add(sat.category);
  enabledOrbits.add(sat.regime);
  renderChips();
  renderOrbits();
}

function renderFilterHits() {
  const box = els.filterHits;
  if (!box) return;
  if (!state.query) {
    box.hidden = true;
    box.replaceChildren();
    return;
  }
  const found = searchCatalog();
  const list = found.slice(0, 6);
  box.hidden = false;
  if (!list.length) {
    box.replaceChildren(Object.assign(document.createElement('p'), { className: 'empty', textContent: 'Nothing matches.' }));
    return;
  }
  const total = found.length;
  const rows = list.map((sat) => {
    const row = document.createElement('div');
    row.className = 'hit-row';
    const name = document.createElement('button');
    name.type = 'button';
    name.className = 'hit-name';
    name.textContent = sat.name;
    if (state.selected?.norad === sat.norad) name.setAttribute('aria-current', 'true');
    name.addEventListener('click', () => {
      ensureDrawn(sat);
      goTo(sat, false);
    });
    const go = document.createElement('button');
    go.type = 'button';
    go.textContent = 'Go';
    go.addEventListener('click', () => {
      ensureDrawn(sat);
      goTo(sat, false);
    });
    const track = document.createElement('button');
    track.type = 'button';
    const tracking = state.selected?.norad === sat.norad && globe.isFollowing();
    track.textContent = tracking ? 'Following' : 'Follow';
    track.setAttribute('aria-pressed', String(tracking));
    track.addEventListener('click', () => {
      if (tracking) {
        globe.setFollow(false);
        syncFollowButton();
        refreshList();
        return;
      }
      ensureDrawn(sat);
      goTo(sat, true);
    });
    row.append(name, go, track);
    return row;
  });
  if (total > list.length) {
    const more = document.createElement('p');
    more.className = 'empty';
    more.textContent = `Showing ${list.length} of ${total.toLocaleString('en-US')}. Keep typing to narrow it.`;
    rows.push(more);
  }
  box.replaceChildren(...rows);
}

function drawSchematic(sat) {
  const svg = document.querySelector('#schematic');
  const re = 6378;
  const ra = Math.max(re + sat.apogee, re + 160);
  const rp = Math.max(re + sat.perigee, re * 0.2);
  const fit = 78 / ra;
  const earth = re * fit;
  const apo = ra * fit;
  const peri = rp * fit;
  const cx = 78;
  const cy = 64;
  const rx = (apo + peri) / 2;
  const ox = cx + (apo - peri) / 2;
  svg.replaceChildren();
  const ns = 'http://www.w3.org/2000/svg';
  const el = (name, attrs) => {
    const node = document.createElementNS(ns, name);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
  };
  svg.append(
    el('ellipse', { cx: ox, cy, rx, ry: rx * Math.cos((sat.incl * Math.PI) / 180) * 0.35 + rx * 0.15, fill: 'none', stroke: '#e4c27a', 'stroke-width': '1.2' }),
    el('circle', { cx, cy, r: earth, fill: '#16304a', stroke: '#8eb7e6', 'stroke-width': '1' }),
    el('circle', { cx: ox + rx, cy, r: '3.2', fill: '#f4f0e8' }),
    el('text', { x: '8', y: '18', fill: '#a39c91', 'font-size': '11', 'font-family': 'Courier New, Courier, monospace' }),
  );
  svg.lastChild.textContent = `${sat.regime.toUpperCase()} · inclination ${sat.incl.toFixed(1)}°`;
}

function fillSheet(host, rows) {
  host.replaceChildren(
    ...rows.map(([term, value]) => {
      const row = document.createElement('div');
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = term;
      dd.textContent = value;
      row.append(dt, dd);
      return row;
    }),
  );
}

const REGIME_NAME = {
  leo: 'low Earth orbit',
  meo: 'medium Earth orbit',
  geo: 'geosynchronous orbit',
  heo: 'a highly elliptical orbit',
};

function renderDetail(live) {
  const sat = state.selected;
  if (!sat) {
    els.detail.hidden = true;
    return;
  }
  els.detail.hidden = false;
  const cat = categoryById(sat.category);
  document.querySelector('#d-cat').textContent = cat?.label ?? sat.category;
  document.querySelector('#d-name').textContent = sat.name;
  document.querySelector('#d-id').textContent = `NORAD ${sat.norad} · ${sat.objectId || 'no designator'}`;
  document.querySelector('#d-more').href = `https://www.n2yo.com/satellite/?s=${sat.norad}`;
  document.querySelector('#d-summary').textContent = `${cat?.label ?? 'Object'} in ${REGIME_NAME[sat.regime] ?? sat.regime}. The position on the globe is an SGP4 propagation of the CelesTrak element set from ${ageOf(sat.epoch)}.`;
  fillSheet(document.querySelector('#d-metrics'), [
    ['Altitude', live ? formatKm(live.alt, 0) : '…'],
    ['Speed', live ? `${live.speed.toFixed(2)} km/s` : '…'],
    ['Ground track', live ? formatLatLon(live.lat, live.lon) : '…'],
    ['Period', `${sat.periodMin.toFixed(1)} min`],
  ]);
  fillSheet(document.querySelector('#d-elements'), [
    ['Apogee', formatKm(sat.apogee, 0)],
    ['Perigee', formatKm(sat.perigee, 0)],
    ['Inclination', `${sat.incl.toFixed(2)}°`],
    ['Eccentricity', sat.ecc.toFixed(6)],
    ['Semi-major axis', formatKm(sat.semiMajor, 0)],
    ['Mean motion', `${sat.mm.toFixed(4)} rev/day`],
    ['RAAN at epoch', `${sat.raan.toFixed(2)}°`],
    ['Arg. of perigee', `${sat.argp.toFixed(2)}°`],
    ['Element epoch', epochDate(sat.epoch)?.toISOString().replace('.000Z', 'Z').replace('T', ' ').replace('Z', ' UTC')],
    ['Epoch age', ageOf(sat.epoch)],
  ]);
}

async function loadSatcat(sat) {
  const status = document.querySelector('#d-cat-status');
  const host = document.querySelector('#d-satcat');
  host.replaceChildren();
  status.hidden = false;
  status.textContent = 'Opening the satellite catalog…';
  state.satcatFor = sat.norad;
  try {
    const res = await fetch(`/celestrak/satcat/records.php?CATNR=${sat.norad}&FORMAT=json`);
    if (state.satcatFor !== sat.norad) return;
    if (!res.ok) throw new Error('missing');
    const data = await res.json();
    const rec = Array.isArray(data) ? data[0] : data;
    if (!rec || state.satcatFor !== sat.norad) throw new Error('missing');
    status.hidden = true;
    const owner = OWNERS[rec.OWNER] || rec.OWNER || '—';
    const site = LAUNCH_SITES[rec.LAUNCH_SITE] || rec.LAUNCH_SITE || '—';
    const kind = OBJECT_TYPES[rec.OBJECT_TYPE] || rec.OBJECT_TYPE || '—';
    const ops = OPS_STATUS[rec.OPS_STATUS_CODE] || rec.OPS_STATUS_CODE || '—';
    const rcs = Number(rec.RCS);
    const center = rec.ORBIT_CENTER === 'EA' ? 'Earth' : rec.ORBIT_CENTER || '—';
    const rows = [
      ['Type', kind],
      ['Status', ops],
      ['Owner', owner],
      ['Launch', rec.LAUNCH_DATE || '—'],
      ['Launch site', site],
      ['Orbit center', center],
      ['Catalog period', rec.PERIOD ? `${rec.PERIOD} min` : '—'],
      ['Catalog apogee', rec.APOGEE != null && rec.APOGEE !== '' ? `${rec.APOGEE} km` : '—'],
      ['Catalog perigee', rec.PERIGEE != null && rec.PERIGEE !== '' ? `${rec.PERIGEE} km` : '—'],
      ['Radar cross section', Number.isFinite(rcs) ? `${rcs.toLocaleString('en-US', { maximumFractionDigits: 1 })} m²` : '—'],
    ];
    if (rec.DECAY_DATE) rows.push(['Decay', rec.DECAY_DATE]);
    fillSheet(host, rows);
  } catch {
    if (state.satcatFor !== sat.norad) return;
    status.hidden = false;
    status.textContent = 'No catalog record for this object.';
  }
}

function renderPasses(passes, total) {
  const list = passes || [];
  els.passCount.textContent = state.sats.length ? (total ? total.toLocaleString('en-US') : 'None') : '—';
  if (!list.length) {
    els.passList.replaceChildren();
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = state.sats.length ? 'None in view right now.' : 'Waiting for the catalog.';
    els.passList.append(empty);
    return;
  }
  els.passList.replaceChildren(
    ...list.map((pass) => {
      const button = document.createElement('button');
      button.type = 'button';
      const kind = document.createElement('em');
      kind.textContent = pass.km < 10 ? 'Near miss' : 'Close pass';
      const title = document.createElement('strong');
      title.textContent = `${pass.a.name}  ·  ${pass.b.name}`;
      const meta = document.createElement('span');
      meta.textContent = `${pass.km.toFixed(0)} km · ${pass.closing ? 'closing' : 'moving apart'}`;
      button.append(kind, title, meta);
      button.addEventListener('click', () => select(pass.a, true));
      return button;
    }),
  );
}

function clockLabel(ms, options) {
  return new Date(ms).toLocaleString(undefined, options);
}

function readPlace() {
  const latitude = Number(els.placeLat.value);
  const longitude = Number(els.placeLon.value);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) return null;
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) return null;
  return { latitude, longitude };
}

function passText(pass, place) {
  const where = `${place.latitude.toFixed(2)}°, ${place.longitude.toFixed(2)}°`;
  const peak = clockLabel(pass.peak, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const rise = clockLabel(pass.rise, { hour: '2-digit', minute: '2-digit' });
  const set = clockLabel(pass.set, { hour: '2-digit', minute: '2-digit' });
  return [
    `Orbita — ${pass.sat.name} passes over ${where}`,
    `NORAD ${pass.sat.norad}`,
    `Highest ${peak}, ${Math.round(pass.maxEl)}° up`,
    `From ${rise} to ${set}`,
  ].join('\n');
}

function openLink(url) {
  const link = document.createElement('a');
  link.href = url;
  document.body.append(link);
  link.click();
  link.remove();
}

function renderNotify() {
  const pass = state.alert;
  const place = state.place;
  if (!pass || !place) {
    els.notify.hidden = true;
    return;
  }
  const text = passText(pass, place);
  const subject = text.split('\n')[0];
  const email = els.notifyEmail.value.trim();
  const phone = els.notifyPhone.value.replace(/[^\d+]/g, '');
  els.notify.hidden = false;
  els.notifySummary.textContent = `${pass.sat.name} · highest ${clockLabel(pass.peak, { hour: '2-digit', minute: '2-digit' })} · ${Math.round(pass.maxEl)}° up`;
  els.notifyMail.dataset.url = `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
  els.notifySms.dataset.url = `sms:${phone}?&body=${encodeURIComponent(text)}`;
}

const REMIND_KEY = 'orbita-reminders';

function loadReminders() {
  try {
    const data = JSON.parse(localStorage.getItem(REMIND_KEY) || '[]');
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function storeReminders(items) {
  localStorage.setItem(REMIND_KEY, JSON.stringify(items));
}

function icsStamp(ms) {
  const date = new Date(ms);
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
}

function icsText(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
}

function reminderRecord(pass, place) {
  return {
    id: `${pass.sat.norad}-${pass.rise}`,
    norad: pass.sat.norad,
    name: pass.sat.name,
    latitude: place.latitude,
    longitude: place.longitude,
    rise: pass.rise,
    peak: pass.peak,
    set: pass.set,
    maxEl: pass.maxEl,
    text: passText(pass, place),
  };
}

function calendarFile(item) {
  const body = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Orbita//Pass//EN',
    'BEGIN:VEVENT',
    `UID:${item.id}@orbita`,
    `DTSTAMP:${icsStamp(Date.now())}`,
    `DTSTART:${icsStamp(item.rise)}`,
    `DTEND:${icsStamp(item.set)}`,
    `SUMMARY:${icsText(item.text.split('\n')[0])}`,
    `DESCRIPTION:${icsText(item.text)}`,
    'BEGIN:VALARM',
    'TRIGGER:-PT10M',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsText(`${item.name} rises in 10 minutes`)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const blob = new Blob([body], { type: 'text/calendar' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${item.name.replace(/[^\w.-]+/g, '-')}.ics`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function renderReminders() {
  const items = loadReminders().sort((a, b) => a.rise - b.rise);
  if (!items.length) {
    els.remindList.replaceChildren();
    els.remindStatus.textContent = 'Passes you save stay on this device.';
    return;
  }
  els.remindStatus.textContent = `${items.length} saved on this device. Open the calendar file to be reminded.`;
  els.remindList.replaceChildren(
    ...items.map((item) => {
      const row = document.createElement('div');
      row.className = 'remind-row';
      const button = document.createElement('button');
      button.type = 'button';
      const name = document.createElement('strong');
      name.textContent = item.name;
      const meta = document.createElement('span');
      const where = `${Number(item.latitude).toFixed(2)}°, ${Number(item.longitude).toFixed(2)}°`;
      meta.textContent = `${utcStamp(item.rise)} · ${Math.round(item.maxEl)}° up · ${where}`;
      button.append(name, meta);
      button.addEventListener('click', () => {
        const sat = state.sats.find((entry) => entry.norad === item.norad);
        if (sat) select(sat, true);
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Remove';
      remove.addEventListener('click', () => {
        storeReminders(loadReminders().filter((entry) => entry.id !== item.id));
        renderReminders();
      });
      row.append(button, remove);
      return row;
    }),
  );
}

function saveReminder(pass, place) {
  const item = reminderRecord(pass, place);
  const items = loadReminders().filter((entry) => entry.id !== item.id);
  items.push(item);
  storeReminders(items);
  calendarFile(item);
  renderReminders();
  els.remindStatus.textContent = `${item.name} is saved. The calendar file reminds you 10 minutes before it rises.`;
}

function renderPlaceList(passes) {
  const shown = passes.slice(0, 8);
  if (!shown.length) {
    els.placeList.replaceChildren();
    return;
  }
  els.placeList.replaceChildren(
    ...shown.map((pass) => {
      const button = document.createElement('button');
      button.type = 'button';
      if (state.alert?.sat.norad === pass.sat.norad) button.setAttribute('aria-current', 'true');
      const kind = document.createElement('em');
      kind.textContent = `${Math.round(pass.maxEl)}° up`;
      const title = document.createElement('strong');
      title.textContent = pass.sat.name;
      const meta = document.createElement('span');
      const rise = clockLabel(pass.rise, { hour: '2-digit', minute: '2-digit' });
      const set = clockLabel(pass.set, { hour: '2-digit', minute: '2-digit' });
      meta.textContent = `${clockLabel(pass.peak, { weekday: 'short', hour: '2-digit', minute: '2-digit' })} · ${rise}–${set}`;
      button.append(kind, title, meta);
      button.addEventListener('click', () => {
        state.alert = pass;
        renderPlaceList(passes);
        renderNotify();
        select(pass.sat, true);
      });
      return button;
    }),
  );
}

let placeToken = 0;

function passQueryText() {
  return els.passQuery?.value.trim() || '';
}

function matchesPassQuery(sat, query) {
  if (!query) return true;
  const q = query.toLowerCase();
  return sat.name.toLowerCase().includes(q) || String(sat.norad).includes(q) || sat.objectId.toLowerCase().includes(q);
}

function passCandidates(includeGeo) {
  applyVisibility();
  const query = passQueryText();
  return state.sats.filter((sat) => sat.visible && (includeGeo || sat.regime !== 'geo') && matchesPassQuery(sat, query));
}

function syncPassQuery() {
  if (!els.passQueryStatus) return;
  const query = passQueryText();
  if (!state.sats.length) {
    els.passQueryStatus.textContent = query
      ? 'The catalog is still loading.'
      : 'Leave empty to include every object turned on under Globe.';
    return;
  }
  const pool = passCandidates(true);
  if (!query) {
    els.passQueryStatus.textContent = `Every object turned on under Globe. ${pool.length.toLocaleString('en-US')} can be checked.`;
    return;
  }
  if (!pool.length) {
    els.passQueryStatus.textContent = 'No object matches that name.';
    return;
  }
  const names = pool.slice(0, 3).map((sat) => sat.name).join(', ');
  const more = pool.length > 3 ? `, and ${(pool.length - 3).toLocaleString('en-US')} more` : '';
  els.passQueryStatus.textContent = `${pool.length.toLocaleString('en-US')} match: ${names}${more}.`;
}

function selectedPassHours() {
  const button = document.querySelector('#pass-window button[aria-pressed="true"]');
  const hours = Number(button?.dataset.hours);
  return Number.isFinite(hours) && hours > 0 ? hours : 12;
}

function passWindowPhrase(hours) {
  if (hours % 24 === 0) {
    const days = hours / 24;
    return days === 1 ? 'the next day' : `the next ${days} days`;
  }
  return `the next ${hours} hours`;
}

async function runPlaceSearch() {
  const place = readPlace();
  if (!place) {
    els.placeStatus.textContent = 'Enter a latitude from -90 to 90 and a longitude from -180 to 180.';
    return;
  }
  if (!state.sats.length) {
    els.placeStatus.textContent = 'The catalog is still loading.';
    return;
  }
  applyVisibility();
  const pool = passCandidates(false);
  if (!pool.length) {
    els.placeStatus.textContent = passQueryText()
      ? 'No object matches that name. Geostationary objects are skipped.'
      : 'Turn a collection on in Search first. Geostationary objects stay in one spot, so they are skipped.';
    return;
  }
  const hours = selectedPassHours();
  const windowPhrase = passWindowPhrase(hours);
  const token = placeToken + 1;
  placeToken = token;
  state.place = place;
  state.alert = null;
  els.notify.hidden = true;
  els.placeList.replaceChildren();
  els.placeFind.disabled = true;
  els.placeStatus.textContent = 'Checking orbits…';
  globe.setPlace(place.latitude, place.longitude);
  syncFollowButton();
  try {
    const passes = await findPasses({
      sats: pool,
      latitude: place.latitude,
      longitude: place.longitude,
      hours,
      shouldStop: () => token !== placeToken,
      onProgress: (message) => {
        if (token === placeToken) els.placeStatus.textContent = message;
      },
    });
    if (token !== placeToken) return;
    state.alert = passes[0] || null;
    renderPlaceList(passes);
    renderNotify();
    const extra = passes.length > 8 ? ` Showing the 8 soonest of ${passes.length.toLocaleString('en-US')}.` : '';
    els.placeStatus.textContent = passes.length
      ? `${passes.length.toLocaleString('en-US')} object${passes.length === 1 ? '' : 's'} cross that spot in ${windowPhrase}.${extra}`
      : `Nothing in the current collections crosses that spot in ${windowPhrase}.`;
  } catch {
    if (token === placeToken) els.placeStatus.textContent = 'The pass search stopped. Try again.';
  } finally {
    if (token === placeToken) els.placeFind.disabled = false;
  }
}

let atToken = 0;

function localStamp(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function holdClock(ms) {
  state.sim = ms;
  state.paused = true;
  els.pause.setAttribute('aria-pressed', 'true');
  els.pause.textContent = 'Play';
}

function renderOverhead(hits) {
  const shown = hits.slice(0, 40);
  if (!shown.length) {
    els.placeAtList.replaceChildren();
    return;
  }
  els.placeAtList.replaceChildren(
    ...shown.map(({ sat, el }) => {
      const button = document.createElement('button');
      button.type = 'button';
      const swatch = document.createElement('i');
      swatch.style.background = sat.color;
      const name = document.createElement('strong');
      name.textContent = sat.name;
      const meta = document.createElement('span');
      meta.textContent = `${Math.round(el)}° up · ${sat.regime.toUpperCase()}`;
      button.append(swatch, name, meta);
      button.addEventListener('click', () => select(sat, true));
      return button;
    }),
  );
}

async function runAtTime() {
  const place = readPlace();
  if (!place) {
    els.placeAtStatus.textContent = 'Enter a latitude from -90 to 90 and a longitude from -180 to 180.';
    return;
  }
  const when = new Date(els.placeTime.value);
  if (Number.isNaN(when.getTime())) {
    els.placeAtStatus.textContent = 'Choose a local time first.';
    return;
  }
  if (!state.sats.length) {
    els.placeAtStatus.textContent = 'The catalog is still loading.';
    return;
  }
  applyVisibility();
  const pool = passCandidates(true);
  if (!pool.length) {
    els.placeAtStatus.textContent = passQueryText()
      ? 'No object matches that name.'
      : 'Nothing matches the current collection, orbit, and search filters.';
    els.placeAtList.replaceChildren();
    return;
  }
  const token = atToken + 1;
  atToken = token;
  els.placeAt.disabled = true;
  els.placeAtList.replaceChildren();
  els.placeAtStatus.textContent = 'Checking which filtered objects are up…';
  holdClock(when.getTime());
  globe.setPlace(place.latitude, place.longitude);
  syncFollowButton();
  try {
    const hits = await findOverhead({
      sats: pool,
      latitude: place.latitude,
      longitude: place.longitude,
      at: when.getTime(),
      shouldStop: () => token !== atToken,
      onProgress: (message) => {
        if (token === atToken) els.placeAtStatus.textContent = message;
      },
    });
    if (token !== atToken) return;
    renderOverhead(hits);
    const extra = hits.length > 40 ? ` Showing the 40 highest of ${hits.length.toLocaleString('en-US')}.` : '';
    els.placeAtStatus.textContent = hits.length
      ? `${hits.length.toLocaleString('en-US')} filtered object${hits.length === 1 ? ' is' : 's are'} at least 10° up then. The clock is paused at that moment.${extra}`
      : 'Nothing in the current filters is at least 10° up at that time.';
  } catch {
    if (token === atToken) els.placeAtStatus.textContent = 'The time search stopped. Try again.';
  } finally {
    if (token === atToken) els.placeAt.disabled = false;
  }
}

function setMenu(open) {
  if (open) {
    setFilters(false);
    setPasses(false);
    setHelp(false);
  }
  const menu = document.querySelector('#menu');
  document.documentElement.dataset.menu = open ? 'open' : 'closed';
  menu.setAttribute('aria-expanded', String(open));
  menu.textContent = 'Objects';
}

function setFilters(open) {
  if (open) {
    setMenu(false);
    setPasses(false);
    setHelp(false);
  }
  const toggle = document.querySelector('#filters-toggle');
  document.documentElement.dataset.filters = open ? 'open' : 'closed';
  toggle.setAttribute('aria-expanded', String(open));
  toggle.textContent = 'Globe';
}

function setPasses(open) {
  if (open) {
    setMenu(false);
    setFilters(false);
    setHelp(false);
  }
  const toggle = document.querySelector('#passes-toggle');
  document.documentElement.dataset.passes = open ? 'open' : 'closed';
  toggle.setAttribute('aria-expanded', String(open));
  toggle.textContent = 'Overhead';
}

function setHelp(open) {
  if (open) {
    setMenu(false);
    setFilters(false);
    setPasses(false);
  }
  const toggle = document.querySelector('#help-toggle');
  document.documentElement.dataset.help = open ? 'open' : 'closed';
  toggle.setAttribute('aria-expanded', String(open));
  toggle.textContent = 'Help';
}

function syncFollowButton() {
  const on = globe.isFollowing();
  document.documentElement.dataset.follow = on ? 'open' : 'closed';
  els.follow.setAttribute('aria-pressed', String(on));
  els.follow.textContent = on ? 'Following' : 'Follow';
  syncTrackBar();
}

function revealTrackedView() {
  setFilters(false);
  setPasses(false);
  setMenu(false);
  setHelp(false);
}

function syncTrackBar() {
  const sat = state.selected;
  const on = Boolean(sat) && globe.isFollowing();
  if (!els.trackName || !els.trackObject) return;
  els.trackName.textContent = sat ? sat.name : 'Nothing selected';
  els.trackObject.disabled = !sat;
  els.trackObject.textContent = on ? 'Following' : 'Follow';
  els.trackObject.setAttribute('aria-pressed', String(on));
  if (els.searchSelected) els.searchSelected.disabled = !sat;
  if (els.passSelected) els.passSelected.disabled = !sat;
}

function useSelectedInSearch() {
  const sat = state.selected;
  if (!sat) return;
  ensureDrawn(sat);
  els.search.value = String(sat.norad);
  state.query = String(sat.norad);
  setFilters(true);
  refreshList();
}

function useSelectedInPasses() {
  const sat = state.selected;
  if (!sat) return;
  els.passQuery.value = String(sat.norad);
  setPasses(true);
  syncPassQuery();
}

function select(sat, fly) {
  state.selected = sat;
  globe.setFollow(false);
  syncFollowButton();
  renderDetail(null);
  drawSchematic(sat);
  refreshList();
  loadSatcat(sat);
  resetVisibility();
  setMenu(false);
  if (fly) globe.focus(sat, new Date(state.sim));
}

function resetVisibility() {
  visToken += 1;
  if (!els.visList) return;
  els.visList.replaceChildren();
  els.visStatus.textContent = 'The next times it is at least 10° above the place in Overhead.';
}

function utcStamp(ms) {
  return clockString(new Date(ms)).replace(/:\d\d UTC$/, ' UTC');
}

function visibilityLine(pass) {
  const high = `${Math.round(pass.maxEl)}° up`;
  if (pass.spansAll) return `Above 10° for the next 24 hours · highest ${high}`;
  if (pass.upNow) return `Up now until ${utcStamp(pass.set)} · highest ${high}`;
  return `${utcStamp(pass.rise)} – ${utcStamp(pass.set)} · highest ${high}`;
}

let visToken = 0;

function ensurePlace() {
  const existing = readPlace();
  if (existing) return Promise.resolve(existing);
  if (!navigator.geolocation) return Promise.resolve(null);
  els.visStatus.textContent = 'Asking this device for its location…';
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const latitude = position.coords.latitude;
        const longitude = position.coords.longitude;
        els.placeLat.value = latitude.toFixed(4);
        els.placeLon.value = longitude.toFixed(4);
        state.place = { latitude, longitude };
        resolve(state.place);
      },
      () => resolve(null),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 },
    );
  });
}

async function checkVisibility() {
  const sat = state.selected;
  if (!sat) return;
  const token = visToken + 1;
  visToken = token;
  els.visList.replaceChildren();
  const place = await ensurePlace();
  if (token !== visToken || state.selected?.norad !== sat.norad) return;
  if (!place) {
    els.visStatus.textContent = 'No place yet. Open Overhead and enter a latitude and longitude, or use My location.';
    return;
  }
  els.visStatus.textContent = `Checking the next 24 hours from ${place.latitude.toFixed(2)}°, ${place.longitude.toFixed(2)}°…`;
  const passes = await findObjectPasses({
    sat,
    latitude: place.latitude,
    longitude: place.longitude,
  });
  if (token !== visToken || state.selected?.norad !== sat.norad) return;
  const shown = passes.slice(0, 6);
  const where = `${place.latitude.toFixed(2)}°, ${place.longitude.toFixed(2)}°`;
  const extra = passes.length > shown.length ? ` Showing 6 of ${passes.length}.` : '';
  els.visStatus.textContent = shown.length
    ? `${passes.length} time${passes.length === 1 ? '' : 's'} above 10° from ${where} in the next 24 hours.${extra}`
    : `Not above 10° from ${where} in the next 24 hours.`;
  els.visList.replaceChildren(
    ...shown.map((pass) => {
      const row = document.createElement('div');
      row.className = 'vis-row';
      const text = document.createElement('p');
      text.className = 'hint';
      text.textContent = visibilityLine(pass);
      const save = document.createElement('button');
      save.type = 'button';
      save.textContent = 'Save';
      save.addEventListener('click', () => saveReminder(pass, place));
      row.append(text, save);
      return row;
    }),
  );
}

document.querySelector('#d-visible').addEventListener('click', () => {
  checkVisibility();
});

function clearSelection() {
  state.selected = null;
  state.satcatFor = null;
  els.detail.hidden = true;
  globe.setFollow(false);
  syncFollowButton();
  refreshList();
}

function clockString(date) {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad = (value) => String(value).padStart(2, '0');
  const day = pad(date.getUTCDate());
  const hours = pad(date.getUTCHours());
  const minutes = pad(date.getUTCMinutes());
  const seconds = pad(date.getUTCSeconds());
  return `${day} ${months[date.getUTCMonth()]} ${hours}:${minutes}:${seconds} UTC`;
}

document.querySelector('#cat-all').addEventListener('click', () => {
  for (const cat of CATEGORIES) enabledCats.add(cat.id);
  renderChips();
  refreshList();
});
document.querySelector('#cat-none').addEventListener('click', () => {
  enabledCats.clear();
  renderChips();
  refreshList();
});
document.querySelector('#orbit-all').addEventListener('click', () => {
  for (const orbit of ORBITS) enabledOrbits.add(orbit.id);
  renderOrbits();
  refreshList();
});
document.querySelector('#orbit-none').addEventListener('click', () => {
  enabledOrbits.clear();
  renderOrbits();
  refreshList();
});

let searchTimer = 0;
els.searchSelected.addEventListener('click', useSelectedInSearch);
els.passSelected.addEventListener('click', useSelectedInPasses);
els.search.addEventListener('input', () => {
  window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => {
    state.query = els.search.value.trim();
    refreshList();
  }, 80);
});

function skyWord(cloud, rain) {
  if (rain >= 50) return 'Wet';
  if (cloud <= 25) return 'Clear';
  if (cloud <= 60) return 'Partly';
  return 'Cloudy';
}

function hourLabel(iso) {
  return String(iso).slice(11, 16);
}

function describeSky(rows) {
  const clear = (row) => row.cloud <= 25 && row.rain < 40;
  let run = 0;
  while (run < rows.length && clear(rows[run])) run += 1;
  if (run >= rows.length) return `Clear through ${hourLabel(rows[rows.length - 1].time)}. Cloud cover stays low.`;
  if (run >= 1) return `Clear until ${hourLabel(rows[run].time)}, then ${skyWord(rows[run].cloud, rows[run].rain).toLowerCase()}.`;
  let wait = 0;
  while (wait < rows.length && !clear(rows[wait])) wait += 1;
  if (wait >= rows.length) return `Not clear in the next ${rows.length} hours. Cloud cover stays high.`;
  return `Cloudy until ${hourLabel(rows[wait].time)}, then clearer.`;
}

let skyToken = 0;
let skyTimer = 0;

async function loadSky() {
  const place = readPlace();
  if (!els.skyStatus || !els.skyHours) return;
  if (!place) {
    els.skyStatus.textContent = 'Enter a latitude and longitude, or use My location.';
    els.skyHours.replaceChildren();
    return;
  }
  const token = skyToken + 1;
  skyToken = token;
  els.skyStatus.textContent = 'Checking cloud cover…';
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&hourly=cloud_cover,precipitation_probability&forecast_hours=18&timezone=auto`;
  try {
    const res = await fetch(url);
    if (token !== skyToken) return;
    if (!res.ok) throw new Error('sky');
    const data = await res.json();
    if (token !== skyToken) return;
    const times = data.hourly?.time || [];
    const clouds = data.hourly?.cloud_cover || [];
    const rains = data.hourly?.precipitation_probability || [];
    const offset = Number(data.utc_offset_seconds) || 0;
    const rows = [];
    for (let i = 0; i < times.length; i += 1) {
      const utcMs = Date.parse(`${times[i]}:00Z`) - offset * 1000;
      if (!Number.isFinite(utcMs) || utcMs + 3600000 < Date.now()) continue;
      const cloud = Number(clouds[i]);
      const rain = Number(rains[i]);
      if (!Number.isFinite(cloud)) continue;
      rows.push({ time: times[i], cloud, rain: Number.isFinite(rain) ? rain : 0 });
    }
    const shown = rows.slice(0, 12);
    if (!shown.length) throw new Error('empty');
    els.skyHours.replaceChildren(
      ...shown.map((row) => {
        const word = skyWord(row.cloud, row.rain);
        const cell = document.createElement('div');
        cell.className = `sky-hour ${word.toLowerCase()}`;
        const hour = document.createElement('b');
        const name = document.createElement('span');
        const cover = document.createElement('span');
        hour.textContent = hourLabel(row.time);
        name.textContent = word;
        cover.textContent = `${Math.round(row.cloud)}% cloud`;
        cell.append(hour, name, cover);
        return cell;
      }),
    );
    els.skyStatus.textContent = describeSky(shown);
  } catch {
    if (token !== skyToken) return;
    els.skyHours.replaceChildren();
    els.skyStatus.textContent = 'The sky forecast did not load. Try again in a moment.';
  }
}

function scheduleSky() {
  window.clearTimeout(skyTimer);
  skyTimer = window.setTimeout(loadSky, 400);
}

function showObservation(lat, lon) {
  els.placeLat.value = lat.toFixed(4);
  els.placeLon.value = lon.toFixed(4);
  state.place = { latitude: lat, longitude: lon };
  setMenu(false);
  setPasses(true);
  globe.setPlace(lat, lon);
  syncFollowButton();
  scheduleSky();
  const message = `Observing from ${lat.toFixed(2)}°, ${lon.toFixed(2)}°.`;
  els.placeStatus.textContent = message;
  els.status.hidden = false;
  els.status.textContent = message;
  window.setTimeout(() => {
    if (els.status.textContent === message) els.status.hidden = true;
  }, 4200);
}

function askObservation() {
  if (!navigator.geolocation) {
    els.placeStatus.textContent = 'This browser has no location. Enter the coordinates instead.';
    setPasses(true);
    return;
  }
  els.status.hidden = false;
  els.status.textContent = 'Asking this device for its location…';
  els.placeStatus.textContent = 'Asking this device for its location…';
  navigator.geolocation.getCurrentPosition(
    (position) => showObservation(position.coords.latitude, position.coords.longitude),
    () => {
      const message = 'This browser did not share a location. Enter the coordinates instead.';
      els.placeStatus.textContent = message;
      els.status.hidden = false;
      els.status.textContent = message;
      setPasses(true);
    },
    { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 },
  );
}

document.querySelector('#pass-window').addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  for (const node of document.querySelectorAll('#pass-window button')) {
    node.setAttribute('aria-pressed', String(node === button));
  }
});
let passQueryTimer = 0;
els.passQuery.addEventListener('input', () => {
  window.clearTimeout(passQueryTimer);
  passQueryTimer = window.setTimeout(syncPassQuery, 80);
});
els.placeLat.addEventListener('input', scheduleSky);
els.placeLon.addEventListener('input', scheduleSky);
document.querySelector('#place-here').addEventListener('click', askObservation);
document.querySelector('#observe').addEventListener('click', askObservation);
els.placeFind.addEventListener('click', () => {
  runPlaceSearch();
});
els.placeTime.value = localStamp(new Date());
els.placeAt.addEventListener('click', () => {
  runAtTime();
});
els.notifyEmail.addEventListener('input', renderNotify);
els.notifyPhone.addEventListener('input', renderNotify);
els.notifyMail.addEventListener('click', () => {
  if (els.notifyMail.dataset.url) openLink(els.notifyMail.dataset.url);
});
els.notifySms.addEventListener('click', () => {
  if (els.notifySms.dataset.url) openLink(els.notifySms.dataset.url);
});
els.notifySave.addEventListener('click', () => {
  if (state.alert && state.place) saveReminder(state.alert, state.place);
});
renderReminders();

document.querySelector('#menu').addEventListener('click', () => {
  setMenu(document.documentElement.dataset.menu !== 'open');
});
document.querySelector('#filters-toggle').addEventListener('click', () => {
  setFilters(document.documentElement.dataset.filters !== 'open');
});
document.querySelector('#passes-toggle').addEventListener('click', () => {
  setPasses(document.documentElement.dataset.passes !== 'open');
});
document.querySelector('#help-toggle').addEventListener('click', () => {
  setHelp(document.documentElement.dataset.help !== 'open');
});

els.pause.addEventListener('click', () => {
  state.paused = !state.paused;
  els.pause.setAttribute('aria-pressed', String(state.paused));
  els.pause.textContent = state.paused ? 'Play' : 'Pause';
});
document.querySelector('#speeds').addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  state.speed = Number(button.dataset.speed);
  for (const node of document.querySelectorAll('#speeds button')) {
    node.setAttribute('aria-pressed', String(node === button));
  }
});
document.querySelector('#now').addEventListener('click', () => {
  state.sim = Date.now();
  state.paused = false;
  els.pause.setAttribute('aria-pressed', 'false');
  els.pause.textContent = 'Pause';
});
document.querySelector('#zoom-in').addEventListener('click', () => {
  globe.zoomBy(0.8);
});
document.querySelector('#zoom-out').addEventListener('click', () => {
  globe.zoomBy(1.25);
});
document.querySelector('#reset-view').addEventListener('click', () => {
  globe.resetView();
  syncFollowButton();
});
document.querySelector('#close').addEventListener('click', clearSelection);
document.querySelector('#focus').addEventListener('click', () => {
  if (state.selected) globe.focus(state.selected, new Date(state.sim));
});
els.follow.addEventListener('click', () => {
  if (!state.selected) return;
  const next = !globe.isFollowing();
  if (next) globe.focus(state.selected, new Date(state.sim));
  globe.setFollow(next);
  syncFollowButton();
  if (next) revealTrackedView();
  renderFilterHits();
  refreshList();
});
els.trackObject.addEventListener('click', () => {
  if (!state.selected) return;
  if (globe.isFollowing()) {
    globe.setFollow(false);
    syncFollowButton();
    renderFilterHits();
    refreshList();
    return;
  }
  goTo(state.selected, true);
});

canvas.addEventListener('pointerdown', (event) => {
  globe.poke();
  state.pointer = { x: event.clientX, y: event.clientY };
});
canvas.addEventListener('wheel', () => globe.poke(), { passive: true });
canvas.addEventListener('pointermove', (event) => {
  if (event.pointerType === 'touch') return;
  const sat = globe.pick(event.clientX, event.clientY);
  state.hovered = sat?.norad ?? null;
  canvas.style.cursor = sat ? 'pointer' : 'grab';
  if (!sat) {
    els.tooltip.hidden = true;
    return;
  }
  els.tooltip.hidden = false;
  els.tooltip.style.left = `${event.clientX + 14}px`;
  els.tooltip.style.top = `${event.clientY + 14}px`;
  els.tooltip.innerHTML = `<strong></strong><span></span>`;
  els.tooltip.querySelector('strong').textContent = sat.name;
  els.tooltip.querySelector('span').textContent = `NORAD ${sat.norad}`;
});
canvas.addEventListener('pointerleave', () => {
  state.hovered = null;
  els.tooltip.hidden = true;
});
canvas.addEventListener('click', (event) => {
  const start = state.pointer;
  if (start) {
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (dx * dx + dy * dy > 64) return;
  }
  const sat = globe.pick(event.clientX, event.clientY);
  if (sat) select(sat, false);
});
canvas.addEventListener('dblclick', (event) => {
  const sat = globe.pick(event.clientX, event.clientY);
  if (sat) select(sat, true);
});

window.addEventListener('keydown', (event) => {
  if (event.key === '/' && document.activeElement !== els.search) {
    event.preventDefault();
    setFilters(true);
    els.search.focus();
  } else if (event.key === 'Escape') {
    if (document.activeElement === els.search && els.search.value) {
      els.search.value = '';
      state.query = '';
      refreshList();
    } else if (document.documentElement.dataset.help === 'open') {
      setHelp(false);
    } else if (document.documentElement.dataset.menu === 'open') {
      setMenu(false);
    } else clearSelection();
  }
});
window.addEventListener('resize', () => globe.resize());

renderOrbits();
renderChips();
renderQuick();

let last = performance.now();
let metricTick = 0;
let passTick = 1;
function frame(now) {
  const realDt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!state.paused) state.sim += realDt * state.speed * 1000;
  const date = new Date(state.sim);
  const live = globe.update(date, state.paused ? 0 : state.speed, state.selected?.norad, state.hovered);
  els.clock.textContent = clockString(date);
  els.range.textContent = `${Math.round(globe.cameraRangeKm()).toLocaleString('en-US')} km out`;
  if (state.hovered && live.hovered && !els.tooltip.hidden) {
    const span = els.tooltip.querySelector('span');
    if (span && live.hovered.alt != null) {
      span.textContent = `NORAD ${live.hovered.sat.norad} · ${formatKm(live.hovered.alt, 0)}`;
    }
  }
  metricTick += realDt;
  if (state.selected && metricTick > 0.2) {
    metricTick = 0;
    renderDetail(live.selected);
  }
  passTick += realDt;
  if (passTick > 0.45) {
    passTick = 0;
    renderPasses(live.passes, live.passTotal);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

loadCatalog((sats, meta) => {
  state.sats = sats;
  globe.setSatellites(sats);
  refreshList();
  renderChips();
  els.loaderMsg.textContent = `${meta.message} · ${meta.count.toLocaleString('en-US')} objects`;
  if (!state.revealed && sats.length) {
    state.revealed = true;
    els.loader.classList.add('is-done');
  }
  state.catalogDone = meta.done;
  if (meta.done && !sats.length) {
    els.loader.classList.remove('is-done');
    els.loaderMsg.textContent = 'The catalog could not be reached. Refresh to try again.';
    els.status.hidden = true;
    return;
  }
  if (meta.done) {
    els.status.hidden = false;
    els.status.textContent = `${meta.count.toLocaleString('en-US')} objects in the catalog`;
    window.setTimeout(() => {
      els.status.hidden = true;
    }, 4200);
  } else {
    els.status.hidden = false;
    els.status.textContent = `Loading catalog · ${meta.count.toLocaleString('en-US')} so far`;
  }
}).catch(() => {
  els.loaderMsg.textContent = 'The catalog could not be reached. Refresh to try again.';
});
