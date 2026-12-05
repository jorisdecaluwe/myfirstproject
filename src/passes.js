import { ecfToLookAngles, eciToEcf, gstime, propagate } from 'satellite.js';

const EARTH_KM = 6378.137;
const DEG = Math.PI / 180;
const SIDEREAL = 7.292115146706979e-5;
const STEP_MS = 2 * 60 * 1000;
const REFINE_MS = 20 * 1000;
const UNIX_JD = 2440587.5;

function wrapPi(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function angularDistance(lat1, lon1, lat2, lon2) {
  const dLat = lat2 - lat1;
  const dLon = lon2 - lon1;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

function footprint(sat) {
  const alt = Math.max(200, Number.isFinite(sat.apogee) ? sat.apogee : 400);
  const ratio = EARTH_KM / (EARTH_KM + alt);
  const horizon = Math.acos(Math.min(1, Math.max(-1, ratio)));
  return horizon + (sat.ecc > 0.05 ? 8 : 3) * DEG;
}

function roughWindows(sat, lat, lon, start, end, gmst0) {
  const rec = sat.satrec;
  if (!rec || !Number.isFinite(rec.no) || !Number.isFinite(rec.inclo) || !Number.isFinite(rec.jdsatepoch)) return [];
  if (sat.regime !== 'heo' && Math.abs(lat) / DEG > sat.incl + 3) return [];
  const epochMs = (rec.jdsatepoch - UNIX_JD) * 86400000;
  const limit = footprint(sat);
  const windows = [];
  let runStart = 0;
  for (let t = start; t <= end; t += STEP_MS) {
    const dtMin = (t - epochMs) / 60000;
    const u = rec.argpo + rec.mo + rec.no * dtMin;
    const satLat = Math.asin(Math.sin(rec.inclo) * Math.sin(u));
    const ra = rec.nodeo + Math.atan2(Math.cos(rec.inclo) * Math.sin(u), Math.cos(u));
    const gmst = gmst0 + SIDEREAL * ((t - start) / 1000);
    const satLon = wrapPi(ra - gmst);
    const close = angularDistance(lat, lon, satLat, satLon) <= limit;
    if (close && !runStart) runStart = t;
    if (!close && runStart) {
      windows.push([runStart, t]);
      runStart = 0;
    }
  }
  if (runStart) windows.push([runStart, end]);
  return windows;
}

function elevationAt(rec, observer, date) {
  rec.error = 0;
  const predicted = propagate(rec, date);
  if (!predicted?.position || rec.error) return null;
  const ecf = eciToEcf(predicted.position, gstime(date));
  const look = ecfToLookAngles(observer, ecf);
  return (look.elevation / DEG);
}

function refineWindow(sat, windowStart, windowEnd, observer, minElevation) {
  let rec;
  try {
    rec = structuredClone(sat.satrec);
  } catch {
    return [];
  }
  const from = windowStart - 4 * 60 * 1000;
  const to = windowEnd + 4 * 60 * 1000;
  const passes = [];
  let current = null;
  for (let t = from; t <= to; t += REFINE_MS) {
    const el = elevationAt(rec, observer, new Date(t));
    const up = el != null && el >= minElevation;
    if (up) {
      if (!current) current = { rise: t, peak: t, set: t, maxEl: el, sat };
      else if (el > current.maxEl) {
        current.maxEl = el;
        current.peak = t;
      }
      current.set = t;
    } else if (current) {
      passes.push(current);
      current = null;
    }
  }
  if (current) passes.push(current);
  return passes.filter((pass) => pass.maxEl >= minElevation && pass.set > pass.rise);
}

function yieldThread() {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

export async function findPasses({
  sats,
  latitude,
  longitude,
  start = Date.now(),
  hours = 12,
  minElevation = 10,
  shouldStop,
  onProgress,
}) {
  const lat = latitude * DEG;
  const lon = longitude * DEG;
  const end = start + hours * 3600000;
  const gmst0 = gstime(new Date(start));
  const observer = { latitude: lat, longitude: lon, height: 0.05 };
  const candidates = [];

  for (let i = 0; i < sats.length; i += 1) {
    if (i % 40 === 0) {
      if (shouldStop?.()) return [];
      onProgress?.(`Checking orbits · ${i.toLocaleString('en-US')} of ${sats.length.toLocaleString('en-US')}`);
      await yieldThread();
    }
    const sat = sats[i];
    if (!sat?.satrec || sat.regime === 'geo') continue;
    const windows = roughWindows(sat, lat, lon, start, end, gmst0);
    if (windows.length) candidates.push({ sat, windows });
  }

  const ranked = candidates
    .map((item) => ({ ...item, first: item.windows[0][0] }))
    .sort((a, b) => a.first - b.first)
    .slice(0, 120);
  const nextByNorad = new Map();
  for (let i = 0; i < ranked.length; i += 1) {
    if (i % 4 === 0) {
      if (shouldStop?.()) return [];
      onProgress?.(`Timing passes · ${i.toLocaleString('en-US')} of ${ranked.length.toLocaleString('en-US')}`);
      await yieldThread();
    }
    const { sat, windows } = ranked[i];
    for (const window of windows) {
      const found = refineWindow(sat, window[0], window[1], observer, minElevation);
      for (const pass of found) {
        if (pass.set < start || pass.rise <= start + 60 * 1000) continue;
        const prev = nextByNorad.get(sat.norad);
        if (!prev || pass.peak < prev.peak) nextByNorad.set(sat.norad, pass);
      }
    }
  }

  return [...nextByNorad.values()].sort((a, b) => a.peak - b.peak || b.maxEl - a.maxEl);
}
