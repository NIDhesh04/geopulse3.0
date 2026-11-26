import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';

/* ==========================================================================
   Real OpenStreetMap Jaipur Directed Road-Graph Extractor
   Downloads real z14 OpenFreeMap (OpenStreetMap Planet) vector tiles for
   Jaipur, matches real street names from `transportation_name`, snaps
   planar intersections across tile boundaries, contracts degree-2 shape
   vertices while preserving EXACT Haversine geodesic distances, enforces
   OSM `oneway` rules, extracts the largest Strongly Connected Component,
   and binds canonical Jaipur landmarks (plus Maniharon Ka Rasta, Joshi Marg,
   etc.) to their nearest real OSM intersections.
   ========================================================================== */

const DRIVABLE = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor']);
const CLS_RANK = { motorway: 6, trunk: 5, primary: 4, secondary: 3, tertiary: 2, minor: 1 };

const JAIPUR_LANDMARKS = [
  { id: 'J_SODALA', name: 'Sodala Sabzi Mandi (Ajmer Rd)', zone: 'West Corridor', lng: 75.774254, lat: 26.906815 },
  { id: 'J_CIVIL_LINES', name: 'Civil Lines Metro (Jacob Rd)', zone: 'Central Civil', lng: 75.783589, lat: 26.909357 },
  { id: 'J_GOVT_HOSTEL', name: 'Govt. Hostel Circle (MI Rd)', zone: 'MI Road', lng: 75.801178, lat: 26.916708 },
  { id: 'J_PANCH_BATTI', name: 'Panch Batti (MI Road)', zone: 'MI Road', lng: 75.809126, lat: 26.916079 },
  { id: 'J_AJMERI_GATE', name: 'Ajmeri Gate (MI Rd / Kishanpole)', zone: 'Pink City', lng: 75.816836, lat: 26.91535 },
  { id: 'J_NEW_GATE', name: 'New Gate (Chaura Rasta)', zone: 'Pink City', lng: 75.822046, lat: 26.916112 },
  { id: 'J_SANGANERI_GT', name: 'Sanganeri Gate (Johari Bazar)', zone: 'Pink City', lng: 75.828178, lat: 26.91671 },
  { id: 'J_GHAT_GATE', name: 'Ghat Gate (Agra Road)', zone: 'Pink City', lng: 75.836201, lat: 26.9156 },
  { id: 'J_BADI_CHP', name: 'Badi Chaupar (Hawa Mahal)', zone: 'Pink City', lng: 75.827145, lat: 26.923812 },
  { id: 'J_TRIPOLIA', name: 'Tripolia Bazar (City Palace)', zone: 'Pink City', lng: 75.822282, lat: 26.924326 },
  { id: 'J_CHHOTI_CHP', name: 'Chhoti Chaupar (Chandpole)', zone: 'Pink City', lng: 75.814723, lat: 26.924817 },
  { id: 'J_CHANDPOLE', name: 'Chandpole Gate', zone: 'Pink City', lng: 75.806233, lat: 26.925469 },
  { id: 'J_MANIHARON_RASTA', name: 'Maniharon Ka Rasta (Tripolia)', zone: 'Pink City', lng: 75.8206, lat: 26.9222, preferredStreet: 'Maniharon Ka Rasta' },
  { id: 'J_JOSHI_MARG', name: 'Joshi Marg (Jhotwara)', zone: 'North-West', lng: 75.7525, lat: 26.9425, preferredStreet: 'Joshi Marg' },
  { id: 'J_STATUE_CIR', name: 'Statue Circle (C-Scheme)', zone: 'C-Scheme', lng: 75.805422, lat: 26.908025 },
  { id: 'J_CENTRAL_PARK', name: 'Ahinsa / Central Park', zone: 'C-Scheme', lng: 75.809597, lat: 26.905798 },
  { id: 'J_SMS_HOSPITAL', name: 'SMS Civic Hub (JLN Marg)', zone: 'Central Hub', lng: 75.815765, lat: 26.905449 },
  { id: 'J_ALBERT_HALL', name: 'Albert Hall / Ram Niwas', zone: 'Central Hub', lng: 75.820134, lat: 26.911272 },
  { id: 'J_NARAYAN_SGH', name: 'Narayan Singh Circle', zone: 'Tonk Road', lng: 75.813537, lat: 26.899313 },
  { id: 'J_RAMBAGH', name: 'Rambagh Circle (Tonk Rd)', zone: 'Tonk Road', lng: 75.808115, lat: 26.897035 },
  { id: 'J_BAIS_GODAM', name: 'Bais Godam Circle', zone: 'Central Civil', lng: 75.792103, lat: 26.902444 },
  { id: 'J_VAISHALI', name: 'Vaishali Nagar (Amrapali Cir)', zone: 'West Corridor', lng: 75.744562, lat: 26.912404 },
  { id: 'J_QUEENS_RD', name: 'Queens Road / Purani Chungi', zone: 'West Corridor', lng: 75.757288, lat: 26.909539 },
  { id: 'J_RAILWAY_STN', name: 'Jaipur Junction Railway Stn', zone: 'Bani Park', lng: 75.78584, lat: 26.919523 },
  { id: 'J_SINDHI_CAMP', name: 'Sindhi Camp Bus Terminal', zone: 'Station Rd', lng: 75.799146, lat: 26.92309 },
  { id: 'J_KHASA_KOTHI', name: 'Khasa Kothi Circle', zone: 'Station Rd', lng: 75.792609, lat: 26.91963 },
  { id: 'J_COLLECTORATE', name: 'Collectorate Circle (Bani Park)', zone: 'Bani Park', lng: 75.794426, lat: 26.928357 },
  { id: 'J_SHASTRI_NGR', name: 'Shastri Nagar Circle', zone: 'North Jaipur', lng: 75.798295, lat: 26.941159 },
  { id: 'J_JHOTWARA', name: 'Jhotwara Industrial Pulia', zone: 'North-West', lng: 75.754487, lat: 26.939505 },
  { id: 'J_VIDYADHAR', name: 'Vidyadhar Nagar Central', zone: 'North Jaipur', lng: 75.778372, lat: 26.952604 },
  { id: 'J_RAJA_PARK', name: 'Raja Park (Panchwati Circle)', zone: 'East Jaipur', lng: 75.830498, lat: 26.899079 },
  { id: 'J_TRANSPORT_NGR', name: 'Transport Nagar Circle', zone: 'East Jaipur', lng: 75.847471, lat: 26.909211 },
  { id: 'J_JAWAHAR_NGR', name: 'Jawahar Nagar Bypass', zone: 'East Jaipur', lng: 75.838539, lat: 26.887086 },
  { id: 'J_BIRLA_MANDIR', name: 'Birla Mandir / Gandhi Circle', zone: 'JLN Marg', lng: 75.815064, lat: 26.891797 },
  { id: 'J_RU_GATE', name: 'Rajasthan University Gate', zone: 'JLN Marg', lng: 75.814848, lat: 26.88339 },
  { id: 'J_LAL_KOTHI', name: 'Lal Kothi / Tonk Phatak', zone: 'Tonk Road', lng: 75.802426, lat: 26.891105 },
  { id: 'J_GANDHI_NGR', name: 'Gandhi Nagar Mod', zone: 'Tonk Road', lng: 75.804591, lat: 26.883166 },
  { id: 'J_GOPALPURA', name: 'Gopalpura Bypass Mode', zone: 'South Tonk Rd', lng: 75.798039, lat: 26.866675 },
  { id: 'J_OTS_CHOURAHA', name: 'OTS Chouraha (JLN Marg)', zone: 'JLN Marg', lng: 75.813222, lat: 26.870785 },
  { id: 'J_FORTIS_WTP', name: 'WTP / Fortis Escorts (Malviya Ngr)', zone: 'Malviya Nagar', lng: 75.806036, lat: 26.853753 },
  { id: 'J_APEX_CIRCLE', name: 'Malviya Nagar / Apex Circle', zone: 'Malviya Nagar', lng: 75.826135, lat: 26.860561 },
  { id: 'J_DURGAPURA', name: 'Durgapura Flyover (Tonk Rd)', zone: 'South Tonk Rd', lng: 75.792975, lat: 26.852235 },
  { id: 'J_JAWAHAR_CIR', name: 'Jawahar Circle (JLN Marg)', zone: 'South Hub', lng: 75.800331, lat: 26.841813 },
  { id: 'J_AIRPORT_T2', name: 'Jaipur Airport T2 (Sanganer)', zone: 'Airport', lng: 75.807531, lat: 26.82865 },
  { id: 'J_MANSAROVAR_N', name: 'Mansarovar Metro (New Sanganer)', zone: 'Mansarovar', lng: 75.751796, lat: 26.879342 },
  { id: 'J_GURJAR_THADI', name: 'Gurjar Ki Thadi', zone: 'Mansarovar', lng: 75.772187, lat: 26.881606 },
  { id: 'J_SHYAM_NGR', name: 'Shyam Nagar Metro', zone: 'West Corridor', lng: 75.768636, lat: 26.89449 },
  { id: 'J_RIDHI_SIDHI', name: 'Ridhi Sidhi Circle', zone: 'Gopalpura', lng: 75.78236, lat: 26.873116 },
  { id: 'J_TRIVENI', name: 'Triveni Nagar Chouraha', zone: 'Gopalpura', lng: 75.789193, lat: 26.869172 },
  { id: 'J_MANSAROVAR_S', name: 'Mansarovar VT Road', zone: 'Mansarovar', lng: 75.762596, lat: 26.858377 },
  { id: 'J_SUBHASH', name: 'Subhash Chowk (Amer Rd)', zone: 'Old City North', lng: 75.829485, lat: 26.931461 },
  { id: 'J_ZORAWAR', name: 'Zorawar Singh Gate', zone: 'Old City North', lng: 75.8328, lat: 26.937199 },
  { id: 'J_SURAJPOLE', name: 'Surajpole Gate', zone: 'Pink City', lng: 75.839622, lat: 26.924386 },
  { id: 'J_JAL_MAHAL', name: 'Jal Mahal Promenade', zone: 'Amer Road', lng: 75.844097, lat: 26.950072 },
];

