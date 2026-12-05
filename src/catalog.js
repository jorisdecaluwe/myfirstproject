import { json2satrec } from 'satellite.js';

export const CATEGORIES = [
  { id: 'stations', label: 'Stations', color: '#f0c36a' },
  { id: 'navigation', label: 'Navigation', color: '#3ddec0' },
  { id: 'weather', label: 'Weather', color: '#7eb6ff' },
  { id: 'science', label: 'Science', color: '#c9a6ff' },
  { id: 'earth', label: 'Earth observation', color: '#8ed47a' },
  { id: 'notable', label: 'Notable', color: '#f4f0e6' },
  { id: 'comms', label: 'Communications', color: '#ff9d5c' },
  { id: 'geo', label: 'Geostationary', color: '#ffe08a' },
  { id: 'amateur', label: 'Amateur', color: '#ff8ab8' },
  { id: 'military', label: 'Military', color: '#ff6d6d' },
  { id: 'cubesat', label: 'CubeSats', color: '#d6e86a' },
  { id: 'starlink', label: 'Starlink', color: '#5ad7f0' },
  { id: 'oneweb', label: 'OneWeb', color: '#8aa2ff' },
  { id: 'rocket', label: 'Rocket bodies', color: '#e7a07a' },
  { id: 'debris', label: 'Debris', color: '#b7aa9c' },
  { id: 'other', label: 'Other', color: '#8d8a84' },
];

export const ORBITS = [
  { id: 'leo', label: 'LEO', hint: 'Under 2,000 km' },
  { id: 'meo', label: 'MEO', hint: 'Navigation altitudes' },
  { id: 'geo', label: 'GEO', hint: 'Geosynchronous ring' },
  { id: 'heo', label: 'HEO', hint: 'Highly elliptical' },
];

const PRIORITY = Object.fromEntries(CATEGORIES.map((c, i) => [c.id, i]));

const PHASE = [
  { group: 'stations', category: 'stations' },
  { group: 'science', category: 'science' },
  { group: 'weather', category: 'weather' },
  { group: 'goes', category: 'weather' },
  { group: 'gps-ops', category: 'navigation' },
  { group: 'glo-ops', category: 'navigation' },
  { group: 'galileo', category: 'navigation' },
  { group: 'beidou', category: 'navigation' },
  { group: 'sbas', category: 'navigation' },
  { group: 'visual', category: 'notable' },
  { group: 'geo', category: 'geo' },
  { group: 'resource', category: 'earth' },
  { group: 'planet', category: 'earth' },
  { group: 'iridium-NEXT', category: 'comms' },
  { group: 'globalstar', category: 'comms' },
  { group: 'orbcomm', category: 'comms' },
  { group: 'amateur', category: 'amateur' },
  { group: 'military', category: 'military' },
  { group: 'cubesat', category: 'cubesat' },
  { group: 'education', category: 'cubesat' },
  { group: 'starlink', category: 'starlink' },
  { group: 'oneweb', category: 'oneweb' },
  { group: 'fengyun-1c-debris', category: 'debris' },
  { group: 'cosmos-2251-debris', category: 'debris' },
  { group: 'iridium-33-debris', category: 'debris' },
  { group: 'cosmos-1408-debris', category: 'debris' },
  { group: 'active', category: 'other' },
];

const MU = 398600.4418;
const RE = 6378.137;

function classify(name, groupCat) {
  const n = name.toUpperCase();
  if (/\bR\/B\b/.test(n) || n.includes('ROCKET BODY')) {
    return { category: 'rocket', kind: 'rocket' };
  }
  if (/\bDEB\b/.test(n) || n.includes('DEBRIS')) {
    return { category: 'debris', kind: 'debris' };
  }
  if (n.startsWith('STARLINK')) return { category: 'starlink', kind: 'payload' };
  if (n.startsWith('ONEWEB')) return { category: 'oneweb', kind: 'payload' };
  if (groupCat === 'stations') return { category: 'stations', kind: 'station' };
  if (groupCat === 'debris') return { category: 'debris', kind: 'debris' };
  if (groupCat) return { category: groupCat, kind: 'payload' };
  return { category: 'other', kind: 'payload' };
}

