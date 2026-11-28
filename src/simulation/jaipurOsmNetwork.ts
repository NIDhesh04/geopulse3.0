import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { AvRunSnapshot, JunctionNode, RoadClass, RoadSegment } from '../types/domain.ts';
import { computeBearingDeg } from './jaipurCity.ts';

/* ==========================================================================
   Real OpenStreetMap Jaipur Full Street-Level Directed Graph Loader
   --------------------------------------------------------------------------
   Loads src/simulation/jaipurOsmStreetGraph.json (10,156 real intersections,
   21,937 directed edges across motorway, trunk, primary, secondary, tertiary,
   and minor/neighborhood streets, 660 real named Jaipur streets).
   ========================================================================== */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GRAPH_PATH = path.join(__dirname, 'jaipurOsmStreetGraph.json');

interface RawOsmGraph {
  meta: {
    source: string;
    city: string;
    nodeCount: number;
    directedEdgeCount: number;
    namedStreetCount: number;
    landmarkCount: number;
    osmClasses: string[];
  };
  streetNames: string[];
  // [id, lng, lat, name, zone, isLandmark(0|1), signalized(0|1)]
  nodes: [string, number, number, string, string, number, number][];
  // [uIdx, vIdx, osmClassIdx, nameIdx, lengthMeters, flatCoords]
  edges: [number, number, number, number, number, number[]][];
}