function lngLatToTile(lng, lat, z) {
  const n = 2 ** z;
  const x = Math.floor(((lng + 180) / 360) * n);
  const rad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
  return { x, y };
}

function tilePxToLngLat(px, py, tx, ty, z, extent) {
  const n = 2 ** z;
  const lng = ((tx + px / extent) / n) * 360 - 180;
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - 2 * (ty + py / extent) / n)));
  const lat = (latRad * 180) / Math.PI;
  return [lng, lat];
}

function haversineMeters(a, b) {
  const R = 6371000;
  const toRad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * toRad;
  const dLng = (b[0] - a[0]) * toRad;
  const lat1 = a[1] * toRad;
  const lat2 = b[1] * toRad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

function simplifyPolyline(pts, tolDeg = 0.000035) {
  if (pts.length <= 2) return pts;
  const out = [pts[0]];
  let last = pts[0];
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= tolDeg) {
      out.push(p);
      last = p;
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

function nearestZone(lng, lat) {
  let best = 'Jaipur';
  let bestD = Infinity;
  for (const lm of JAIPUR_LANDMARKS) {
    const d = Math.hypot(lm.lng - lng, lm.lat - lat);
    if (d < bestD) {
      bestD = d;
      best = lm.zone;
    }
  }
  return best;
}

async function main() {
  // Fetch latest tile URL template from OpenFreeMap TileJSON
  const tjRes = await fetch('https://tiles.openfreemap.org/planet');
  if (!tjRes.ok) throw new Error(`OpenFreeMap TileJSON HTTP ${tjRes.status}`);
  const tj = await tjRes.json();
  const tileUrlTpl = tj.tiles[0];
  console.log('Using OpenFreeMap OSM Planet tiles:', tileUrlTpl);

  const tl = lngLatToTile(75.736, 26.954, 14);
  const br = lngLatToTile(75.850, 26.827, 14);
  const tiles = [];
  for (let x = tl.x; x <= br.x; x++) {
    for (let y = tl.y; y <= br.y; y++) tiles.push([x, y]);
  }
  console.log(`Downloading ${tiles.length} z14 OpenStreetMap tiles covering Jaipur...`);

  const nameGrid = new Map();
  const nameCell = (lng, lat) => `${Math.round(lng / 0.0004)}_${Math.round(lat / 0.0004)}`;
  const rawWays = [];

  for (let i = 0; i < tiles.length; i += 10) {
    await Promise.all(
      tiles.slice(i, i + 10).map(async ([tx, ty]) => {
        const url = tileUrlTpl.replace('{z}', '14').replace('{x}', String(tx)).replace('{y}', String(ty));
        const r = await fetch(url);
        if (!r.ok) return;
        let buf = Buffer.from(await r.arrayBuffer());
        if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf);
        const tile = new VectorTile(new PbfReader(buf));

        const tname = tile.layers.transportation_name;
        if (tname) {
          const ext = tname.extent || 4096;
          for (let k = 0; k < tname.length; k++) {
            const f = tname.feature(k);
            const name = f.properties['name:en'] || f.properties.name;
            if (!name) continue;
            const cls = String(f.properties.class || '');
            for (const ring of f.loadGeometry()) {
              for (const pt of ring) {
                const [lng, lat] = tilePxToLngLat(pt.x, pt.y, tx, ty, 14, ext);
                const ck = nameCell(lng, lat);
                if (!nameGrid.has(ck)) nameGrid.set(ck, []);
                nameGrid.get(ck).push({ name: String(name).trim(), cls, lng, lat });
              }
            }
          }
        }

        const trans = tile.layers.transportation;
        if (trans) {
          const ext = trans.extent || 4096;
          for (let k = 0; k < trans.length; k++) {
            const f = trans.feature(k);
            const cls = String(f.properties.class || '');
            if (!DRIVABLE.has(cls)) continue;
            const oneway = Number(f.properties.oneway || 0);
            for (const ring of f.loadGeometry()) {
              if (ring.length < 2) continue;
              rawWays.push({
                cls,
                oneway,
                pts: ring.map((p) => tilePxToLngLat(p.x, p.y, tx, ty, 14, ext)),
              });
            }
          }
        }
      })
    );
  }

  function lookupName(lng, lat, cls) {
    const gx = Math.round(lng / 0.0004);
    const gy = Math.round(lat / 0.0004);
    let best = null;
    let bestD = 0.0005;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const arr = nameGrid.get(`${gx + dx}_${gy + dy}`);
        if (!arr) continue;
        for (const item of arr) {
          const d = Math.hypot(item.lng - lng, item.lat - lat) * (item.cls === cls ? 0.65 : 1.0);
          if (d < bestD) {
            bestD = d;
            best = item.name;
          }
        }
      }
    }
    return best;
  }

  // Planar intersection snapping at ~18m grid cell (cleanly stitches tile boundaries & crossings)
  const Q = 0.00018;
  const ptKey = (lng, lat) => `${Math.round(lng / Q)}_${Math.round(lat / Q)}`;
  const nodeCoords = new Map();
  const edgeMap = new Map();

  function regNode(lng, lat) {
    const k = ptKey(lng, lat);
    const rec = nodeCoords.get(k);
    if (rec) {
      rec[0] += lng;
      rec[1] += lat;
      rec[2] += 1;
    } else {
      nodeCoords.set(k, [lng, lat, 1]);
    }
    return k;
  }

  // Keep ALL named minor streets city-wide + ALL minor streets inside Jaipur's main urban neighborhoods
  function keepMinor(lng, lat, name) {
    if (name) return true;
    // Pink City + MI Road + C-Scheme + Civil Lines + Sodala + Bani Park + Raja Park + Rambagh
    if (lng >= 75.770 && lng <= 75.840 && lat >= 26.893 && lat <= 26.935) return true;
    // Jhotwara / Joshi Marg / Vaishali Nagar
    if (lng >= 75.740 && lng <= 75.772 && lat >= 26.904 && lat <= 26.950) return true;
    // Tonk Rd / Gopalpura / Malviya Nagar
    if (lng >= 75.785 && lng <= 75.830 && lat >= 26.850 && lat <= 26.893) return true;
    return false;
  }

  for (const w of rawWays) {
    const pts = w.pts;
    let prevK = regNode(pts[0][0], pts[0][1]);
    let segCoords = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const k = regNode(pts[i][0], pts[i][1]);
      segCoords.push(pts[i]);
      if (k !== prevK) {
        let dist = 0;
        for (let j = 1; j < segCoords.length; j++) dist += haversineMeters(segCoords[j - 1], segCoords[j]);
        if (dist >= 3) {
          const mid = segCoords[Math.floor(segCoords.length / 2)];
          const name = lookupName(mid[0], mid[1], w.cls);
          if (w.cls !== 'minor' || keepMinor(mid[0], mid[1], name)) {
            const addDir = (u, v, cArr) => {
              const ek = `${u}|${v}`;
              const ex = edgeMap.get(ek);
              if (!ex || CLS_RANK[w.cls] > CLS_RANK[ex.cls] || (!ex.name && name)) {
                edgeMap.set(ek, {
                  u,
                  v,
                  cls: ex ? (CLS_RANK[w.cls] >= CLS_RANK[ex.cls] ? w.cls : ex.cls) : w.cls,
                  coords: cArr,
                  dist,
                  name: name || ex?.name || null,
                });
              }
            };
            if (w.oneway === 1) addDir(prevK, k, segCoords);
            else if (w.oneway === -1) addDir(k, prevK, [...segCoords].reverse());
            else {
              addDir(prevK, k, segCoords);
              addDir(k, prevK, [...segCoords].reverse());
            }
          }
        }
        prevK = k;
        segCoords = [pts[i]];
      }
    }
  }

  // Iteratively prune unnamed degree-1 dead-end spurs
  let pruned = 1;
  while (pruned > 0) {
    pruned = 0;
    const nbrs = new Map();
    const hasNamed = new Set();
    for (const e of edgeMap.values()) {
      if (!nbrs.has(e.u)) nbrs.set(e.u, new Set());
      if (!nbrs.has(e.v)) nbrs.set(e.v, new Set());
      nbrs.get(e.u).add(e.v);
      nbrs.get(e.v).add(e.u);
      if (e.name) {
        hasNamed.add(e.u);
        hasNamed.add(e.v);
      }
    }
    const dead = new Set();
    for (const [n, s] of nbrs.entries()) {
      if (s.size <= 1 && !hasNamed.has(n)) dead.add(n);
    }
    for (const [ek, e] of [...edgeMap.entries()]) {
      if (dead.has(e.u) || dead.has(e.v)) {
        edgeMap.delete(ek);
        pruned++;
      }
    }
  }

  // Contract degree-2 pass-through vertices while preserving exact Haversine distances & polylines
  function contractDeg2() {
    let merged = 0;
    const undir = new Map();
    for (const e of edgeMap.values()) {
      if (!undir.has(e.u)) undir.set(e.u, new Set());
      if (!undir.has(e.v)) undir.set(e.v, new Set());
      undir.get(e.u).add(e.v);
      undir.get(e.v).add(e.u);
    }
    const removed = new Set();
    for (const [v, nset] of undir.entries()) {
      if (nset.size !== 2) continue;
      const [a, b] = [...nset];
      if (removed.has(a) || removed.has(b)) continue;
      const eab1 = edgeMap.get(`${a}|${v}`);
      const eab2 = edgeMap.get(`${v}|${b}`);
      const eba1 = edgeMap.get(`${b}|${v}`);
      const eba2 = edgeMap.get(`${v}|${a}`);
      const fwdOk = Boolean(eab1 && eab2);
      const bwdOk = Boolean(eba1 && eba2);
      if (!fwdOk && !bwdOk) continue;
      if ((eab1 && !eab2) || (!eab1 && eab2) || (eba1 && !eba2) || (!eba1 && eba2)) continue;
      if (fwdOk && (eab1.cls !== eab2.cls || (eab1.name || '') !== (eab2.name || ''))) continue;
      if (bwdOk && (eba1.cls !== eba2.cls || (eba1.name || '') !== (eba2.name || ''))) continue;
      if (fwdOk && edgeMap.has(`${a}|${b}`)) continue;
      if (bwdOk && edgeMap.has(`${b}|${a}`)) continue;
      if (fwdOk && eab1.dist + eab2.dist > 1400) continue;

      removed.add(v);
      if (fwdOk) {
        edgeMap.delete(`${a}|${v}`);
        edgeMap.delete(`${v}|${b}`);
        edgeMap.set(`${a}|${b}`, {
          u: a,
          v: b,
          cls: eab1.cls,
          name: eab1.name,
          dist: eab1.dist + eab2.dist,
          coords: [...eab1.coords, ...eab2.coords.slice(1)],
        });
      }
      if (bwdOk) {
        edgeMap.delete(`${b}|${v}`);
        edgeMap.delete(`${v}|${a}`);
        edgeMap.set(`${b}|${a}`, {
          u: b,
          v: a,
          cls: eba1.cls,
          name: eba1.name,
          dist: eba1.dist + eba2.dist,
          coords: [...eba1.coords, ...eba2.coords.slice(1)],
        });
      }
      merged++;
    }
    return merged;
  }

  for (let pass = 0; pass < 14; pass++) {
    if (contractDeg2() === 0) break;
  }

  // Extract largest Strongly Connected Component seeded at central Jaipur
  const adj = new Map();
  const rev = new Map();
  for (const e of edgeMap.values()) {
    if (!adj.has(e.u)) adj.set(e.u, []);
    if (!rev.has(e.v)) rev.set(e.v, []);
    adj.get(e.u).push(e.v);
    rev.get(e.v).push(e.u);
  }
  let seed = null;
  let bestD = Infinity;
  for (const k of adj.keys()) {
    const [ls, lts, c] = nodeCoords.get(k);
    const d = Math.hypot(ls / c - 75.815, lts / c - 26.915);
    if (d < bestD) {
      bestD = d;
      seed = k;
    }
  }
  const bfs = (start, g) => {
    const vis = new Set([start]);
    const q = [start];
    for (let i = 0; i < q.length; i++) {
      for (const nxt of g.get(q[i]) || []) {
        if (!vis.has(nxt)) {
          vis.add(nxt);
          q.push(nxt);
        }
      }
    }
    return vis;
  };
  const fwd = bfs(seed, adj);
  const bwd = bfs(seed, rev);
  const sccKeys = [...fwd].filter((x) => bwd.has(x));
  const sccSet = new Set(sccKeys);
  const finalEdges = [...edgeMap.values()].filter((e) => sccSet.has(e.u) && sccSet.has(e.v));

  // Build node coordinate table and incident street names for naming every intersection
  const nodePos = new Map();
  for (const k of sccKeys) {
    const [ls, lts, c] = nodeCoords.get(k);
    nodePos.set(k, [+(ls / c).toFixed(5), +(lts / c).toFixed(5)]);
  }

  const incidentStreets = new Map();
  const maxRoadRank = new Map();
  for (const e of finalEdges) {
    const r = CLS_RANK[e.cls] || 1;
    maxRoadRank.set(e.u, Math.max(maxRoadRank.get(e.u) || 1, r));
    maxRoadRank.set(e.v, Math.max(maxRoadRank.get(e.v) || 1, r));
    if (e.name) {
      if (!incidentStreets.has(e.u)) incidentStreets.set(e.u, new Set());
      if (!incidentStreets.has(e.v)) incidentStreets.set(e.v, new Set());
      incidentStreets.get(e.u).add(e.name);
      incidentStreets.get(e.v).add(e.name);
    }
  }

  // Bind each Jaipur Landmark to its exact nearest real OSM intersection (respecting preferredStreet if set)
  const landmarkByNodeKey = new Map();
  const usedNodeKeys = new Set();
  for (const lm of JAIPUR_LANDMARKS) {
    let bestK = null;
    let bestScore = Infinity;
    for (const k of sccKeys) {
      if (usedNodeKeys.has(k)) continue;
      const [lng, lat] = nodePos.get(k);
      const dist = haversineMeters([lng, lat], [lm.lng, lm.lat]);
      if (lm.preferredStreet) {
        const streets = incidentStreets.get(k);
        const matchesStreet = streets && [...streets].some((s) => s.toLowerCase().includes(lm.preferredStreet.toLowerCase()));
        if (matchesStreet && dist < 2500) {
          const score = dist * 0.05;
          if (score < bestScore) {
            bestScore = score;
            bestK = k;
          }
          continue;
        }
      }
      if (dist < bestScore) {
        bestScore = dist;
        bestK = k;
      }
    }
    if (bestK) {
      usedNodeKeys.add(bestK);
      landmarkByNodeKey.set(bestK, lm);
    }
  }

  // Build compact indexed serialization:
  // nodes: [id, lng, lat, name, zone, isLandmark(0|1), signalized(0|1)]
  // streetNames: string[] (deduplicated table)
  // edges: [uIdx, vIdx, osmClassIdx, nameIdx, lengthMeters, coordsFlat]
  const OSM_CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor'];
  const osmClsToIdx = Object.fromEntries(OSM_CLASSES.map((c, i) => [c, i]));

  const keyToIdx = new Map();
  const nodesOut = [];
  let autoCounter = 1;
  for (const k of sccKeys) {
    const idx = nodesOut.length;
    keyToIdx.set(k, idx);
    const [lng, lat] = nodePos.get(k);
    const lm = landmarkByNodeKey.get(k);
    const rank = maxRoadRank.get(k) || 1;
    const signalized = lm || rank >= 3 ? 1 : 0;
    if (lm) {
      nodesOut.push([lm.id, lng, lat, lm.name, lm.zone, 1, signalized]);
    } else {
      const streets = [...(incidentStreets.get(k) || [])];
      const zone = nearestZone(lng, lat);
      const label =
        streets.length >= 2
          ? `${streets[0]} × ${streets[1]}`
          : streets.length === 1
          ? `${streets[0]} Crossing #${autoCounter}`
          : `${zone} Street Jct #${autoCounter}`;
      nodesOut.push([`OSM_${autoCounter}`, lng, lat, label, zone, 0, signalized]);
      autoCounter++;
    }
  }

  const nameList = [];
  const nameToIdx = new Map();
  const getNameIdx = (n) => {
    if (!n) return -1;
    let idx = nameToIdx.get(n);
    if (idx === undefined) {
      idx = nameList.length;
      nameList.push(n);
      nameToIdx.set(n, idx);
    }
    return idx;
  };

  const edgesOut = [];
  for (const e of finalEdges) {
    const uIdx = keyToIdx.get(e.u);
    const vIdx = keyToIdx.get(e.v);
    if (uIdx === undefined || vIdx === undefined) continue;
    const simp = simplifyPolyline(e.coords, 0.00004);
    // Snap exact endpoints to node coords for crisp map rendering
    simp[0] = nodePos.get(e.u);
    simp[simp.length - 1] = nodePos.get(e.v);
    const flatCoords = [];
    for (const [x, y] of simp) {
      flatCoords.push(+x.toFixed(5), +y.toFixed(5));
    }
    edgesOut.push([
      uIdx,
      vIdx,
      osmClsToIdx[e.cls] ?? 5,
      getNameIdx(e.name),
      Math.max(5, Math.round(e.dist)),
      flatCoords,
    ]);
  }

  const payload = {
    meta: {
      source: 'OpenStreetMap Planet Vector Tiles (OpenFreeMap z14)',
      extractedAt: new Date().toISOString(),
      city: 'Jaipur, Rajasthan, India',
      nodeCount: nodesOut.length,
      directedEdgeCount: edgesOut.length,
      namedStreetCount: nameList.length,
      landmarkCount: JAIPUR_LANDMARKS.length,
      osmClasses: OSM_CLASSES,
    },
    streetNames: nameList,
    nodes: nodesOut,
    edges: edgesOut,
  };

  const outPath = path.resolve('src/simulation/jaipurOsmStreetGraph.json');
  fs.writeFileSync(outPath, JSON.stringify(payload));
  const sizeKb = Math.round(fs.statSync(outPath).size / 1024);

  const byCls = {};
  for (const e of edgesOut) {
    const c = OSM_CLASSES[e[2]];
    byCls[c] = (byCls[c] || 0) + 1;
  }
  console.log(`\nWrote ${outPath} (${sizeKb} KB)`);
  console.log('Nodes:', nodesOut.length, '| Directed edges:', edgesOut.length, '| Named streets:', nameList.length);
  console.log('Edges by OSM class:', byCls);
  console.log('Landmark Maniharon:', nodesOut.find((n) => n[0] === 'J_MANIHARON_RASTA'));
  console.log('Landmark Joshi Marg:', nodesOut.find((n) => n[0] === 'J_JOSHI_MARG'));
  console.log('Maniharon edges:', edgesOut.filter((e) => e[3] >= 0 && /manihar/i.test(nameList[e[3]])).length);
  console.log('Joshi Marg edges:', edgesOut.filter((e) => e[3] >= 0 && /joshi/i.test(nameList[e[3]])).length);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
