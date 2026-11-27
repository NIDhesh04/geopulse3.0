import type * as maplibregl from 'maplibre-gl';
import type { RoadSegment } from '../../types/domain';

/* ==========================================================================
   City-Wide Real OpenStreetMap Street Traffic & Particle Engine
   Extracts EVERY visible real Jaipur street (motorway, trunk, primary,
   secondary, tertiary, minor, street, service) directly from loaded
   OpenFreeMap vector tiles — zero extra network calls — and drives live
   congestion coloring + bidirectional moving traffic dots at 60 FPS.
   ========================================================================== */

export type OsmRoadTier = 'major' | 'tertiary' | 'minor';

/**
 * Strict Jaipur Metropolitan Area operational geofence
 * (Vaishali / 200ft Bypass west → Jagatpura / Agra Rd east,
 *  Sanganer / Airport south → Vidyadhar Nagar / Amer / Jal Mahal north).
 */
export const JAIPUR_CITY_BOUNDS = {
  minLng: 75.705,
  maxLng: 75.885,
  minLat: 26.795,
  maxLat: 26.995,
} as const;

export const JAIPUR_MAP_MAX_BOUNDS: [[number, number], [number, number]] = [
  [75.69, 26.78],
  [75.90, 27.01],
];

export function isWithinJaipur(lng: number, lat: number): boolean {
  return (
    lng >= JAIPUR_CITY_BOUNDS.minLng &&
    lng <= JAIPUR_CITY_BOUNDS.maxLng &&
    lat >= JAIPUR_CITY_BOUNDS.minLat &&
    lat <= JAIPUR_CITY_BOUNDS.maxLat
  );
}

export interface OsmStreetSegment {
  id: string;
  name: string;
  osmClass: string;
  tier: OsmRoadTier;
  oneway: boolean;
  coords: [number, number][];
  cumLen: number[];
  totalLenDeg: number;
  lengthMeters: number;
  baseCongestion: number;
  phaseOffset: number;
  particleCount: number;
}

function fastHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

function classifyTier(osmClass: string): OsmRoadTier {
  if (
    osmClass === 'motorway' ||
    osmClass === 'trunk' ||
    osmClass === 'primary' ||
    osmClass === 'secondary'
  ) {
    return 'major';
  }
  if (osmClass === 'tertiary') return 'tertiary';
  return 'minor';
}

function buildCumLen(coords: [number, number][]): { cumLen: number[]; totalLenDeg: number } {
  const cumLen: number[] = [0];
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    const d = Math.hypot(coords[i][0] - coords[i - 1][0], coords[i][1] - coords[i - 1][1]);
    total += d;
    cumLen.push(total);
  }
  return { cumLen, totalLenDeg: total };
}

/**
 * Fast pre-computed polyline sampler with optional lateral lane offset (in degrees).
 * Performs zero Math.hypot calls during animation frames.
 */
export function sampleFastPolyline(
  coords: [number, number][],
  cumLen: number[],
  totalLenDeg: number,
  t: number,
  laneOffsetDeg = 0
): [number, number] {
  if (coords.length === 0) return [75.806, 26.912];
  if (coords.length === 1 || totalLenDeg <= 1e-9) return coords[0];

  const clamped = t <= 0 ? 0 : t >= 1 ? 1 : t;
  const target = clamped * totalLenDeg;

  // Linear scan is faster than binary search for short OSM tile polylines (typically 2-14 vertices)
  let segIdx = 0;
  const lastSeg = cumLen.length - 2;
  while (segIdx < lastSeg && cumLen[segIdx + 1] < target) {
    segIdx++;
  }

  const segStart = cumLen[segIdx];
  const segEnd = cumLen[segIdx + 1];
  const segSpan = segEnd - segStart;
  const f = segSpan > 1e-9 ? (target - segStart) / segSpan : 0;

  const a = coords[segIdx];
  const b = coords[segIdx + 1];
  let lng = a[0] + (b[0] - a[0]) * f;
  let lat = a[1] + (b[1] - a[1]) * f;

  if (laneOffsetDeg !== 0 && segSpan > 1e-9) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    // Right-hand normal vector
    lng += (dy / segSpan) * laneOffsetDeg;
    lat += (-dx / segSpan) * laneOffsetDeg;
  }

  return [lng, lat];
}

