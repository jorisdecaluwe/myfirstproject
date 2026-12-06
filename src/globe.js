import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import {
  degreesLat,
  degreesLong,
  eciToEcf,
  eciToGeodetic,
  geodeticToEcf,
  gstime,
  jday,
  propagate,
  sunPos,
} from 'satellite.js';

const EARTH_KM = 6378.137;
const SCALE = 1 / EARTH_KM;
const ORBIT_SAMPLES = 192;

const pointVertex = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vColor = color;
    vAlpha = aAlpha;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float scale = 22.0 / max(1.0, -mv.z);
    gl_PointSize = clamp(aSize * scale, 1.8, 16.0);
    if (aAlpha < 0.01) gl_PointSize = 0.0;
  }
`;

const pointFragment = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    if (vAlpha < 0.01) discard;
    vec2 p = gl_PointCoord - vec2(0.5);
    float d = length(p);
    if (d > 0.5) discard;
    float glow = smoothstep(0.5, 0.08, d);
    float core = smoothstep(0.22, 0.0, d);
    vec3 col = mix(vColor, vec3(1.0), core * 0.72);
    gl_FragColor = vec4(col, vAlpha * glow);
  }
`;

const cloudVertex = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalW;
  void main() {
    vUv = uv;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const cloudFragment = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec3 uSun;
  varying vec2 vUv;
  varying vec3 vNormalW;
  void main() {
    vec3 sample = texture2D(uMap, vUv).rgb;
    float cloud = smoothstep(0.18, 0.85, dot(sample, vec3(0.299, 0.587, 0.114)));
    float light = smoothstep(-0.15, 0.45, dot(normalize(vNormalW), normalize(uSun)));
    float alpha = cloud * (0.08 + 0.42 * light);
    if (alpha < 0.02) discard;
    gl_FragColor = vec4(vec3(0.93, 0.95, 1.0), alpha);
  }
`;

const atmoVertex = /* glsl */ `
  varying vec3 vNormalW;
  varying vec3 vWorld;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const atmoFragment = /* glsl */ `
  varying vec3 vNormalW;
  varying vec3 vWorld;
  void main() {
    vec3 viewDir = normalize(cameraPosition - vWorld);
    float fres = pow(1.0 - abs(dot(viewDir, normalize(vNormalW))), 2.6);
    gl_FragColor = vec4(0.45, 0.68, 1.0, fres * 0.95);
  }
`;

function graticule() {
  const group = new THREE.Group();
  const material = new THREE.LineBasicMaterial({
    color: 0xe7d7b2,
    transparent: true,
    opacity: 0.16,
  });
  const R = 1.004;
  const latPoints = (latDeg, segments = 96) => {
    const lat = (latDeg * Math.PI) / 180;
    const y = Math.sin(lat) * R;
    const rr = Math.cos(lat) * R;
    const pts = [];
    for (let i = 0; i <= segments; i += 1) {
      const t = (i / segments) * Math.PI * 2;
      pts.push(new THREE.Vector3(rr * Math.cos(t), y, rr * Math.sin(t)));
    }
    return pts;
  };
  const lonPoints = (lonDeg, segments = 64) => {
    const lon = (lonDeg * Math.PI) / 180;
    const pts = [];
    for (let i = 0; i <= segments; i += 1) {
      const lat = -Math.PI / 2 + (i / segments) * Math.PI;
      const cl = Math.cos(lat);
      pts.push(new THREE.Vector3(cl * Math.cos(lon) * R, Math.sin(lat) * R, -cl * Math.sin(lon) * R));
    }
    return pts;
  };
  for (let lat = -60; lat <= 60; lat += 30) {
    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(latPoints(lat)), material));
  }
  for (let lon = 0; lon < 360; lon += 30) {
    group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(lonPoints(lon)), material));
  }
  return group;
}

function ring(radius, color, opacity) {
  const pts = [];
  for (let i = 0; i <= 180; i += 1) {
    const t = (i / 180) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(t) * radius, 0, Math.sin(t) * radius));
  }
  return new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineBasicMaterial({ color, transparent: true, opacity }),
  );
}