function regimeOf(perigee, apogee, ecc, periodMin) {
  const mid = (perigee + apogee) / 2;
  if (ecc >= 0.25 || (apogee > 20000 && perigee < 8000)) return 'heo';
  if (periodMin > 1300 && periodMin < 1600 && ecc < 0.2 && mid > 30000) return 'geo';
  if (perigee > 2000) return 'meo';
  return 'leo';
}

function createRecord(rec, groupCat) {
  if (!rec || rec.NORAD_CAT_ID == null || !rec.OBJECT_NAME) return null;
  const mm = Number(rec.MEAN_MOTION);
  const ecc = Number(rec.ECCENTRICITY);
  if (!Number.isFinite(mm) || mm <= 0 || !Number.isFinite(ecc)) return null;
  let satrec;
  try {
    satrec = json2satrec(rec);
  } catch {
    return null;
  }
  const cls = classify(rec.OBJECT_NAME, groupCat);
  const n = (mm * 2 * Math.PI) / 86400;
  const a = Math.cbrt(MU / (n * n));
  const perigee = a * (1 - ecc) - RE;
  const apogee = a * (1 + ecc) - RE;
  const periodMin = 1440 / mm;
  const cat = CATEGORIES.find((c) => c.id === cls.category) ?? CATEGORIES.at(-1);
  const dense = cls.category === 'starlink' || cls.category === 'oneweb' || cls.category === 'debris';
  return {
    norad: Number(rec.NORAD_CAT_ID),
    name: rec.OBJECT_NAME,
    objectId: rec.OBJECT_ID || '',
    category: cls.category,
    kind: cls.kind,
    color: cat.color,
    regime: regimeOf(perigee, apogee, ecc, periodMin),
    incl: Number(rec.INCLINATION) || 0,
    ecc,
    mm,
    raan: Number(rec.RA_OF_ASC_NODE) || 0,
    argp: Number(rec.ARG_OF_PERICENTER) || 0,
    epoch: rec.EPOCH,
    periodMin,
    perigee,
    apogee,
    semiMajor: a,
    satrec,
    baseSize: cls.category === 'stations' ? 8 : dense ? 2.35 : cls.category === 'notable' ? 5.2 : 4,
    baseAlpha: dense ? 0.72 : 0.95,
    ok: false,
    t: 0,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    visible: true,
  };
}

async function fetchGroup(group) {
  const live = `/celestrak/NORAD/elements/gp.php?GROUP=${encodeURIComponent(group)}&FORMAT=json`;
  const snap = new URL(`../data/gp-${group}.json`, import.meta.url);
  let res = null;
  try {
    res = await fetch(live);
  } catch {
    res = null;
  }
  if (!res?.ok) res = await fetch(snap);
  if (!res.ok) throw new Error(`${group} ${res.status}`);
  const data = await res.json();
  if (!Array.isArray(data)) throw new Error(`${group} was not a catalog`);
  return data;
}