function deterministicHash(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

function bearingToCardinal(bearing: number): 'N' | 'S' | 'E' | 'W' {
  if (bearing >= 45 && bearing < 135) return 'E';
  if (bearing >= 135 && bearing < 225) return 'S';
  if (bearing >= 225 && bearing < 315) return 'W';
  return 'N';
}

function isInsidePinkCity(lng: number, lat: number): boolean {
  return lng >= 75.805 && lng <= 75.840 && lat >= 26.914 && lat <= 26.938;
}

function mapOsmClassToRoadClass(osmClass: string, midLng: number, midLat: number): {
  roadClass: RoadClass;
  speedLimitKmh: number;
} {
  switch (osmClass) {
    case 'motorway':
      return { roadClass: 'highway', speedLimitKmh: 70 };
    case 'trunk':
      return { roadClass: 'highway', speedLimitKmh: 60 };
    case 'primary':
      return { roadClass: isInsidePinkCity(midLng, midLat) ? 'heritage' : 'arterial', speedLimitKmh: 48 };
    case 'secondary':
      return { roadClass: isInsidePinkCity(midLng, midLat) ? 'heritage' : 'arterial', speedLimitKmh: 42 };
    case 'tertiary':
      return { roadClass: isInsidePinkCity(midLng, midLat) ? 'heritage' : 'arterial', speedLimitKmh: 35 };
    case 'minor':
    default:
      return { roadClass: 'local', speedLimitKmh: 26 };
  }
}

interface CachedBaseGraph {
  meta: RawOsmGraph['meta'];
  junctions: JunctionNode[];
  roads: RoadSegment[];
  landmarkIds: Set<string>;
  roadZoneById: Map<string, string>;
}

let cachedGraph: CachedBaseGraph | null = null;

function loadBaseGraph(): CachedBaseGraph {
  if (cachedGraph) return cachedGraph;

  const raw = JSON.parse(fs.readFileSync(GRAPH_PATH, 'utf-8')) as RawOsmGraph;
  const osmClasses = raw.meta.osmClasses ?? ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor'];
  const landmarkIds = new Set<string>();
  const junctions: JunctionNode[] = new Array(raw.nodes.length);

  for (let i = 0; i < raw.nodes.length; i++) {
    const [id, lng, lat, name, zone, isLandmark, signalized] = raw.nodes[i];
    if (isLandmark === 1) landmarkIds.add(id);
    const h = deterministicHash(id);
    const cycleLengthSec = signalized === 1 ? (h > 0.5 ? 44 : 36) : 20;
    const baseQueue = signalized === 1 ? Math.round(6 + h * 14) : Math.round(2 + h * 5);

    junctions[i] = {
      id,
      name,
      row: Math.floor(i / 100),
      col: i % 100,
      lng,
      lat,
      phase: h > 0.5 ? 'NS_GREEN' : 'EW_GREEN',
      phaseRemainingSec: Math.max(4, Math.round(h * (cycleLengthSec / 2))),
      cycleLengthSec,
      queueNS: baseQueue,
      queueEW: Math.max(2, Math.round(baseQueue * (0.7 + h * 0.5))),
      boundaryBacklog: 0,
      priorityState: 'STANDARD',
      prioritySuspended: false,
      civilianDelayAddedSec: 0,
      ambulanceWaitSec: 0,
      isHospital: /hospital|sms|fortis|birla|sdmh|ehcc/i.test(name),
      district: zone,
      turnaroundPermitted: true,
      edgeServerFresh: true,
      edgeServerAgeSec: Math.round(2 + h * 10),
      sensorHealth: 'NOMINAL',
    };
  }

  const roads: RoadSegment[] = new Array(raw.edges.length);
  const roadZoneById = new Map<string, string>();

  for (let i = 0; i < raw.edges.length; i++) {
    const [uIdx, vIdx, clsIdx, nameIdx, lengthMeters, flatCoords] = raw.edges[i];
    const fromJ = junctions[uIdx];
    const toJ = junctions[vIdx];
    const osmClass = osmClasses[clsIdx] ?? 'minor';

    const coordinates: [number, number][] = [];
    for (let k = 0; k < flatCoords.length; k += 2) {
      coordinates.push([flatCoords[k], flatCoords[k + 1]]);
    }
    if (coordinates.length < 2) {
      coordinates.push([fromJ.lng, fromJ.lat], [toJ.lng, toJ.lat]);
    }

    const mid = coordinates[Math.floor(coordinates.length / 2)];
    const { roadClass, speedLimitKmh } = mapOsmClassToRoadClass(osmClass, mid[0], mid[1]);
    const bearingDeg = computeBearingDeg(coordinates[0], coordinates[coordinates.length - 1]);
    const direction = bearingToCardinal(bearingDeg);
    const id = `OSM_${fromJ.id}_${toJ.id}`;
    const streetName =
      nameIdx >= 0 && raw.streetNames[nameIdx]
        ? raw.streetNames[nameIdx]
        : roadClass === 'local'
        ? `${fromJ.district ?? 'Jaipur'} Local Street`
        : `${fromJ.district ?? 'Jaipur'} ${osmClass[0].toUpperCase()}${osmClass.slice(1)} Rd`;

    const safeLen = Math.max(8, lengthMeters);
    const freeFlowSec = +Math.max(1.5, safeLen / (speedLimitKmh / 3.6)).toFixed(1);
    const h = deterministicHash(id);
    const baseCong = +(
      roadClass === 'heritage'
        ? 0.42 + h * 0.25
        : roadClass === 'arterial'
        ? 0.34 + h * 0.25
        : roadClass === 'highway'
        ? 0.22 + h * 0.2
        : 0.24 + h * 0.22
    ).toFixed(2);
    const currentCostSec = +(freeFlowSec * (1 + baseCong * 0.65)).toFixed(1);

    roadZoneById.set(id, fromJ.district ?? 'Jaipur');

    roads[i] = {
      id,
      name: streetName,
      from: fromJ.id,
      to: toJ.id,
      direction,
      bearingDeg,
      roadClass,
      lengthMeters: safeLen,
      speedLimitKmh,
      freeFlowSec,
      congestionRatio: baseCong,
      currentCostSec,
      mlPredictedSec: currentCostSec,
      liveExtraDelaySec: 0,
      liveExtraWaitSec: 0,
      edgeServerAgeSec: Math.round(2 + h * 11),
      edgeServerStale: false,
      forecast5mCongestion: +Math.min(0.95, baseCong + 0.05).toFixed(2),
      civilianVolume: Math.round(14 + baseCong * 65),
      closed: false,
      closureReported: true,
      coordinates,
    };
  }

  cachedGraph = {
    meta: raw.meta,
    junctions,
    roads,
    landmarkIds,
    roadZoneById,
  };
  return cachedGraph;
}

export function getJaipurOsmMeta() {
  return loadBaseGraph().meta;
}

export function getOsmRoadZone(roadId: string): string | undefined {
  return loadBaseGraph().roadZoneById.get(roadId);
}

export function getLandmarkJunctionIds(): Set<string> {
  return loadBaseGraph().landmarkIds;
}

export function buildJaipurOsmNetwork(
  demandMultiplier = 1.0,
  closedRoadIds: string[] = []
): { junctions: JunctionNode[]; roads: RoadSegment[] } {
  const base = loadBaseGraph();
  const closedSet = new Set(closedRoadIds);
  const mult = Number.isFinite(demandMultiplier) ? demandMultiplier : 1.0;

  const junctions: JunctionNode[] = base.junctions.map((j) => ({
    ...j,
    queueNS: Math.max(1, Math.round(j.queueNS * mult)),
    queueEW: Math.max(1, Math.round(j.queueEW * mult)),
  }));

  const roads: RoadSegment[] = base.roads.map((r) => {
    const isClosed = closedSet.has(r.id);
    const cong = +Math.min(0.96, Math.max(0.08, r.congestionRatio * mult)).toFixed(2);
    return {
      ...r,
      congestionRatio: cong,
      closed: isClosed,
      closureReason: isClosed ? 'Confirmed edge-server road closure' : undefined,
      // coordinates array is immutable — safe to share reference across runs (saves huge RAM & clone time!)
      coordinates: r.coordinates,
    };
  });

  return { junctions, roads };
}

/**
 * Projects a full 10,156-node / 21,937-edge backend snapshot down to a fast
 * corridor-scoped payload (~150-250 KB) for frontend rendering & SSE streaming:
 *   - All 54 canonical Jaipur landmarks (so S/T dropdowns & map picking work city-wide)
 *   - Every junction & road on the active route, alt/comparison routes, 2-hop window,
 *     suppressed/closed/spiked/stale roads, plus all local streets within ~850m of the AV.
 */
export function projectCorridorSnapshot(full: AvRunSnapshot): AvRunSnapshot {
  const landmarks = getLandmarkJunctionIds();
  const keepRoadIds = new Set<string>();
  const keepJunctionIds = new Set<string>(landmarks);

  keepJunctionIds.add(full.originJunctionId);
  keepJunctionIds.add(full.destinationJunctionId);
  keepJunctionIds.add(full.vehicle.currentJunctionId);
  if (full.vehicle.previousJunctionId) keepJunctionIds.add(full.vehicle.previousJunctionId);

  for (const rid of full.vehicle.routeRoadIds) keepRoadIds.add(rid);
  for (const rid of full.vehicle.altRouteRoadIds) keepRoadIds.add(rid);
  for (const rid of full.vehicle.continueComparisonRoadIds) keepRoadIds.add(rid);
  for (const rid of full.vehicle.returnComparisonRoadIds) keepRoadIds.add(rid);
  if (full.vehicle.activeRoadId) keepRoadIds.add(full.vehicle.activeRoadId);
  if (full.vehicle.incomingRoadId) keepRoadIds.add(full.vehicle.incomingRoadId);

  for (const sup of full.suppressedEdges) keepRoadIds.add(sup.roadId);
  if (full.latestDecision) {
    for (const rid of full.latestDecision.twoHopWindow.hop1RoadIds) keepRoadIds.add(rid);
    for (const rid of full.latestDecision.twoHopWindow.hop2RoadIds) keepRoadIds.add(rid);
    for (const jid of full.latestDecision.twoHopWindow.coveredJunctionIds) keepJunctionIds.add(jid);
  }

  const vLng = full.vehicle.lng;
  const vLat = full.vehicle.lat;
  const RADIUS_DEG_LNG = 0.0095; // ~920m
  const RADIUS_DEG_LAT = 0.0085; // ~940m

  const projectedRoads: RoadSegment[] = [];
  for (const r of full.roads) {
    const isAnomaly = r.closed || r.liveExtraDelaySec >= 20 || r.edgeServerStale;
    const isNearVehicle =
      r.coordinates.length > 0 &&
      Math.abs(r.coordinates[0][0] - vLng) <= RADIUS_DEG_LNG &&
      Math.abs(r.coordinates[0][1] - vLat) <= RADIUS_DEG_LAT;

    if (keepRoadIds.has(r.id) || isAnomaly || isNearVehicle) {
      projectedRoads.push(r);
      keepJunctionIds.add(r.from);
      keepJunctionIds.add(r.to);
    }
  }

  const projectedJunctions: JunctionNode[] = [];
  for (const j of full.junctions) {
    if (keepJunctionIds.has(j.id)) {
      projectedJunctions.push(j);
    }
  }

  // Strip redundant edgeEvaluations from past decisionHistory items (latestDecision retains full edgeEvaluations)
  const slimDecisionHistory = (full.decisionHistory ?? []).slice(-40).map((tr) => ({
    ...tr,
    edgeEvaluations: [],
  }));

  return {
    ...full,
    junctions: projectedJunctions,
    roads: projectedRoads,
    decisionHistory: slimDecisionHistory,
  };
}