function propagateExact(sat, date) {
  const result = propagate(sat.satrec, date);
  if (!result?.position || sat.satrec.error) {
    sat.ok = false;
    sat.t = date.getTime();
    return false;
  }
  sat.ok = true;
  sat.t = date.getTime();
  sat.x = result.position.x;
  sat.y = result.position.y;
  sat.z = result.position.z;
  sat.vx = result.velocity.x;
  sat.vy = result.velocity.y;
  sat.vz = result.velocity.z;
  return true;
}

export function createGlobe(canvas, labelHost) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.setClearColor(0x05060a, 1);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, 0.02, 200);
  camera.position.set(11.2, 6.4, 11.2);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.minDistance = 0.04;
  controls.maxDistance = 48;
  controls.autoRotate = true;
  controls.autoRotateSpeed = 0.28;
  controls.target.set(0, 0, 0);

  const labelRenderer = new CSS2DRenderer({ element: labelHost });
  labelRenderer.setSize(canvas.clientWidth, canvas.clientHeight);

  const sun = new THREE.DirectionalLight(0xfff4e5, 3.1);
  sun.position.set(8, 2, 4);
  scene.add(sun);
  scene.add(new THREE.AmbientLight(0x8ea4c8, 0.07));
  scene.add(new THREE.HemisphereLight(0x1c3358, 0x000000, 0.28));

  const loader = new THREE.TextureLoader();
  const textureUrl = (file) => new URL(`../public/textures/${file}`, import.meta.url).href;
  const dayMap = loader.load(textureUrl('earth-day.jpg'));
  const nightMap = loader.load(textureUrl('earth-night.jpg'));
  const specMap = loader.load(textureUrl('earth-water.png'));
  const bumpMap = loader.load(textureUrl('earth-topology.png'));
  const cloudMap = loader.load(textureUrl('earth-clouds.png'));
  for (const tex of [dayMap, nightMap]) {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
  }
  specMap.anisotropy = 8;
  bumpMap.anisotropy = 8;
  cloudMap.anisotropy = 8;

  const earth = new THREE.Mesh(
    new THREE.SphereGeometry(1, 96, 64),
    new THREE.MeshPhongMaterial({
      map: dayMap,
      bumpMap,
      bumpScale: 0.02,
      specularMap: specMap,
      specular: new THREE.Color('#8eb7e6'),
      shininess: 16,
      emissiveMap: nightMap,
      emissive: new THREE.Color('#ffffff'),
      emissiveIntensity: 0.85,
    }),
  );
  scene.add(earth);
  scene.add(graticule());

  const clouds = new THREE.Mesh(
    new THREE.SphereGeometry(1.012, 96, 64),
    new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: cloudMap },
        uSun: { value: new THREE.Vector3(1, 0, 0) },
      },
      vertexShader: cloudVertex,
      fragmentShader: cloudFragment,
      transparent: true,
      depthWrite: false,
    }),
  );
  scene.add(clouds);

  const atmosphere = new THREE.Mesh(
    new THREE.SphereGeometry(1.065, 64, 48),
    new THREE.ShaderMaterial({
      vertexShader: atmoVertex,
      fragmentShader: atmoFragment,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.FrontSide,
    }),
  );
  scene.add(atmosphere);
  scene.add(ring(42164 * SCALE, 0xe4c27a, 0.28));

  const starPositions = [];
  const starColors = [];
  for (let i = 0; i < 1800; i += 1) {
    const r = 55 + Math.random() * 40;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    starPositions.push(
      r * Math.sin(phi) * Math.cos(theta),
      r * Math.cos(phi),
      r * Math.sin(phi) * Math.sin(theta),
    );
    const tint = 0.75 + Math.random() * 0.25;
    const warm = Math.random();
    starColors.push(tint, tint * (0.9 + warm * 0.1), tint * (0.82 + (1 - warm) * 0.12));
  }
  const starGeom = new THREE.BufferGeometry();
  starGeom.setAttribute('position', new THREE.Float32BufferAttribute(starPositions, 3));
  starGeom.setAttribute('color', new THREE.Float32BufferAttribute(starColors, 3));
  const stars = new THREE.Points(
    starGeom,
    new THREE.PointsMaterial({
      size: 1.35,
      sizeAttenuation: false,
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    }),
  );
  scene.add(stars);

  let sats = [];
  let geometry = null;
  let points = null;
  let positions = null;
  let colors = null;
  let sizes = null;
  let alphas = null;

  const marker = new THREE.Mesh(
    new THREE.SphereGeometry(1, 18, 18),
    new THREE.MeshBasicMaterial({ color: 0xfff6df }),
  );
  const halo = new THREE.Mesh(
    new THREE.SphereGeometry(1, 18, 18),
    new THREE.MeshBasicMaterial({
      color: 0xe4c27a,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    }),
  );
  marker.visible = false;
  halo.visible = false;
  scene.add(halo);
  scene.add(marker);

  const stemPos = new Float32Array(6);
  const stemGeom = new THREE.BufferGeometry();
  stemGeom.setAttribute('position', new THREE.BufferAttribute(stemPos, 3));
  const stem = new THREE.Line(
    stemGeom,
    new THREE.LineBasicMaterial({ color: 0xf0c36a, transparent: true, opacity: 0.8 }),
  );
  stem.visible = false;
  scene.add(stem);

  const orbitPos = new Float32Array(ORBIT_SAMPLES * 3);
  const orbitGeom = new THREE.BufferGeometry();
  orbitGeom.setAttribute('position', new THREE.BufferAttribute(orbitPos, 3));
  const orbit = new THREE.Line(
    orbitGeom,
    new THREE.LineBasicMaterial({ color: 0xf2d48a, transparent: true, opacity: 0.9 }),
  );
  orbit.visible = false;
  scene.add(orbit);

  const CLOSE_KM = 40;
  const MAX_PASSES = 4;
  const passPos = new Float32Array(MAX_PASSES * 2 * 3);
  const passGeom = new THREE.BufferGeometry();
  passGeom.setAttribute('position', new THREE.BufferAttribute(passPos, 3));
  passGeom.setDrawRange(0, 0);
  const passLines = new THREE.LineSegments(
    passGeom,
    new THREE.LineBasicMaterial({
      color: 0xff7a59,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    }),
  );
  passLines.frustumCulled = false;
  passLines.renderOrder = 4;
  scene.add(passLines);
  const passGrid = new Map();
  const passPool = [];
  const passHeld = [];
  const passLit = [];
  const hot = new THREE.Color('#ff7a59');
  let passClock = 1;
  let baseColors = null;

  const tag = document.createElement('div');
  tag.className = 'sat-tag';
  const tagObject = new CSS2DObject(tag);
  tagObject.visible = false;
  scene.add(tagObject);

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const sunTarget = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const tmp2 = new THREE.Vector3();
  const poseCam = new THREE.Vector3();
  const poseTarget = new THREE.Vector3();
  const poseRadial = new THREE.Vector3();
  const poseRight = new THREE.Vector3();
  const satScene = new THREE.Vector3();
  const worldUp = new THREE.Vector3(0, 1, 0);
  let cursor = 0;
  let follow = false;
  let fly = null;
  let placeFly = null;
  const placePos = new THREE.Vector3();
  const placeUp = new THREE.Vector3(0, 1, 0);
  const placeMark = new THREE.Group();
  const placeDeck = new THREE.Group();
  placeDeck.rotation.x = -Math.PI / 2;
  const placeMat = (color, opacity) => new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const placeGold = placeMat(0xe4c27a, 0.95);
  const placeOuter = new THREE.Mesh(new THREE.RingGeometry(0.86, 0.98, 80), placeGold);
  const placeInner = new THREE.Mesh(new THREE.RingGeometry(0.38, 0.46, 56), placeMat(0xfff6df, 0.9));
  const placeGlow = new THREE.Mesh(new THREE.RingGeometry(1.05, 1.28, 80), placeMat(0xe4c27a, 0.28));
  const placeSweep = new THREE.Mesh(
    new THREE.CircleGeometry(0.84, 48, -0.18, 0.72),
    placeMat(0xf3e2bc, 0.34),
  );
  const placeTicks = [];
  for (let i = 0; i < 4; i += 1) {
    const angle = (i * Math.PI) / 2;
    const tick = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.34, 0.02), placeGold);
    tick.position.set(Math.sin(angle) * 0.64, Math.cos(angle) * 0.64, 0);
    tick.rotation.z = -angle;
    placeTicks.push(tick);
  }
  const placeBeacon = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.1, 0),
    new THREE.MeshBasicMaterial({ color: 0xfff6df, depthTest: false, depthWrite: false }),
  );
  placeBeacon.position.y = 0.2;
  const placeMast = new THREE.Mesh(
    new THREE.CylinderGeometry(0.012, 0.02, 0.62, 8),
    placeMat(0xe4c27a, 0.7),
  );
  placeMast.position.y = 0.36;
  placeDeck.add(placeGlow, placeOuter, placeInner, placeSweep, ...placeTicks);
  placeMark.add(placeDeck, placeBeacon, placeMast);
  placeMark.visible = false;
  placeMark.traverse((obj) => {
    obj.renderOrder = 6;
  });
  scene.add(placeMark);
  let placeClock = 0;
  let idle = 0;
  let orbitStamp = 0;

  function resize() {
    const width = canvas.clientWidth || canvas.parentElement.clientWidth;
    const height = canvas.clientHeight || canvas.parentElement.clientHeight;
    renderer.setSize(width, height, false);
    labelRenderer.setSize(width, height);
    camera.aspect = width / Math.max(1, height);
    camera.updateProjectionMatrix();
  }

  function setSatellites(next) {
    sats = next;
    if (geometry) geometry.dispose();
    geometry = new THREE.BufferGeometry();
    positions = new Float32Array(Math.max(1, sats.length) * 3);
    colors = new Float32Array(Math.max(1, sats.length) * 3);
    sizes = new Float32Array(Math.max(1, sats.length));
    alphas = new Float32Array(Math.max(1, sats.length));
    baseColors = new Float32Array(colors.length);
    passHeld.length = 0;
    passLit.length = 0;
    sats.forEach((sat, i) => {
      const color = new THREE.Color(sat.color);
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
      sizes[i] = sat.baseSize;
    });
    baseColors.set(colors);
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geometry.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));
    if (!points) {
      points = new THREE.Points(
        geometry,
        new THREE.ShaderMaterial({
          uniforms: {},
          vertexShader: pointVertex,
          fragmentShader: pointFragment,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          vertexColors: true,
          toneMapped: false,
        }),
      );
      points.frustumCulled = false;
      points.renderOrder = 3;
      scene.add(points);
    } else {
      points.geometry = geometry;
    }
    cursor = 0;
  }

  function sceneFromEci(ex, ey, ez, gmst, target) {
    const cos = Math.cos(gmst);
    const sin = Math.sin(gmst);
    const fx = ex * cos + ey * sin;
    const fy = ex * -sin + ey * cos;
    const fz = ez;
    target.set(fx * SCALE, fz * SCALE, -fy * SCALE);
    return target;
  }

  function writePosition(sat, date, gmst, index) {
    const dt = sat.t ? (date.getTime() - sat.t) / 1000 : 0;
    const ex = sat.x + sat.vx * dt;
    const ey = sat.y + sat.vy * dt;
    const ez = sat.z + sat.vz * dt;
    sceneFromEci(ex, ey, ez, gmst, tmp);
    positions[index * 3] = tmp.x;
    positions[index * 3 + 1] = tmp.y;
    positions[index * 3 + 2] = tmp.z;
    return { ex, ey, ez };
  }

  function refreshBudget(date, timeScale) {
    const n = sats.length;
    if (!n) return;
    const budget = Math.min(n, Math.ceil(280 * Math.max(1, timeScale / 25)));
    let left = budget;
    let scanned = 0;
    while (left > 0 && scanned < n) {
      const sat = sats[cursor];
      cursor = (cursor + 1) % n;
      scanned += 1;
      const age = sat.t ? Math.abs(date.getTime() - sat.t) / 1000 : Infinity;
      if (age > 12) {
        propagateExact(sat, date);
        left -= 1;
      }
    }
  }

  function updateOrbit(sat, date) {
    const gmst = gstime(date);
    const step = (sat.periodMin * 60 * 1000) / (ORBIT_SAMPLES - 1);
    const start = date.getTime();
    for (let i = 0; i < ORBIT_SAMPLES; i += 1) {
      const when = new Date(start + step * i);
      const result = propagate(sat.satrec, when);
      if (!result?.position) {
        orbitPos[i * 3] = 0;
        orbitPos[i * 3 + 1] = 0;
        orbitPos[i * 3 + 2] = 0;
        continue;
      }
      sceneFromEci(result.position.x, result.position.y, result.position.z, gmst, tmp);
      orbitPos[i * 3] = tmp.x;
      orbitPos[i * 3 + 1] = tmp.y;
      orbitPos[i * 3 + 2] = tmp.z;
    }
    orbitGeom.attributes.position.needsUpdate = true;
    orbit.visible = true;
    orbitStamp = date.getTime();
  }

  function occluded(satPos) {
    tmp2.copy(satPos).sub(camera.position);
    const denom = tmp2.lengthSq();
    if (denom < 1e-6) return false;
    const t = THREE.MathUtils.clamp(-camera.position.dot(tmp2) / denom, 0, 1);
    tmp.copy(camera.position).addScaledVector(tmp2, t);
    return tmp.length() < 0.99 && t > 0.02 && t < 0.98;
  }

  function cellKey(ix, iy, iz) {
    return (ix + 10000) + (iy + 10000) * 20000 + (iz + 10000) * 400000000;
  }

  function resetPassGrid() {
    for (const list of passGrid.values()) {
      list.length = 0;
      passPool.push(list);
    }
    passGrid.clear();
  }

  function passBucket(key) {
    let list = passGrid.get(key);
    if (!list) {
      list = passPool.pop() || [];
      passGrid.set(key, list);
    }
    return list;
  }

  function unlightPasses() {
    if (!baseColors) return;
    for (let n = 0; n < passLit.length; n += 1) {
      const i = passLit[n];
      colors[i * 3] = baseColors[i * 3];
      colors[i * 3 + 1] = baseColors[i * 3 + 1];
      colors[i * 3 + 2] = baseColors[i * 3 + 2];
    }
    passLit.length = 0;
  }

  function considerPass(i, j, found) {
    const ax = positions[i * 3];
    const ay = positions[i * 3 + 1];
    const az = positions[i * 3 + 2];
    const bx = positions[j * 3];
    const by = positions[j * 3 + 1];
    const bz = positions[j * 3 + 2];
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const km = Math.hypot(dx, dy, dz) * EARTH_KM;
    if (km > CLOSE_KM || km === 0) return;
    const a = sats[i];
    const b = sats[j];
    if (!Number.isFinite(a.vx) || !Number.isFinite(b.vx)) return;
    sceneFromEci(a.vx, a.vy, a.vz, passGmst, tmp);
    const avx = tmp.x;
    const avy = tmp.y;
    const avz = tmp.z;
    sceneFromEci(b.vx, b.vy, b.vz, passGmst, tmp);
    const rv = Math.hypot(tmp.x - avx, tmp.y - avy, tmp.z - avz) * EARTH_KM;
    if (rv < 0.4) return;
    const closing = dx * (tmp.x - avx) + dy * (tmp.y - avy) + dz * (tmp.z - avz) < 0;
    found.push({ i, j, km, closing, a, b });
  }

  let passGmst = 0;

  function refreshPasses(gmst) {
    passGmst = gmst;
    unlightPasses();
    passHeld.length = 0;
    if (!positions || sats.length < 2) {
      passHeld.total = 0;
      return;
    }
    const cell = CLOSE_KM * SCALE;
    resetPassGrid();
    for (let i = 0; i < sats.length; i += 1) {
      const sat = sats[i];
      if (!sat.visible || !sat.ok || !sat.t || alphas[i] < 0.01) continue;
      const ix = Math.floor(positions[i * 3] / cell);
      const iy = Math.floor(positions[i * 3 + 1] / cell);
      const iz = Math.floor(positions[i * 3 + 2] / cell);
      passBucket(cellKey(ix, iy, iz)).push(i);
    }
    const found = [];
    for (const [key, list] of passGrid) {
      const iz = Math.floor(key / 400000000) - 10000;
      const rem = key % 400000000;
      const iy = Math.floor(rem / 20000) - 10000;
      const ix = (rem % 20000) - 10000;
      for (let a = 0; a < list.length; a += 1) {
        for (let b = a + 1; b < list.length; b += 1) considerPass(list[a], list[b], found);
      }
      for (let dx = 0; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dz = -1; dz <= 1; dz += 1) {
            if (dx === 0 && (dy < 0 || (dy === 0 && dz <= 0))) continue;
            const other = passGrid.get(cellKey(ix + dx, iy + dy, iz + dz));
            if (!other) continue;
            for (let a = 0; a < list.length; a += 1) {
              for (let b = 0; b < other.length; b += 1) considerPass(list[a], other[b], found);
            }
          }
        }
      }
    }
    found.sort((p, q) => p.km - q.km);
    passHeld.total = found.length;
    for (let n = 0; n < found.length && n < MAX_PASSES; n += 1) passHeld.push(found[n]);
  }

  function drawPasses() {
    unlightPasses();
    let count = 0;
    for (let n = 0; n < passHeld.length; n += 1) {
      const pass = passHeld[n];
      const i = pass.i;
      const j = pass.j;
      if (!sats[i]?.visible || !sats[j]?.visible || alphas[i] < 0.01 || alphas[j] < 0.01) continue;
      const o = count * 6;
      passPos[o] = positions[i * 3];
      passPos[o + 1] = positions[i * 3 + 1];
      passPos[o + 2] = positions[i * 3 + 2];
      passPos[o + 3] = positions[j * 3];
      passPos[o + 4] = positions[j * 3 + 1];
      passPos[o + 5] = positions[j * 3 + 2];
      pass.km = Math.hypot(passPos[o + 3] - passPos[o], passPos[o + 4] - passPos[o + 1], passPos[o + 5] - passPos[o + 2]) * EARTH_KM;
      sizes[i] = Math.max(sizes[i], sats[i].baseSize * 2.2);
      sizes[j] = Math.max(sizes[j], sats[j].baseSize * 2.2);
      for (const index of [i, j]) {
        colors[index * 3] = hot.r;
        colors[index * 3 + 1] = hot.g;
        colors[index * 3 + 2] = hot.b;
        passLit.push(index);
      }
      count += 1;
    }
    passGeom.setDrawRange(0, count * 2);
    passGeom.attributes.position.needsUpdate = true;
    passLines.material.opacity = 0.55 + 0.4 * Math.abs(Math.sin(performance.now() / 180));
    if (geometry && passLit.length) geometry.attributes.color.needsUpdate = true;
  }

  function update(date, timeScale, selected, hovered) {
    const dt = 1 / 60;
    idle += dt;
    controls.autoRotate = idle > 6 && !follow && !fly && window.matchMedia('(prefers-reduced-motion: reduce)').matches === false;
    controls.update();
    clouds.rotation.y += 0.00015;

    const gmst = gstime(date);
    const sunEci = sunPos(jday(date)).rsun;
    const sunEcf = eciToEcf(sunEci, gmst);
    sunTarget.set(sunEcf.x, sunEcf.z, -sunEcf.y).normalize();
    sun.position.copy(sunTarget).multiplyScalar(14);
    clouds.material.uniforms.uSun.value.copy(sunTarget);

    if (sats.length) refreshBudget(date, timeScale);

    let selectedSat = null;
    let hoveredSat = null;
    for (let i = 0; i < sats.length; i += 1) {
      const sat = sats[i];
      const show = (sat.visible || sat.norad === selected) && sat.ok && sat.t;
      if (show) writePosition(sat, date, gmst, i);
      alphas[i] = show ? sat.baseAlpha : 0;
      let size = sat.baseSize;
      if (selected && sat.norad === selected) {
        size *= 2.5;
        selectedSat = sat;
      } else if (hovered && sat.norad === hovered) {
        size *= 1.55;
        hoveredSat = sat;
      }
      sizes[i] = size;
    }
    passClock += dt;
    if (passClock > 0.4) {
      passClock = 0;
      refreshPasses(gmst);
    }
    drawPasses();
    if (geometry && sats.length) {
      geometry.attributes.position.needsUpdate = true;
      geometry.attributes.aAlpha.needsUpdate = true;
      geometry.attributes.aSize.needsUpdate = true;
    }

    const live = {};
    const describe = (sat) => {
      if (!sat?.ok) return null;
      const dtSec = sat.t ? (date.getTime() - sat.t) / 1000 : 0;
      const eci = {
        x: sat.x + sat.vx * dtSec,
        y: sat.y + sat.vy * dtSec,
        z: sat.z + sat.vz * dtSec,
      };
      const geo = eciToGeodetic(eci, gmst);
      return {
        lat: degreesLat(geo.latitude),
        lon: degreesLong(geo.longitude),
        alt: geo.height,
        speed: Math.hypot(sat.vx, sat.vy, sat.vz),
      };
    };

    if (selectedSat) {
      if (follow) propagateExact(selectedSat, date);
      live.selected = describe(selectedSat);
      sceneFromEci(
        selectedSat.x + selectedSat.vx * ((date.getTime() - selectedSat.t) / 1000),
        selectedSat.y + selectedSat.vy * ((date.getTime() - selectedSat.t) / 1000),
        selectedSat.z + selectedSat.vz * ((date.getTime() - selectedSat.t) / 1000),
        gmst,
        tmp,
      );
      const radius = Math.max(0.012, camera.position.length() * 0.0032);
      marker.visible = true;
      halo.visible = true;
      marker.position.copy(tmp);
      halo.position.copy(tmp);
      marker.scale.setScalar(radius);
      halo.scale.setScalar(radius * 2.3);
      const surface = tmp.clone().normalize();
      stemPos[0] = surface.x * 1.01;
      stemPos[1] = surface.y * 1.01;
      stemPos[2] = surface.z * 1.01;
      stemPos[3] = tmp.x;
      stemPos[4] = tmp.y;
      stemPos[5] = tmp.z;
      stemGeom.attributes.position.needsUpdate = true;
      stem.visible = true;
      satScene.copy(tmp);
      const hidden = occluded(tmp);
      tagObject.visible = !hidden;
      tagObject.position.copy(satScene);
      tag.textContent = selectedSat.name;
      if (date.getTime() - orbitStamp > 4000) updateOrbit(selectedSat, date);
      frameObject(satScene, poseCam, poseTarget);
      if (follow) {
        const zoomed = THREE.MathUtils.clamp(
          camera.position.distanceTo(controls.target),
          controls.minDistance,
          controls.maxDistance,
        );
        frameObject(satScene, poseCam, poseTarget, zoomed);
        camera.position.copy(poseCam);
        controls.target.copy(poseTarget);
        camera.lookAt(controls.target);
      }
    } else {
      marker.visible = false;
      halo.visible = false;
      stem.visible = false;
      orbit.visible = false;
      tagObject.visible = false;
      fly = null;
    }
    if (placeMark.visible) {
      placeMark.scale.setScalar(Math.max(0.01, camera.position.length() * 0.0026));
      placeClock += dt;
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const pulse = reduceMotion ? 1 : 1 + Math.sin(placeClock * 2.4) * 0.045;
      placeGlow.scale.setScalar(pulse);
      placeBeacon.rotation.y += reduceMotion ? 0 : dt * 0.8;
      placeSweep.rotation.z = reduceMotion ? 0.4 : -placeClock * 1.35;
    }
    if (placeFly && !fly) {
      placeFly.t = Math.min(1, placeFly.t + dt / 1.15);
      const k = placeFly.t * placeFly.t * (3 - 2 * placeFly.t);
      const dest = placePos.clone().add(placeFly.offset.clone().multiplyScalar(placeFly.distance));
      camera.position.lerpVectors(placeFly.from, dest, k);
      controls.target.lerpVectors(placeFly.fromTarget, placePos, k);
      if (placeFly.t >= 1) placeFly = null;
    }
    if (hoveredSat) live.hovered = { sat: hoveredSat, ...describe(hoveredSat) };
    live.passes = passHeld.filter((pass) => pass.a?.visible && pass.b?.visible && pass.km <= CLOSE_KM + 10);
    live.passTotal = passHeld.total || 0;

    renderer.render(scene, camera);
    labelRenderer.render(scene, camera);
    return live;
  }

  function pick(clientX, clientY) {
    if (!points || !sats.length) return null;
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    raycaster.params.Points.threshold = Math.max(0.012, camera.position.length() * 0.0075);
    const hits = raycaster.intersectObject(points, false);
    for (const hit of hits) {
      const sat = sats[hit.index];
      if (sat?.visible && sat.ok) return sat;
    }
    return null;
  }

  function setPlace(latDeg, lonDeg) {
    const ecf = geodeticToEcf({
      latitude: (latDeg * Math.PI) / 180,
      longitude: (lonDeg * Math.PI) / 180,
      height: 40,
    });
    placePos.set(ecf.x * SCALE, ecf.z * SCALE, -ecf.y * SCALE);
    placeMark.position.copy(placePos);
    placeMark.quaternion.setFromUnitVectors(placeUp, placePos.clone().normalize());
    placeMark.visible = true;
    frameObject(placePos, poseCam, poseTarget);
    idle = 0;
    controls.autoRotate = false;
    camera.position.copy(poseCam);
    controls.target.copy(poseTarget);
    camera.lookAt(controls.target);
    controls.update();
    fly = null;
    placeFly = null;
    follow = false;
  }

  function viewShift(standOff) {
    const width = canvas.clientWidth || 1;
    const height = canvas.clientHeight || 1;
    let left = 0;
    let right = width;
    const panel = document.querySelector('.panel');
    if (panel && document.documentElement.dataset.menu === 'open') {
      const box = panel.getBoundingClientRect();
      if (box.right > 24 && box.left < width * 0.5 && box.bottom > height * 0.55) left = Math.max(left, box.right);
    }
    const filters = document.querySelector('#filters');
    if (filters && document.documentElement.dataset.filters === 'open' && document.documentElement.dataset.passes !== 'open') {
      const box = filters.getBoundingClientRect();
      if (box.right > 24 && box.left < width * 0.55 && box.bottom > height * 0.35) left = Math.max(left, box.right);
    }
    const detail = document.querySelector('#detail');
    if (detail && !detail.hidden) {
      const box = detail.getBoundingClientRect();
      const sideCard = box.top < height * 0.2 && box.left > width * 0.4 && box.bottom > height * 0.45;
      if (sideCard) right = Math.min(right, box.left);
    }
    if (right - left < 80) return 0;
    const deltaPx = (left + right) / 2 - width / 2;
    const fov = (camera.fov * Math.PI) / 180;
    const worldPerPx = (2 * Math.tan(fov / 2) * standOff) / height;
    return -deltaPx * worldPerPx;
  }

  function frameObject(satPos, outCam, outTarget, distance) {
    poseRadial.copy(satPos);
    if (poseRadial.lengthSq() < 1e-6) poseRadial.set(0, 1, 0);
    else poseRadial.normalize();
    const standOff = distance ?? THREE.MathUtils.clamp(0.16 + Math.max(0, satPos.length() - 1) * 0.05, 0.16, 0.48);
    poseRight.crossVectors(worldUp, poseRadial);
    if (poseRight.lengthSq() < 1e-6) poseRight.set(1, 0, 0);
    else poseRight.normalize();
    const shift = viewShift(standOff);
    outTarget.copy(satPos).addScaledVector(poseRight, shift);
    outCam.copy(satPos).addScaledVector(poseRadial, standOff).addScaledVector(poseRight, shift);
  }

  function focus(sat, date = new Date()) {
    if (!sat) return;
    placeFly = null;
    propagateExact(sat, date);
    if (!sat.ok) return;
    const gmst = gstime(date);
    sceneFromEci(sat.x, sat.y, sat.z, gmst, tmp);
    frameObject(tmp, poseCam, poseTarget);
    idle = 0;
    controls.autoRotate = false;
    camera.position.copy(poseCam);
    controls.target.copy(poseTarget);
    camera.lookAt(controls.target);
    controls.update();
    fly = null;
  }

  function setFollow(next) {
    follow = next;
    idle = 0;
  }

  function poke() {
    idle = 0;
  }

  function zoomBy(scale) {
    const offset = camera.position.clone().sub(controls.target);
    const distance = offset.length();
    if (distance < 1e-6) return;
    const next = THREE.MathUtils.clamp(distance * scale, controls.minDistance, controls.maxDistance);
    offset.multiplyScalar(next / distance);
    camera.position.copy(controls.target).add(offset);
    idle = 0;
    controls.update();
  }

  function cameraRangeKm() {
    return camera.position.length() * EARTH_KM;
  }

  function resetView() {
    follow = false;
    fly = null;
    placeFly = null;
    placeMark.visible = false;
    controls.target.set(0, 0, 0);
    camera.position.set(11.2, 6.4, 11.2);
    controls.update();
    idle = 0;
  }

  resize();
  return {
    resize,
    setSatellites,
    update,
    pick,
    focus,
    setPlace,
    setFollow,
    poke,
    cameraRangeKm,
    zoomBy,
    resetView,
    isFollowing: () => follow,
  };
}