async function ingest(list, groupCat, map) {
  for (let i = 0; i < list.length; i += 1) {
    const rec = list[i];
    const id = Number(rec?.NORAD_CAT_ID);
    if (!id) continue;
    const prev = map.get(id);
    const cls = classify(rec.OBJECT_NAME || '', groupCat);
    if (prev && PRIORITY[cls.category] >= PRIORITY[prev.category]) continue;
    const built = createRecord(rec, groupCat);
    if (built) map.set(id, built);
    if (i > 0 && i % 350 === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
}

export async function loadCatalog(onUpdate) {
  const map = new Map();
  const failures = [];
  const snapshot = () => Array.from(map.values());

  const run = async (job) => {
    try {
      const data = await fetchGroup(job.group);
      await ingest(data, job.category, map);
      onUpdate(snapshot(), {
        done: false,
        message: `Added ${job.group.replaceAll('-', ' ')}`,
        count: map.size,
      });
    } catch {
      failures.push(job.group);
    }
  };

  await run(PHASE[0]);
  const rest = PHASE.slice(1);
  const queue = [...rest];
  const workers = Array.from({ length: 4 }, async () => {
    while (queue.length) {
      const job = queue.shift();
      await run(job);
    }
  });
  await Promise.all(workers);
  onUpdate(snapshot(), {
    done: true,
    message: failures.length ? 'Catalog live, a few groups were skipped' : 'Catalog live',
    count: map.size,
    failures,
  });
  return snapshot();
}

export const OWNERS = {
  US: 'United States',
  CIS: 'Russia / CIS',
  PRC: 'China',
  UK: 'United Kingdom',
  FR: 'France',
  F: 'France',
  JPN: 'Japan',
  IND: 'India',
  ESA: 'European Space Agency',
  ISS: 'International',
  CA: 'Canada',
  GER: 'Germany',
  IT: 'Italy',
  ISSM: 'International',
  BEL: 'Belgium',
  NETH: 'Netherlands',
  SWTZ: 'Switzerland',
  AUS: 'Australia',
  BRAZ: 'Brazil',
  SKOR: 'South Korea',
  TWN: 'Taiwan',
  ISRA: 'Israel',
  SING: 'Singapore',
  UAE: 'United Arab Emirates',
  LUXE: 'Luxembourg',
  NOR: 'Norway',
  SWED: 'Sweden',
  FIN: 'Finland',
  POL: 'Poland',
  SPN: 'Spain',
  ARG: 'Argentina',
  MEX: 'Mexico',
  THAI: 'Thailand',
  INDO: 'Indonesia',
  MALA: 'Malaysia',
  NZ: 'New Zealand',
  SAFR: 'South Africa',
  TURK: 'Turkey',
  UKR: 'Ukraine',
  KAZ: 'Kazakhstan',
  IRAN: 'Iran',
  NKOR: 'North Korea',
  PAK: 'Pakistan',
  CHBZ: 'China / Brazil',
  AC: 'AsiaSat',
  SES: 'SES',
  EUT: 'Eutelsat',
  ORB: 'Orbcomm',
  GLOB: 'Globalstar',
  IM: 'Inmarsat',
  RASC: 'RASCOM',
};

export const LAUNCH_SITES = {
  AFETR: 'Cape Canaveral, Florida',
  AFWTR: 'Vandenberg, California',
  TYMSC: 'Baikonur Cosmodrome',
  TTMTR: 'Baikonur Cosmodrome',
  KYMSC: 'Plesetsk Cosmodrome',
  PKMTR: 'Plesetsk Cosmodrome',
  XICLF: 'Xichang',
  XSC: 'Xichang',
  JSC: 'Jiuquan',
  TSC: 'Taiyuan',
  WSC: 'Wenchang',
  TNSTA: 'Tanegashima',
  KSCUT: 'Uchinoura',
  SRIJP: 'Satish Dhawan, India',
  FRGUI: 'Kourou, French Guiana',
  RLLC: 'Mahia, New Zealand',
  WLPIS: 'Wallops Island',
  KODAK: 'Kodiak, Alaska',
  SEM: 'Semnan',
  YUN: 'Yasny / Dombarovsky',
  PLMSC: 'Dombarovsky',
  SNMLP: 'San Marco platform',
  KWAJ: 'Kwajalein',
  HGSTR: 'Hammaguir',
  NSC: 'Naro, South Korea',
  CAS: 'Cape Canaveral',
};

export const OPS_STATUS = {
  '+': 'Operational',
  '-': 'Non-operational',
  P: 'Partially operational',
  B: 'Backup',
  S: 'Spare',
  X: 'Extended mission',
  D: 'Decayed',
  '?': 'Unknown',
};

export const OBJECT_TYPES = {
  PAY: 'Payload',
  DEB: 'Debris',
  'R/B': 'Rocket body',
  TBA: 'To be assigned',
};

export function categoryById(id) {
  return CATEGORIES.find((c) => c.id === id);
}