/**
 * Extracts every visible real OpenStreetMap street in the current MapLibre viewport.
 */
export function extractVisibleOsmRoads(
  map: maplibregl.Map,
  authoritativeRoads: RoadSegment[],
  demandMultiplier: number,
  maxSegments = 1050
): OsmStreetSegment[] {
  const queryLayers = ['osm-roads-major', 'osm-roads-tertiary', 'osm-roads-minor'].filter((id) =>
    Boolean(map.getLayer(id))
  );
  if (queryLayers.length === 0) return [];

  let rendered: maplibregl.MapGeoJSONFeature[] = [];
  try {
    rendered = map.queryRenderedFeatures(undefined, { layers: queryLayers });
  } catch {
    return [];
  }

  // Build spatial congestion field directly from backend-authoritative Jaipur roads (IDW interpolation)
  // instead of hardcoded city hub coordinates.
  const roadSamples: Array<{ lng: number; lat: number; congestion: number; closed: boolean }> = [];
  for (const r of authoritativeRoads) {
    if (r.coordinates.length < 2) continue;
    const midPt = r.coordinates[Math.floor(r.coordinates.length / 2)];
    roadSamples.push({
      lng: midPt[0],
      lat: midPt[1],
      congestion: r.closed ? 0.95 : r.congestionRatio,
      closed: r.closed,
    });
  }
  const avgNetworkCongestion =
    roadSamples.length > 0
      ? roadSamples.reduce((s, x) => s + x.congestion, 0) / roadSamples.length
      : 0.3;

  const seen = new Set<string>();
  const majorBucket: OsmStreetSegment[] = [];
  const tertiaryBucket: OsmStreetSegment[] = [];
  const minorBucket: OsmStreetSegment[] = [];

  const processLine = (
    rawCoords: number[][],
    osmClass: string,
    name: string,
    oneway: boolean,
    idxSuffix: number
  ) => {
    if (!Array.isArray(rawCoords) || rawCoords.length < 2) return;
    const coords: [number, number][] = rawCoords.map((c) => [c[0], c[1]]);
    const { cumLen, totalLenDeg } = buildCumLen(coords);
    // Filter out tiny <24m micro-stubs so dots glide smoothly
    if (totalLenDeg < 0.00024) return;

    const first = coords[0];
    const mid = coords[Math.floor(coords.length / 2)];
    const last = coords[coords.length - 1];
    // Strictly restrict traffic highlighting & moving dots to Jaipur only
    if (!isWithinJaipur(mid[0], mid[1])) return;
    const dedupeKey = `${osmClass}|${first[0].toFixed(4)},${first[1].toFixed(4)}|${mid[0].toFixed(4)},${mid[1].toFixed(4)}|${last[0].toFixed(4)},${last[1].toFixed(4)}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    const tier = classifyTier(osmClass);
    const h = fastHash(`${dedupeKey}_${idxSuffix}`);

    // Interpolate street congestion directly from nearest backend-authoritative roads (IDW) + closure spillover
    let weightedSum = 0;
    let weightTotal = 0;
    let closureSpillover = 0;
    for (let i = 0; i < roadSamples.length; i++) {
      const rs = roadSamples[i];
      const distM = Math.hypot((mid[0] - rs.lng) * 98000, (mid[1] - rs.lat) * 111000);
      if (distM < 1800) {
        const w = 1 / Math.max(80, distM);
        weightedSum += rs.congestion * w;
        weightTotal += w;
        if (rs.closed && distM < 650) {
          closureSpillover = Math.max(closureSpillover, (1 - distM / 650) * 0.35);
        }
      }
    }

    const interpolatedCong = weightTotal > 0 ? weightedSum / weightTotal : avgNetworkCongestion;
    const tierScale = tier === 'major' ? 1.05 : tier === 'tertiary' ? 0.92 : 0.72;
    const rawCong = (interpolatedCong * tierScale + closureSpillover) * demandMultiplier;
    const baseCongestion = +Math.min(0.94, Math.max(0.08, rawCong)).toFixed(2);

    const lengthMeters = Math.round(totalLenDeg * 105000);
    // More dots on longer/busier streets; every minor street still gets at least 1-2 moving dots!
    const densityScale = tier === 'major' ? 180 : tier === 'tertiary' ? 230 : 280;
    const particleCount = Math.min(
      tier === 'major' ? 5 : tier === 'tertiary' ? 3 : 2,
      Math.max(1, Math.round(lengthMeters / densityScale))
    );

    const seg: OsmStreetSegment = {
      id: `OSM_${tier}_${seen.size}`,
      name: name || (tier === 'major' ? 'Jaipur Arterial Road' : tier === 'tertiary' ? 'Jaipur Connector Road' : 'Jaipur Neighborhood Street'),
      osmClass,
      tier,
      oneway,
      coords,
      cumLen,
      totalLenDeg,
      lengthMeters,
      baseCongestion,
      phaseOffset: h,
      particleCount,
    };

    if (tier === 'major') majorBucket.push(seg);
    else if (tier === 'tertiary') tertiaryBucket.push(seg);
    else minorBucket.push(seg);
  };

  for (let fIdx = 0; fIdx < rendered.length; fIdx++) {
    const f = rendered[fIdx];
    const props = (f.properties ?? {}) as Record<string, unknown>;
    const osmClass = String(props.class ?? 'minor');
    const name = String(props['name:en'] ?? props.name ?? '');
    const oneway = props.oneway === 1 || props.oneway === 'yes' || props.oneway === true;

    if (f.geometry.type === 'LineString') {
      processLine(f.geometry.coordinates, osmClass, name, oneway, fIdx);
    } else if (f.geometry.type === 'MultiLineString') {
      const lines = f.geometry.coordinates;
      for (let k = 0; k < lines.length; k++) {
        processLine(lines[k], osmClass, name, oneway, fIdx * 10 + k);
      }
    }
  }

  // Keep all major + tertiary roads, and fill remaining budget with evenly sampled minor/residential streets
  // so every neighborhood on screen has dense street-level coverage without clustering in one corner!
  const result: OsmStreetSegment[] = [];
  const majorCap = Math.min(majorBucket.length, Math.round(maxSegments * 0.35));
  const tertiaryCap = Math.min(tertiaryBucket.length, Math.round(maxSegments * 0.25));

  for (let i = 0; i < majorCap; i++) result.push(majorBucket[i]);
  for (let i = 0; i < tertiaryCap; i++) result.push(tertiaryBucket[i]);

  const remaining = Math.max(0, maxSegments - result.length);
  if (minorBucket.length <= remaining) {
    for (let i = 0; i < minorBucket.length; i++) result.push(minorBucket[i]);
  } else if (remaining > 0) {
    const stride = minorBucket.length / remaining;
    for (let i = 0; i < remaining; i++) {
      result.push(minorBucket[Math.floor(i * stride)]);
    }
  }

  return result;
}

/**
 * Builds the GeoJSON FeatureCollection for coloring EVERY visible real Jaipur street by live congestion.
 */
export function buildOsmTrafficLinesGeoJson(segments: OsmStreetSegment[], simTick: number) {
  return {
    type: 'FeatureCollection' as const,
    features: segments.map((s) => {
      const wave = Math.sin(simTick * 0.11 + s.phaseOffset * 6.28) * 0.06;
      const congestion = +Math.min(0.96, Math.max(0.06, s.baseCongestion + wave)).toFixed(2);
      return {
        type: 'Feature' as const,
        properties: {
          id: s.id,
          name: s.name,
          osmClass: s.osmClass,
          tier: s.tier,
          lengthMeters: s.lengthMeters,
          congestion,
        },
        geometry: {
          type: 'LineString' as const,
          coordinates: s.coords,
        },
      };
    }),
  };
}

/**
 * Builds glowing moving traffic dot GeoJSON across BOTH:
 *  - Every single visible real OSM Jaipur street (major, tertiary, residential, Pink City lanes)
 *  - All backend-authoritative simulation roads
 */
export function buildAllStreetParticlesGeoJson(
  osmSegments: OsmStreetSegment[],
  authoritativeRoads: RoadSegment[],
  particleClock: number,
  simTick: number,
  colors: { free: string; moderate: string; heavy: string },
  includeAllStreets: boolean
) {
  const features: Array<{
    type: 'Feature';
    properties: { color: string; size: number };
    geometry: { type: 'Point'; coordinates: [number, number] };
  }> = [];

  // 1. Authoritative operational roads (high-priority arterials)
  for (let idx = 0; idx < authoritativeRoads.length; idx++) {
    const r = authoritativeRoads[idx];
    if (r.closed || r.coordinates.length < 2) continue;
    const speedMult = Math.max(0.24, 1.15 - r.congestionRatio * 0.8);
    const count = r.roadClass === 'highway' ? 4 : r.congestionRatio > 0.55 ? 3 : 2;
    const color =
      r.congestionRatio > 0.68
        ? colors.heavy
        : r.congestionRatio > 0.42
        ? colors.moderate
        : colors.free;
    const { cumLen, totalLenDeg } = buildCumLen(r.coordinates);
    for (let i = 0; i < count; i++) {
      const t = (particleClock * speedMult + idx * 0.13 + i / count) % 1;
      const pt = sampleFastPolyline(r.coordinates, cumLen, totalLenDeg, t, 0);
      features.push({
        type: 'Feature',
        properties: { color, size: 2.6 },
        geometry: { type: 'Point', coordinates: pt },
      });
    }
  }

  // 2. EVERY visible real OpenStreetMap Jaipur street (major, tertiary, AND every neighborhood/colony street!)
  if (includeAllStreets) {
    for (let idx = 0; idx < osmSegments.length; idx++) {
      const s = osmSegments[idx];
      const wave = Math.sin(simTick * 0.11 + s.phaseOffset * 6.28) * 0.06;
      const cong = Math.min(0.96, Math.max(0.06, s.baseCongestion + wave));
      const speedMult = Math.max(0.22, (s.tier === 'minor' ? 0.85 : 1.1) - cong * 0.72);
      const color =
        cong > 0.68 ? colors.heavy : cong > 0.42 ? colors.moderate : colors.free;
      const dotSize = s.tier === 'major' ? 2.4 : s.tier === 'tertiary' ? 2.0 : 1.55;
      const laneOffset = s.tier === 'minor' ? 0.00003 : 0.00005;

      for (let i = 0; i < s.particleCount; i++) {
        const rawT = (particleClock * speedMult + s.phaseOffset + i / s.particleCount) % 1;
        // Alternate bidirectional streams on two-way streets so opposing traffic flows naturally!
        const reverse = !s.oneway && i % 2 === 1;
        const t = reverse ? 1 - rawT : rawT;
        const pt = sampleFastPolyline(
          s.coords,
          s.cumLen,
          s.totalLenDeg,
          t,
          reverse ? -laneOffset : laneOffset
        );
        features.push({
          type: 'Feature',
          properties: { color, size: dotSize },
          geometry: { type: 'Point', coordinates: pt },
        });
      }
    }
  }

  return {
    type: 'FeatureCollection' as const,
    features,
  };
}
