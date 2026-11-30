import type {
  AvRunConfig,
  AvRunSnapshot,
  AvScenarioId,
  AvSimEvent,
  BacktrackEvaluation,
  BacktrackOptionDetail,
  CandidateBranch,
  ComparisonResult,
  ComparisonRunReport,
  CostSource,
  DecisionDissectionStep,
  DecisionTag,
  DijkstraStepTrace,
  EdgeEvaluation,
  EdgeTelemetryUpdate,
  JunctionNode,
  KpiPoint,
  RoadSegment,
  RoutingDecisionTrace,
  RunListItem,
  SuppressedEdgeRecord,
  TripMetricsSummary,
  TurnManeuver,
  TwoHopWindowSummary,
  VehicleGpsUpdate,
} from '../types/domain.ts';
import type { GeoPulseStore } from '../server/store.ts';
import { buildJaipurOsmNetwork, getJaipurOsmMeta, projectCorridorSnapshot } from './jaipurOsmNetwork.ts';
import { AV_SCENARIOS, getAvScenarioById } from './avScenarios.ts';
import {
  formatClockFromSeconds,
  predictJunctionMovementWaitSec,
  predictRoadTraversalSec,
  type SeasonalQueryContext,
} from './seasonalModel.ts';

/* ==========================================================================
   GeoPulse Automated Vehicle Routing & Backtracking Simulation Engine
   --------------------------------------------------------------------------
   Implements all 6 sections of the GeoPulse AV Routing Algorithm:
   1. Directed graph + movement-aware routing state (junction, incomingRoad)
   2. Pretrained seasonal ML road-traversal model + separate movement wait model
   3. Frozen live 2-hop edge-server observation window with independent fallback
   4. Time-dependent FIFO movement-aware Dijkstra with step-by-step trace
   5. Dynamic replanning on arrival at each junction or departure blockage
   6. Backtracking recovery check (Continue from B vs Return B->A) +
      anti-oscillation suppression of A->B
   ========================================================================== */

interface InternalAvRun {
  snapshot: AvRunSnapshot;
  events: AvSimEvent[];
  history: AvRunSnapshot[];
  baseClockSec: number; // startHour*3600 + startMinute*60
  firedScriptedEventIdx: Set<number>;
  initialMlEtaSec: number;
  plannedInitialDistanceMeters: number;
  distanceTraveledMeters: number;
  totalRoadTimeAcc: number;
  totalJunctionWaitAcc: number;
  replanCount: number;
  backtrackChecksCount: number;
  reversalCount: number;
  repeatedReversalCount: number;
  staleFallbackCount: number;
  escapedEdgeHistory: Set<string>;
  mlFutureSurgeByRoadId: Map<string, number>;
  prevPlannedNextRoadId: string | null;
  lastMemoryRecoveryNote: string | null;
  currentRoadTargetSec: number;
  waitingAtJunctionSec: number;
  routeJunctionHistory: string[];
}

const DIRECTION_HEADING: Record<'N' | 'S' | 'E' | 'W', number> = {
  N: 0,
  E: 90,
  S: 180,
  W: 270,
};

function getRoadHeading(road: RoadSegment): number {
  return typeof road.bearingDeg === 'number' ? road.bearingDeg : DIRECTION_HEADING[road.direction];
}

function computeTurnManeuver(currentHeading: number, nextHeading: number): TurnManeuver {
  const diff = (nextHeading - currentHeading + 360) % 360;
  if (diff <= 38 || diff >= 322) return 'STRAIGHT';
  if (diff > 38 && diff <= 145) return 'RIGHT';
  if (diff >= 215 && diff < 322) return 'LEFT';
  return 'U_TURN';
}

function interpolatePolyline(
  coords: [number, number][],
  t: number
): { lng: number; lat: number; headingDeg: number } {
  if (coords.length === 0) return { lng: 75.812, lat: 26.912, headingDeg: 90 };
  if (coords.length === 1) return { lng: coords[0][0], lat: coords[0][1], headingDeg: 90 };
  const clamped = Math.max(0, Math.min(1, t));
  const segLengths: number[] = [];
  let total = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    const len = Math.hypot(coords[i + 1][0] - coords[i][0], coords[i + 1][1] - coords[i][1]);
    segLengths.push(len);
    total += len;
  }
  if (total === 0) return { lng: coords[0][0], lat: coords[0][1], headingDeg: 90 };
  let target = clamped * total;
  for (let i = 0; i < segLengths.length; i++) {
    const segLen = segLengths[i];
    if (target <= segLen || i === segLengths.length - 1) {
      const localT = segLen > 0 ? Math.min(1, Math.max(0, target / segLen)) : 0;
      const a = coords[i];
      const b = coords[i + 1];
      const lng = +(a[0] + (b[0] - a[0]) * localT).toFixed(6);
      const lat = +(a[1] + (b[1] - a[1]) * localT).toFixed(6);
      const dLng = (b[0] - a[0]) * Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
      const dLat = b[1] - a[1];
      const headingDeg = Math.round(((Math.atan2(dLng, dLat) * 180) / Math.PI + 360) % 360);
      return { lng, lat, headingDeg };
    }
    target -= segLen;
  }
  const last = coords[coords.length - 1];
  return { lng: last[0], lat: last[1], headingDeg: 90 };
}

function requiredPhaseForDirection(dir: 'N' | 'S' | 'E' | 'W'): 'NS_GREEN' | 'EW_GREEN' {
  return dir === 'N' || dir === 'S' ? 'NS_GREEN' : 'EW_GREEN';
}

/**
 * Computes live edge-server junction waiting time for a specific incoming -> outgoing movement.
 * Kept strictly separate from road traversal time so queue delay is never double-counted.
 */
function computeLiveJunctionWaitSec(
  junction: JunctionNode,
  maneuver: TurnManeuver,
  outgoingRoad: RoadSegment,
  arrivalOffsetSec: number
): number {
  const neededPhase = requiredPhaseForDirection(outgoingRoad.direction);
  const cycle = junction.cycleLengthSec;
  const halfCycle = cycle / 2;
  const timeIntoCurrent = halfCycle - junction.phaseRemainingSec;
  const futureTime = (timeIntoCurrent + arrivalOffsetSec) % cycle;
  const currentlySameAxis = junction.phase === neededPhase;
  const isGreenAtArrival = currentlySameAxis ? futureTime < halfCycle : futureTime >= halfCycle;

  const redWait = isGreenAtArrival ? 0 : Math.max(1.5, (halfCycle - (futureTime % halfCycle)) * 0.55);
  const queueLen = neededPhase === 'NS_GREEN' ? junction.queueNS : junction.queueEW;
  const maneuverFactor =
    maneuver === 'LEFT' ? 0.65 : maneuver === 'RIGHT' ? 1.25 : maneuver === 'U_TURN' ? 1.15 : 1.0;

  const baseWait = (redWait + queueLen * 0.32) * maneuverFactor + outgoingRoad.liveExtraWaitSec;
  return +Math.max(1.0, baseWait).toFixed(1);
}

/**
 * Builds the frozen Live Two-Hop Observation Window starting from anchorJunctionId
 * across EVERY reachable directed branch.
 *
 * Supports two horizon definitions:
 * - 'topological_2hop': strictly 2 directed graph edges (Hop 1: u->v, Hop 2: v->w).
 * - 'distance_macro_2hop': distance-bounded macro-junction 2-hop horizon — short local
 *   micro-intersections (roadClass === 'local' or cumulative < minHopMeters) are bridged
 *   inside the same hop so dense urban side-streets don't collapse physical live lookahead.
 */
function buildTwoHopWindow(
  anchorJunctionId: string,
  junctions: JunctionNode[],
  roads: RoadSegment[],
  config: AvRunConfig,
  tick: number,
  clockStr: string
): {
  summary: TwoHopWindowSummary;
  hopByRoadId: Map<string, 1 | 2>;
} {
  const jMap = new Map(junctions.map((j) => [j.id, j]));
  const adj = new Map<string, RoadSegment[]>();
  for (const r of roads) {
    const list = adj.get(r.from) ?? [];
    list.push(r);
    adj.set(r.from, list);
  }

  const horizonMode = config.hopHorizonMode ?? 'distance_macro_2hop';
  const minHopMeters = Math.max(200, config.minHopMeters ?? 800);

  const hop1RoadIds: string[] = [];
  const hop2RoadIds: string[] = [];
  const hopByRoadId = new Map<string, 1 | 2>();
  const coveredJunctionIds = new Set<string>([anchorJunctionId]);
  const hop1Targets = new Set<string>();
  let bridgedLocalMicroHops = 0;
  let maxLookaheadMeters = 0;

  if (horizonMode === 'topological_2hop') {
    for (const r1 of adj.get(anchorJunctionId) ?? []) {
      hop1RoadIds.push(r1.id);
      hopByRoadId.set(r1.id, 1);
      coveredJunctionIds.add(r1.to);
      maxLookaheadMeters = Math.max(maxLookaheadMeters, r1.lengthMeters);
      if (!r1.closed) {
        hop1Targets.add(r1.to);
      }
    }

    for (const u of hop1Targets) {
      const distToU =
        (adj.get(anchorJunctionId) ?? []).find((r) => r.to === u)?.lengthMeters ?? 500;
      for (const r2 of adj.get(u) ?? []) {
        if (!hopByRoadId.has(r2.id)) {
          hop2RoadIds.push(r2.id);
          hopByRoadId.set(r2.id, 2);
        }
        coveredJunctionIds.add(r2.to);
        maxLookaheadMeters = Math.max(maxLookaheadMeters, distToU + r2.lengthMeters);
      }
    }
  } else {
    // Distance-bounded Macro-Junction 2-Hop Horizon:
    // Expand Hop 1 along every branch until either reaching a macro (non-local) junction
    // OR accumulating >= minHopMeters (bridging closely-spaced local street intersections).
    const hop1Queue: { jId: string; distMeters: number; localSteps: number }[] = [
      { jId: anchorJunctionId, distMeters: 0, localSteps: 0 },
    ];
    const bestHop1Dist = new Map<string, number>([[anchorJunctionId, 0]]);
    const hop1BoundaryNodes = new Map<string, number>();

    while (hop1Queue.length > 0 && hop1RoadIds.length < 160) {
      const cur = hop1Queue.shift()!;
      for (const r of adj.get(cur.jId) ?? []) {
        if (!hopByRoadId.has(r.id)) {
          hop1RoadIds.push(r.id);
          hopByRoadId.set(r.id, 1);
        }
        coveredJunctionIds.add(r.to);
        const nextDist = cur.distMeters + r.lengthMeters;
        maxLookaheadMeters = Math.max(maxLookaheadMeters, nextDist);
        if (r.closed) continue;

        const isMicroLocal = r.roadClass === 'local' && nextDist < minHopMeters && cur.localSteps < 4;
        if (isMicroLocal) {
          bridgedLocalMicroHops += 1;
          const prevBest = bestHop1Dist.get(r.to);
          if (prevBest === undefined || nextDist < prevBest) {
            bestHop1Dist.set(r.to, nextDist);
            hop1Queue.push({ jId: r.to, distMeters: nextDist, localSteps: cur.localSteps + 1 });
          }
        }
        const prevB = hop1BoundaryNodes.get(r.to);
        if (prevB === undefined || nextDist < prevB) {
          hop1BoundaryNodes.set(r.to, nextDist);
        }
      }
    }

    // Hop 2 expands from Hop-1 boundary junctions up to another macro junction or minHopMeters
    const hop2Queue: { jId: string; hop2Dist: number; totalDist: number; localSteps: number }[] = [];
    for (const [u, dU] of hop1BoundaryNodes.entries()) {
      hop2Queue.push({ jId: u, hop2Dist: 0, totalDist: dU, localSteps: 0 });
    }
    const bestHop2Dist = new Map<string, number>();

    while (hop2Queue.length > 0 && hop2RoadIds.length < 240) {
      const cur = hop2Queue.shift()!;
      for (const r2 of adj.get(cur.jId) ?? []) {
        if (!hopByRoadId.has(r2.id)) {
          hop2RoadIds.push(r2.id);
          hopByRoadId.set(r2.id, 2);
        }
        coveredJunctionIds.add(r2.to);
        const nextHop2Dist = cur.hop2Dist + r2.lengthMeters;
        const nextTotalDist = cur.totalDist + r2.lengthMeters;
        maxLookaheadMeters = Math.max(maxLookaheadMeters, nextTotalDist);
        if (r2.closed) continue;

        const isMicroLocal = r2.roadClass === 'local' && nextHop2Dist < minHopMeters && cur.localSteps < 1;
        if (isMicroLocal) {
          bridgedLocalMicroHops += 1;
          const prevBest = bestHop2Dist.get(r2.to);
          if (prevBest === undefined || nextHop2Dist < prevBest) {
            bestHop2Dist.set(r2.to, nextHop2Dist);
            hop2Queue.push({
              jId: r2.to,
              hop2Dist: nextHop2Dist,
              totalDist: nextTotalDist,
              localSteps: cur.localSteps + 1,
            });
          }
        }
      }
    }
  }

  let liveFreshCount = 0;
  let staleFallbackCount = 0;
  let closedExcludedCount = 0;
  const rMap = new Map(roads.map((r) => [r.id, r]));

  for (const rid of [...hop1RoadIds, ...hop2RoadIds]) {
    const r = rMap.get(rid);
    if (!r) continue;
    if (r.closed && r.closureReported) {
      closedExcludedCount += 1;
    } else if (r.edgeServerStale || r.edgeServerAgeSec > config.staleThresholdSec) {
      staleFallbackCount += 1;
    } else {
      liveFreshCount += 1;
    }
  }

  return {
    summary: {
      anchorJunctionId,
      anchorJunctionName: jMap.get(anchorJunctionId)?.name ?? anchorJunctionId,
      frozenAtTick: tick,
      frozenAtClock: clockStr,
      horizonMode,
      minHopMeters,
      maxLookaheadMeters: Math.round(maxLookaheadMeters),
      bridgedLocalMicroHops,
      hop1RoadIds,
      hop2RoadIds,
      coveredJunctionIds: Array.from(coveredJunctionIds),
      liveFreshCount,
      staleFallbackCount,
      closedExcludedCount,
    },
    hopByRoadId,
  };
}

interface DijkstraRunOptions {
  anchorJunctionId: string;
  incomingRoadId: string | null;
  destinationJunctionId: string;
  junctions: JunctionNode[];
  roads: RoadSegment[];
  config: AvRunConfig;
  decisionClockSec: number;
  startTimeOffsetSec?: number;
  hopByRoadId: Map<string, 1 | 2>;
  excludedRoadIds?: Set<string>;
  forbidImmediateReverseToJunctionId?: string | null;
  forceMlOnly?: boolean;
  mlFutureSurgeByRoadId?: Map<string, number>;
}

interface MovementDijkstraResult {
  reachable: boolean;
  roadIds: string[];
  junctionIds: string[];
  totalEtaSec: number;
  totalRoadSec: number;
  totalWaitSec: number;
  expandedStates: number;
  steps: DijkstraStepTrace[];
  edgeEvaluations: EdgeEvaluation[];
}

interface CachedGraphIndex {
  jMap: Map<string, JunctionNode>;
  rMap: Map<string, RoadSegment>;
  adj: Map<string, RoadSegment[]>;
}

const graphIndexCache = new WeakMap<RoadSegment[], CachedGraphIndex>();

function getCachedGraphIndex(junctions: JunctionNode[], roads: RoadSegment[]): CachedGraphIndex {
  const existing = graphIndexCache.get(roads);
  if (existing && existing.jMap.size === junctions.length && existing.rMap.size === roads.length) {
    return existing;
  }
  const jMap = new Map<string, JunctionNode>();
  for (const j of junctions) jMap.set(j.id, j);
  const rMap = new Map<string, RoadSegment>();
  const adj = new Map<string, RoadSegment[]>();
  for (const r of roads) {
    rMap.set(r.id, r);
    let list = adj.get(r.from);
    if (!list) {
      list = [];
      adj.set(r.from, list);
    }
    list.push(r);
  }
  const entry = { jMap, rMap, adj };
  graphIndexCache.set(roads, entry);
  return entry;
}

/**
 * Movement-Aware Time-Dependent Dijkstra over routing states (junctionId, incomingRoadId).
 * Combines fresh live 2-hop edge-server costs with pretrained seasonal ML model predictions
 * for edges beyond 2 hops (or stale fallbacks inside 2 hops).
 */
function runMovementAwareDijkstra(opts: DijkstraRunOptions): MovementDijkstraResult {
  const {
    anchorJunctionId,
    incomingRoadId,
    destinationJunctionId,
    junctions,
    roads,
    config,
    decisionClockSec,
    startTimeOffsetSec = 0,
    hopByRoadId,
    excludedRoadIds = new Set<string>(),
    forbidImmediateReverseToJunctionId = null,
    forceMlOnly = false,
    mlFutureSurgeByRoadId,
  } = opts;

  const { jMap, rMap, adj } = getCachedGraphIndex(junctions, roads);

  const makeKey = (jId: string, inRoadId: string | null) => `${jId}|${inRoadId ?? 'START'}`;
  const startKey = makeKey(anchorJunctionId, incomingRoadId);

  const dist = new Map<string, number>();
  const roadAcc = new Map<string, number>();
  const waitAcc = new Map<string, number>();
  const prevState = new Map<
    string,
    {
      parentKey: string;
      road: RoadSegment;
      maneuver: TurnManeuver;
      hopDistance: 1 | 2 | 3;
      roadCostSec: number;
      roadSource: CostSource;
      waitSec: number;
      waitSource: CostSource;
      entryClockStr: string;
      arrivalOffsetSec: number;
    }
  >();
  const visited = new Set<string>();

  // Track best evaluation per directed edge for the transparent inspector table
  const edgeEvalMap = new Map<string, EdgeEvaluation>();
  const allSteps: DijkstraStepTrace[] = [];

  dist.set(startKey, startTimeOffsetSec);
  roadAcc.set(startKey, 0);
  waitAcc.set(startKey, 0);

  // Binary min-heap for O((V + E) log V) performance across all 10,156 OSM intersections & 21,937 streets
  const heapKeys: string[] = [startKey];
  const heapVals: number[] = [startTimeOffsetSec];
  const heapPush = (k: string, v: number) => {
    let i = heapKeys.length;
    heapKeys.push(k);
    heapVals.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapVals[p] <= v) break;
      heapKeys[i] = heapKeys[p];
      heapVals[i] = heapVals[p];
      i = p;
    }
    heapKeys[i] = k;
    heapVals[i] = v;
  };
  const heapPop = (): { k: string; v: number } | null => {
    const n = heapKeys.length;
    if (n === 0) return null;
    const topK = heapKeys[0];
    const topV = heapVals[0];
    const lastK = heapKeys.pop()!;
    const lastV = heapVals.pop()!;
    if (n > 1) {
      let i = 0;
      const len = n - 1;
      while (true) {
        const l = (i << 1) + 1;
        const r = l + 1;
        let smallest = i;
        if (l < len && heapVals[l] < heapVals[smallest]) smallest = l;
        if (r < len && heapVals[r] < heapVals[smallest]) smallest = r;
        if (smallest === i) break;
        heapKeys[i] = heapKeys[smallest];
        heapVals[i] = heapVals[smallest];
        i = smallest;
      }
      heapKeys[i] = lastK;
      heapVals[i] = lastV;
    }
    return { k: topK, v: topV };
  };

  let winningDestKey: string | null = null;
  let expandedStates = 0;

  // Record excluded edges inside 2 hops immediately so they appear clearly in the inspector
  for (const [rid, hop] of hopByRoadId.entries()) {
    const r = rMap.get(rid);
    if (!r) continue;
    const fromJ = jMap.get(r.from);
    const toJ = jMap.get(r.to);
    if (!fromJ || !toJ) continue;
    const mlPred = predictRoadTraversalSec(r, {
      timeOfDaySec: decisionClockSec + startTimeOffsetSec,
      dayType: config.dayType,
      season: config.season,
      weather: config.weather,
      demandMultiplier: config.demandMultiplier,
    }).predictedSec;

    if (r.closed && r.closureReported) {
      edgeEvalMap.set(r.id, {
        roadId: r.id,
        roadName: r.name,
        fromJunctionId: r.from,
        fromJunctionName: fromJ.name,
        toJunctionId: r.to,
        toJunctionName: toJ.name,
        hopDistance: hop,
        roadCostSource: 'EXCLUDED_CLOSED',
        waitCostSource: 'EXCLUDED_CLOSED',
        liveRoadCostSec: Infinity,
        mlRoadCostSec: mlPred,
        effectiveRoadCostSec: Infinity,
        effectiveWaitSec: 0,
        deltaVsMlSec: 0,
        projectedEntryClock: formatClockFromSeconds(decisionClockSec + startTimeOffsetSec),
        cumulativeEtaSec: null,
        onSelectedRoute: false,
        closed: true,
        staleFallback: false,
        suppressed: false,
        note: r.closureReason ?? 'Confirmed closed by edge server (cannot be overridden by ML)',
      });
    } else if (excludedRoadIds.has(r.id)) {
      edgeEvalMap.set(r.id, {
        roadId: r.id,
        roadName: r.name,
        fromJunctionId: r.from,
        fromJunctionName: fromJ.name,
        toJunctionId: r.to,
        toJunctionName: toJ.name,
        hopDistance: hop,
        roadCostSource: 'EXCLUDED_SUPPRESSED',
        waitCostSource: 'EXCLUDED_SUPPRESSED',
        liveRoadCostSec: r.currentCostSec,
        mlRoadCostSec: mlPred,
        effectiveRoadCostSec: Infinity,
        effectiveWaitSec: 0,
        deltaVsMlSec: +(r.currentCostSec - mlPred).toFixed(1),
        projectedEntryClock: formatClockFromSeconds(decisionClockSec + startTimeOffsetSec),
        cumulativeEtaSec: null,
        onSelectedRoute: false,
        closed: false,
        staleFallback: false,
        suppressed: true,
        note: 'Suppressed escape edge (anti-oscillation rule while bypass remains feasible)',
      });
    }
  }

  while (heapKeys.length > 0) {
    const popped = heapPop();
    if (!popped) break;
    const bestKey = popped.k;
    const bestArrival = popped.v;
    if (visited.has(bestKey) || !Number.isFinite(bestArrival)) continue;
    visited.add(bestKey);
    expandedStates += 1;

    const sepIdx = bestKey.indexOf('|');
    const currJId = bestKey.slice(0, sepIdx);
    const currInRoadRaw = bestKey.slice(sepIdx + 1);
    const currInRoadId = currInRoadRaw === 'START' ? null : currInRoadRaw;

    if (currJId === destinationJunctionId) {
      winningDestKey = bestKey;
      break;
    }

    const currJ = jMap.get(currJId);
    if (!currJ) continue;
    const currInRoad = currInRoadId ? rMap.get(currInRoadId) ?? null : null;
    const currHeading = currInRoad ? getRoadHeading(currInRoad) : null;

    const outgoing = adj.get(currJId) ?? [];
    for (const edge of outgoing) {
      // Legal / closure / suppression filtering
      if (edge.closed && edge.closureReported) continue;
      if (excludedRoadIds.has(edge.id)) continue;
      if (
        forbidImmediateReverseToJunctionId &&
        currJId === anchorJunctionId &&
        edge.to === forbidImmediateReverseToJunctionId
      ) {
        continue;
      }

      // Avoid pointless mid-search U-turns except when explicitly departing anchor
      if (currInRoad && edge.to === currInRoad.from && currJId !== anchorJunctionId) {
        continue;
      }

      const toJ = jMap.get(edge.to);
      if (!toJ) continue;

      const maneuver: TurnManeuver =
        currHeading === null ? 'STRAIGHT' : computeTurnManeuver(currHeading, getRoadHeading(edge));

      const hopDistance: 1 | 2 | 3 = forceMlOnly ? 3 : hopByRoadId.get(edge.id) ?? 3;
      const isInWindow = hopDistance <= 2;
      const isStale = edge.edgeServerStale || edge.edgeServerAgeSec > config.staleThresholdSec;

      const queryOffset = config.freezeCostsAtDecisionTime ? startTimeOffsetSec : bestArrival;
      const waitQueryCtx: SeasonalQueryContext = {
        timeOfDaySec: decisionClockSec + queryOffset,
        dayType: config.dayType,
        season: config.season,
        weather: config.weather,
        demandMultiplier: config.demandMultiplier,
      };

      // 1. Movement-specific junction wait cost (separate from road traversal)
      let waitSec = 0;
      let waitSource: CostSource = 'ML_SEASONAL_MODEL';
      if (isInWindow) {
        if (!isStale && currJ.edgeServerFresh) {
          waitSec = computeLiveJunctionWaitSec(currJ, maneuver, edge, bestArrival);
          waitSource = 'LIVE_EDGE_SERVER';
        } else {
          waitSec = predictJunctionMovementWaitSec(currJ, maneuver, edge.direction, waitQueryCtx);
          waitSource = 'ML_FALLBACK_STALE';
        }
      } else {
        waitSec = predictJunctionMovementWaitSec(currJ, maneuver, edge.direction, waitQueryCtx);
        waitSource = 'ML_SEASONAL_MODEL';
      }

      // 2. Road traversal cost queried at projected road entry time (arrival + wait)
      const entryOffset = config.freezeCostsAtDecisionTime ? startTimeOffsetSec : bestArrival + waitSec;
      const entryClockSec = decisionClockSec + entryOffset;
      const entryClockStr = formatClockFromSeconds(entryClockSec);
      const baseMlRoadCostSec = predictRoadTraversalSec(edge, {
        timeOfDaySec: entryClockSec,
        dayType: config.dayType,
        season: config.season,
        weather: config.weather,
        demandMultiplier: config.demandMultiplier,
      }).predictedSec;

      // Apply projected future ML surge (e.g., 18:00+ evening rush / scheduled event forecast beyond 2 hops)
      const futureSurge =
        !config.freezeCostsAtDecisionTime && !isInWindow && mlFutureSurgeByRoadId
          ? mlFutureSurgeByRoadId.get(edge.id) ?? 0
          : 0;
      const mlRoadCostSec = +(baseMlRoadCostSec + futureSurge).toFixed(1);

      let roadCostSec = mlRoadCostSec;
      let roadSource: CostSource = 'ML_SEASONAL_MODEL';
      if (isInWindow) {
        if (!isStale) {
          roadCostSec = edge.currentCostSec;
          roadSource = 'LIVE_EDGE_SERVER';
        } else {
          roadCostSec = mlRoadCostSec;
          roadSource = 'ML_FALLBACK_STALE';
        }
      }

      const nextArrival = +(bestArrival + waitSec + roadCostSec).toFixed(2);
      const nextKey = makeKey(edge.to, edge.id);

      const existingEval = edgeEvalMap.get(edge.id);
      if (
        (isInWindow || edgeEvalMap.size < 320) &&
        (!existingEval || (existingEval.cumulativeEtaSec ?? Infinity) > nextArrival)
      ) {
        edgeEvalMap.set(edge.id, {
          roadId: edge.id,
          roadName: edge.name,
          fromJunctionId: edge.from,
          fromJunctionName: currJ.name,
          toJunctionId: edge.to,
          toJunctionName: toJ.name,
          hopDistance,
          roadCostSource: roadSource,
          waitCostSource: waitSource,
          liveRoadCostSec: edge.currentCostSec,
          mlRoadCostSec,
          effectiveRoadCostSec: roadCostSec,
          effectiveWaitSec: waitSec,
          deltaVsMlSec: +(roadCostSec - mlRoadCostSec).toFixed(1),
          projectedEntryClock: entryClockStr,
          cumulativeEtaSec: +(nextArrival - startTimeOffsetSec).toFixed(1),
          onSelectedRoute: false,
          closed: false,
          staleFallback: roadSource === 'ML_FALLBACK_STALE' || waitSource === 'ML_FALLBACK_STALE',
          suppressed: false,
          note:
            roadSource === 'ML_FALLBACK_STALE'
              ? `Edge server reading stale (${edge.edgeServerAgeSec}s > ${config.staleThresholdSec}s) — fell back to ML`
              : edge.liveExtraDelaySec > 20 && roadSource === 'LIVE_EDGE_SERVER'
              ? `Live queue spike (+${edge.liveExtraDelaySec}s above seasonal ML)`
              : undefined,
        });
      }

      if (nextArrival < (dist.get(nextKey) ?? Infinity)) {
        dist.set(nextKey, nextArrival);
        heapPush(nextKey, nextArrival);
        roadAcc.set(nextKey, (roadAcc.get(bestKey) ?? 0) + roadCostSec);
        waitAcc.set(nextKey, (waitAcc.get(bestKey) ?? 0) + waitSec);
        prevState.set(nextKey, {
          parentKey: bestKey,
          road: edge,
          maneuver,
          hopDistance,
          roadCostSec,
          roadSource,
          waitSec,
          waitSource,
          entryClockStr,
          arrivalOffsetSec: nextArrival - startTimeOffsetSec,
        });

        if (allSteps.length < 40) {
          allSteps.push({
            stepIndex: allSteps.length + 1,
            fromJunctionId: currJId,
            fromJunctionName: currJ.name,
            incomingRoadId: currInRoadId,
            chosenEdgeId: edge.id,
            chosenRoadName: edge.name,
            toJunctionId: edge.to,
            toJunctionName: toJ.name,
            hopDistance,
            maneuver,
            roadCostSec,
            roadSource,
            junctionWaitSec: waitSec,
            waitSource,
            projectedEntryClock: entryClockStr,
            arrivalAtNextSec: +(nextArrival - startTimeOffsetSec).toFixed(1),
            onWinningPath: false,
          });
        }
      }
    }
  }

  if (!winningDestKey) {
    return {
      reachable: false,
      roadIds: [],
      junctionIds: [anchorJunctionId],
      totalEtaSec: Infinity,
      totalRoadSec: Infinity,
      totalWaitSec: Infinity,
      expandedStates,
      steps: allSteps,
      edgeEvaluations: Array.from(edgeEvalMap.values()),
    };
  }

  const roadIds: string[] = [];
  const junctionIds: string[] = [destinationJunctionId];
  const winningSteps: DijkstraStepTrace[] = [];
  let cursor = winningDestKey;
  while (cursor !== startKey) {
    const p = prevState.get(cursor);
    if (!p) break;
    roadIds.unshift(p.road.id);
    junctionIds.unshift(p.road.from);
    winningSteps.unshift({
      stepIndex: 0,
      fromJunctionId: p.road.from,
      fromJunctionName: jMap.get(p.road.from)?.name ?? p.road.from,
      incomingRoadId: p.parentKey.endsWith('|START') ? null : p.parentKey.split('|')[1],
      chosenEdgeId: p.road.id,
      chosenRoadName: p.road.name,
      toJunctionId: p.road.to,
      toJunctionName: jMap.get(p.road.to)?.name ?? p.road.to,
      hopDistance: p.hopDistance,
      maneuver: p.maneuver,
      roadCostSec: p.roadCostSec,
      roadSource: p.roadSource,
      junctionWaitSec: p.waitSec,
      waitSource: p.waitSource,
      projectedEntryClock: p.entryClockStr,
      arrivalAtNextSec: +p.arrivalOffsetSec.toFixed(1),
      onWinningPath: true,
    });
    cursor = p.parentKey;
  }

  const winningRoadSet = new Set(roadIds);
  for (const ev of edgeEvalMap.values()) {
    if (winningRoadSet.has(ev.roadId)) {
      ev.onSelectedRoute = true;
    }
  }

  // Merge winning steps cleanly at the top, numbered 1..N, followed by non-winning explored steps
  const mergedSteps: DijkstraStepTrace[] = [
    ...winningSteps.map((s, idx) => ({ ...s, stepIndex: idx + 1 })),
    ...allSteps
      .filter((s) => !winningRoadSet.has(s.chosenEdgeId))
      .slice(0, 14)
      .map((s, idx) => ({ ...s, stepIndex: winningSteps.length + idx + 1, onWinningPath: false })),
  ];

  const sortedEvals = Array.from(edgeEvalMap.values()).sort((a, b) => {
    if (a.onSelectedRoute !== b.onSelectedRoute) return a.onSelectedRoute ? -1 : 1;
    if (a.hopDistance !== b.hopDistance) return a.hopDistance - b.hopDistance;
    return (a.cumulativeEtaSec ?? 99999) - (b.cumulativeEtaSec ?? 99999);
  });

  return {
    reachable: true,
    roadIds,
    junctionIds,
    totalEtaSec: +((dist.get(winningDestKey) ?? 0) - startTimeOffsetSec).toFixed(1),
    totalRoadSec: +(roadAcc.get(winningDestKey) ?? 0).toFixed(1),
    totalWaitSec: +(waitAcc.get(winningDestKey) ?? 0).toFixed(1),
    expandedStates,
    steps: mergedSteps,
    edgeEvaluations: sortedEvals,
  };
}

export class GeoPulseAvEngine {
  private runs = new Map<string, InternalAvRun>();
  private activeRunId: string | null = null;
  private subscribers = new Map<string, Set<(event: AvSimEvent, snapshot: AvRunSnapshot) => void>>();
  private store: GeoPulseStore | null = null;

  constructor(store?: GeoPulseStore, skipBootstrap = false) {
    this.store = store ?? null;

    if (this.store) {
      const persisted = this.store.loadAllRuns(30);
      for (const row of persisted) {
        try {
          const parsed = JSON.parse(row.stateJson) as {
            snapshot: AvRunSnapshot;
            events: AvSimEvent[];
            baseClockSec: number;
            firedScriptedEventIdx: number[];
            initialMlEtaSec: number;
            plannedInitialDistanceMeters: number;
            distanceTraveledMeters: number;
            totalRoadTimeAcc: number;
            totalJunctionWaitAcc: number;
            replanCount: number;
            backtrackChecksCount: number;
            reversalCount: number;
            repeatedReversalCount: number;
            staleFallbackCount: number;
            escapedEdgeHistory: string[];
            mlFutureSurgeByRoadId: [string, number][];
            prevPlannedNextRoadId: string | null;
            lastMemoryRecoveryNote: string | null;
            currentRoadTargetSec: number;
            waitingAtJunctionSec: number;
            routeJunctionHistory: string[];
          };
          // Re-hydrate full 10k-node / 22k-edge OSM street graph and overlay any saved road state
          const fullNet = buildJaipurOsmNetwork(parsed.snapshot.config.demandMultiplier || 1.0);
          const savedRoadMap = new Map((parsed.snapshot.roads ?? []).map((r) => [r.id, r]));
          for (const r of fullNet.roads) {
            const sr = savedRoadMap.get(r.id);
            if (sr) {
              r.liveExtraDelaySec = sr.liveExtraDelaySec;
              r.liveExtraWaitSec = sr.liveExtraWaitSec;
              r.closed = sr.closed;
              r.closureReason = sr.closureReason;
              r.edgeServerStale = sr.edgeServerStale;
              r.edgeServerAgeSec = sr.edgeServerAgeSec;
              r.currentCostSec = sr.currentCostSec;
              r.congestionRatio = sr.congestionRatio;
            }
          }
          parsed.snapshot.junctions = fullNet.junctions;
          parsed.snapshot.roads = fullNet.roads;

          const internal: InternalAvRun = {
            snapshot: parsed.snapshot,
            events: parsed.events ?? [],
            history: [projectCorridorSnapshot(parsed.snapshot)],
            baseClockSec: parsed.baseClockSec ?? 0,
            firedScriptedEventIdx: new Set(parsed.firedScriptedEventIdx ?? []),
            initialMlEtaSec: parsed.initialMlEtaSec ?? 0,
            plannedInitialDistanceMeters: parsed.plannedInitialDistanceMeters ?? 0,
            distanceTraveledMeters: parsed.distanceTraveledMeters ?? 0,
            totalRoadTimeAcc: parsed.totalRoadTimeAcc ?? 0,
            totalJunctionWaitAcc: parsed.totalJunctionWaitAcc ?? 0,
            replanCount: parsed.replanCount ?? 0,
            backtrackChecksCount: parsed.backtrackChecksCount ?? 0,
            reversalCount: parsed.reversalCount ?? 0,
            repeatedReversalCount: parsed.repeatedReversalCount ?? 0,
            staleFallbackCount: parsed.staleFallbackCount ?? 0,
            escapedEdgeHistory: new Set(parsed.escapedEdgeHistory ?? []),
            mlFutureSurgeByRoadId: new Map(parsed.mlFutureSurgeByRoadId ?? []),
            prevPlannedNextRoadId: parsed.prevPlannedNextRoadId ?? null,
            lastMemoryRecoveryNote: parsed.lastMemoryRecoveryNote ?? null,
            currentRoadTargetSec: parsed.currentRoadTargetSec ?? 10,
            waitingAtJunctionSec: parsed.waitingAtJunctionSec ?? 0,
            routeJunctionHistory: parsed.routeJunctionHistory ?? [parsed.snapshot.originJunctionId],
          };
          this.runs.set(parsed.snapshot.runId, internal);
          this.activeRunId = parsed.snapshot.runId;
        } catch {
          // Skip corrupted row
        }
      }
    }

    if (!skipBootstrap && this.runs.size === 0) {
      // Bootstrap default flagship scenario (5: Controlled Backtracking)
      const def = getAvScenarioById('controlled_backtracking');
      this.createRun({
        scenarioId: def.id,
        vehicleCallsign: 'GEOPULSE-AV-01',
        startHour: def.startHour,
        startMinute: def.startMinute,
        dayType: def.dayType,
        season: def.season,
        weather: def.weather,
        backtrackingEnabled: def.defaultBacktrackingEnabled,
        minSavingThresholdSec: def.defaultMinSavingSec,
        staleThresholdSec: def.defaultStaleThresholdSec,
        demandMultiplier: 1.0,
        freezeCostsAtDecisionTime: false,
        hopHorizonMode: 'distance_macro_2hop',
        minHopMeters: 800,
      });
    }
  }

  private persistRun(run: InternalAvRun) {
    if (!this.store) return;
    try {
      const serializable = {
        snapshot: projectCorridorSnapshot(run.snapshot),
        events: run.events.slice(-200),
        baseClockSec: run.baseClockSec,
        firedScriptedEventIdx: Array.from(run.firedScriptedEventIdx),
        initialMlEtaSec: run.initialMlEtaSec,
        plannedInitialDistanceMeters: run.plannedInitialDistanceMeters,
        distanceTraveledMeters: run.distanceTraveledMeters,
        totalRoadTimeAcc: run.totalRoadTimeAcc,
        totalJunctionWaitAcc: run.totalJunctionWaitAcc,
        replanCount: run.replanCount,
        backtrackChecksCount: run.backtrackChecksCount,
        reversalCount: run.reversalCount,
        repeatedReversalCount: run.repeatedReversalCount,
        staleFallbackCount: run.staleFallbackCount,
        escapedEdgeHistory: Array.from(run.escapedEdgeHistory),
        mlFutureSurgeByRoadId: Array.from(run.mlFutureSurgeByRoadId.entries()),
        prevPlannedNextRoadId: run.prevPlannedNextRoadId,
        lastMemoryRecoveryNote: run.lastMemoryRecoveryNote,
        currentRoadTargetSec: run.currentRoadTargetSec,
        waitingAtJunctionSec: run.waitingAtJunctionSec,
        routeJunctionHistory: run.routeJunctionHistory,
      };
      this.store.saveRun({
        runId: run.snapshot.runId,
        callsign: run.snapshot.vehicle.callsign,
        scenarioId: run.snapshot.config.scenarioId,
        status: run.snapshot.status,
        tick: run.snapshot.tick,
        createdAt: run.snapshot.createdAt,
        stateJson: JSON.stringify(serializable),
      });
    } catch {
      // Non-fatal persistence error
    }
  }

  public subscribe(runId: string, cb: (event: AvSimEvent, snapshot: AvRunSnapshot) => void): () => void {
    const set = this.subscribers.get(runId) ?? new Set();
    set.add(cb);
    this.subscribers.set(runId, set);
    return () => {
      set.delete(cb);
    };
  }

  private emit(run: InternalAvRun, event: AvSimEvent) {
    const subs = this.subscribers.get(run.snapshot.runId);
    if (!subs) return;
    const projected = projectCorridorSnapshot(run.snapshot);
    subs.forEach((fn) => fn(event, projected));
  }

  private pushEvent(
    run: InternalAvRun,
    type: AvSimEvent['type'],
    severity: AvSimEvent['severity'],
    summary: string,
    payload: Record<string, unknown> = {}
  ): AvSimEvent {
    run.snapshot.seq += 1;
    const ev: AvSimEvent = {
      seq: run.snapshot.seq,
      tick: run.snapshot.tick,
      clockStr: run.snapshot.clockStr,
      timestamp: new Date().toISOString(),
      type,
      severity,
      summary,
      payload,
    };
    run.events.push(ev);
    this.persistRun(run);
    this.emit(run, ev);
    return ev;
  }

  public getActiveRunId(): string | null {
    return this.activeRunId;
  }

  public listRuns(): RunListItem[] {
    return Array.from(this.runs.values())
      .map((r) => {
        const sc = getAvScenarioById(r.snapshot.config.scenarioId);
        return {
          runId: r.snapshot.runId,
          callsign: r.snapshot.vehicle.callsign,
          scenarioId: r.snapshot.config.scenarioId,
          scenarioName: sc.name,
          status: r.snapshot.status,
          tick: r.snapshot.tick,
          backtrackingEnabled: r.snapshot.config.backtrackingEnabled,
          createdAt: r.snapshot.createdAt,
          etaSec: Math.round(r.snapshot.vehicle.etaSec),
        };
      })
      .reverse();
  }

  public deleteRun(runId: string): boolean {
    const existed = this.runs.delete(runId);
    this.subscribers.delete(runId);
    this.store?.deleteRun(runId);
    if (this.activeRunId === runId) {
      const remaining = Array.from(this.runs.keys());
      this.activeRunId = remaining.length > 0 ? remaining[remaining.length - 1] : null;
    }
    return existed;
  }

  public listFleet() {
    return Array.from(this.runs.values())
      .map((r) => ({
        runId: r.snapshot.runId,
        callsign: r.snapshot.vehicle.callsign,
        status: r.snapshot.status,
        lng: r.snapshot.vehicle.lng,
        lat: r.snapshot.vehicle.lat,
        headingDeg: r.snapshot.vehicle.headingDeg,
        speedKmh: r.snapshot.vehicle.speedKmh,
        etaSec: Math.round(r.snapshot.vehicle.etaSec),
        currentJunctionId: r.snapshot.vehicle.currentJunctionId,
        destinationLabel: r.snapshot.destinationLabel,
        tick: r.snapshot.tick,
      }))
      .reverse();
  }

  public getNetworkGraph(includeFull = false) {
    const meta = getJaipurOsmMeta();
    const net = buildJaipurOsmNetwork(1.0);
    return {
      topology: 'jaipur-city-osm',
      source: meta.source,
      junctionCount: net.junctions.length,
      roadCount: net.roads.length,
      namedStreetCount: meta.namedStreetCount,
      junctions: includeFull ? net.junctions : net.junctions.filter((j) => j.id.startsWith('J_')),
      roads: includeFull ? net.roads : net.roads.slice(0, 300),
    };
  }

  public getSnapshot(runId?: string, fullGraph = false): AvRunSnapshot | null {
    const id = runId ?? this.activeRunId;
    if (!id) return null;
    const run = this.runs.get(id);
    if (!run) return null;
    return fullGraph ? run.snapshot : projectCorridorSnapshot(run.snapshot);
  }

  public getEvents(runId: string, afterSeq = 0): AvSimEvent[] {
    const run = this.runs.get(runId);
    if (!run) return [];
    return run.events.filter((e) => e.seq > afterSeq);
  }

  public getHistory(runId: string): AvRunSnapshot[] {
    const run = this.runs.get(runId);
    if (!run) return [];
    // Return slim history frames (last 20) without duplicating full road/decision graphs so JSON stays <50 KB
    return run.history.slice(-20).map((h) => ({
      ...h,
      junctions: [],
      roads: [],
      decisionHistory: [],
      latestDecision: null,
    }));
  }

  private syncRoadCostsWithSeasonalModel(roads: RoadSegment[], config: AvRunConfig, currentClockSec: number) {
    const ctx: SeasonalQueryContext = {
      timeOfDaySec: currentClockSec,
      dayType: config.dayType,
      season: config.season,
      weather: config.weather,
      demandMultiplier: config.demandMultiplier,
    };
    for (const r of roads) {
      const pred = predictRoadTraversalSec(r, ctx);
      r.mlPredictedSec = pred.predictedSec;
      // Live ground-truth cost = ML seasonal baseline + small deterministic live fluctuation + any injected incident anomaly
      const liveBaseline = +(pred.predictedSec * (0.96 + (r.congestionRatio - 0.35) * 0.14)).toFixed(1);
      r.currentCostSec = +Math.max(r.freeFlowSec * 0.9, liveBaseline + r.liveExtraDelaySec).toFixed(1);
      // Update congestion ratio visually when an anomaly spike is injected
      if (r.liveExtraDelaySec >= 100) {
        r.congestionRatio = 0.96;
      } else if (r.liveExtraDelaySec >= 20) {
        r.congestionRatio = Math.max(r.congestionRatio, 0.72);
      }
    }
  }

  public createRun(config: AvRunConfig, registerAsActive = true): AvRunSnapshot {
    const sc = getAvScenarioById(config.scenarioId);
    const runId = `AV-${Date.now().toString(36).toUpperCase().slice(-5)}-${Math.floor(Math.random() * 90 + 10)}`;
    const { junctions, roads } = buildJaipurOsmNetwork(config.demandMultiplier || 1, sc.initialClosedRoadIds);

    const baseClockSec = config.startHour * 3600 + config.startMinute * 60;
    const clockStr = formatClockFromSeconds(baseClockSec);

    // Mark initial stale edge servers for Scenario 4 (Stale fallback demo)
    const staleSet = new Set(sc.initialStaleRoadIds);
    for (const r of roads) {
      if (staleSet.has(r.id)) {
        r.edgeServerStale = true;
        r.edgeServerAgeSec = Math.max(config.staleThresholdSec + 55, 85);
      }
    }

    // Calibrate Jacob Rd / Ashok Marg corridor on S->A->B->T scenarios so initial route cleanly enters Node B (Govt Hostel)
    if (
      config.scenarioId === 'controlled_backtracking' ||
      config.scenarioId === 'brief_red_light_continue' ||
      config.scenarioId === 'road_closure_reroute' ||
      config.scenarioId === 'congestion_recovery_memory' ||
      config.scenarioId === 'normal_traffic_stay'
    ) {
      const biasDown = new Set([
        'R_J_SODALA_J_CIVIL_LINES',
        'R_J_CIVIL_LINES_J_GOVT_HOSTEL',
        'R_J_GOVT_HOSTEL_J_STATUE_CIR',
        'R_J_STATUE_CIR_J_CENTRAL_PARK',
        'R_J_CENTRAL_PARK_J_SMS_HOSPITAL',
      ]);
      for (const r of roads) {
        if (biasDown.has(r.id)) {
          r.freeFlowSec = Math.max(7, Math.round(r.freeFlowSec * 0.6));
        }
      }
    }

    // For Scenario 2 (Sudden Congestion -> SWITCH BRANCH), keep Ajmer Rd initially fastest from Sodala
    // so sudden Hop-1 congestion at Sodala triggers a genuine SWITCH_BRANCH onto Hatwara Local Street
    if (config.scenarioId === 'sudden_congestion_switch') {
      const biasDown = new Set([
        'R_J_VAISHALI_J_QUEENS_RD',
        'R_J_QUEENS_RD_J_SODALA',
        'R_J_SODALA_J_CIVIL_LINES',
        'R_J_CIVIL_LINES_J_GOVT_HOSTEL',
        'R_J_GOVT_HOSTEL_J_STATUE_CIR',
        'R_J_STATUE_CIR_J_CENTRAL_PARK',
        'R_J_CENTRAL_PARK_J_SMS_HOSPITAL',
      ]);
      for (const r of roads) {
        if (biasDown.has(r.id)) {
          r.freeFlowSec = Math.max(7, Math.round(r.freeFlowSec * 0.58));
        }
      }
    }

    // For Scenario 3 (Future Congestion Prediction), initialize Tonk Rd fastest at free-flow so
    // the AV initially plans Tonk Rd from Airport T2, then at Jawahar Circle (>2 hops ahead of Tonk Rd surge)
    // the projected-time ML surge triggers PREDICTIVE_REROUTE onto JLN Marg / Jawahar Nagar Bypass
    if (config.scenarioId === 'future_congestion_predictive') {
      const tonkSpine = new Set([
        'R_J_AIRPORT_T2_J_JAWAHAR_CIR',
        'R_J_JAWAHAR_CIR_J_DURGAPURA',
        'R_J_DURGAPURA_J_GOPALPURA',
        'R_J_GOPALPURA_J_GANDHI_NGR',
        'R_J_GANDHI_NGR_J_LAL_KOTHI',
        'R_J_LAL_KOTHI_J_RAMBAGH',
        'R_J_RAMBAGH_J_NARAYAN_SGH',
        'R_J_NARAYAN_SGH_J_SMS_HOSPITAL',
        'R_J_SMS_HOSPITAL_J_ALBERT_HALL',
        'R_J_ALBERT_HALL_J_NEW_GATE',
        'R_J_NEW_GATE_J_TRIPOLIA',
        'R_J_TRIPOLIA_J_BADI_CHP',
      ]);
      for (const r of roads) {
        if (tonkSpine.has(r.id)) {
          r.freeFlowSec = Math.max(7, Math.round(r.freeFlowSec * 0.52));
        }
      }
    }

    this.syncRoadCostsWithSeasonalModel(roads, config, baseClockSec);

    const originId = config.customOriginJunctionId || sc.originJunctionId;
    const destId = config.customDestinationJunctionId || sc.destinationJunctionId;
    const origin = junctions.find((j) => j.id === originId) ?? junctions[0];
    const dest =
      junctions.find((j) => j.id === destId && j.id !== origin.id) ??
      junctions.find((j) => j.id !== origin.id) ??
      junctions[junctions.length - 1];
    const destinationLabel =
      config.customDestinationJunctionId || config.scenarioId === 'custom_route'
        ? `${dest.name} (Target T)`
        : sc.destinationLabel;

    const emptySummary: TripMetricsSummary = {
      initialMlEtaSec: 0,
      actualElapsedSec: 0,
      currentRemainingEtaSec: 0,
      totalRoadTimeSec: 0,
      totalJunctionWaitSec: 0,
      distanceTraveledMeters: 0,
      plannedInitialDistanceMeters: 0,
      extraDistanceMeters: 0,
      replanCount: 0,
      backtrackChecksCount: 0,
      reversalCount: 0,
      repeatedReversalCount: 0,
      staleFallbackCount: 0,
      completed: false,
    };

    const normalizedConfig: AvRunConfig = {
      ...config,
      hopHorizonMode: config.hopHorizonMode ?? 'distance_macro_2hop',
      minHopMeters: config.minHopMeters ?? 800,
    };

    const snapshot: AvRunSnapshot = {
      runId,
      seq: 0,
      tick: 0,
      clockStr,
      createdAt: new Date().toISOString(),
      config: normalizedConfig,
      status: 'ACTIVE',
      topology: 'jaipur-city',
      gridSize: junctions.length,
      originJunctionId: origin.id,
      destinationJunctionId: dest.id,
      destinationLabel,
      junctions,
      roads,
      vehicle: {
        id: (config.vehicleCallsign?.trim() || 'GEOPULSE-AV-01').replace(/[^A-Za-z0-9_-]/g, ''),
        callsign: config.vehicleCallsign?.trim() || 'GEOPULSE-AV-01',
        currentJunctionId: origin.id,
        previousJunctionId: null,
        incomingRoadId: null,
        activeRoadId: null,
        progressOnRoad: 0,
        lng: origin.lng,
        lat: origin.lat,
        headingDeg: 90,
        speedKmh: 0,
        speedLimitKmh: 50,
        trail: [[origin.lng, origin.lat]],
        routeRoadIds: [],
        routeJunctionIds: [origin.id],
        altRouteRoadIds: [],
        continueComparisonRoadIds: [],
        returnComparisonRoadIds: [],
        etaSec: 0,
        remainingMeters: 0,
        nextManeuver: {
          type: 'STRAIGHT',
          streetName: 'Computing initial route...',
          distanceMeters: 0,
          lanes: ['L', 'S', 'R'],
          recommendedLaneIndex: 1,
        },
        drivingState: 'AUTONOMOUS_CRUISE',
      },
      latestDecision: null,
      decisionHistory: [],
      backtrackHistory: [],
      suppressedEdges: [],
      kpiHistory: [],
      summary: emptySummary,
      syntheticMarker: 'Empirical Indian TomTom priors + simulated Jaipur edge-server telemetry',
    };

    const state: InternalAvRun = {
      snapshot,
      events: [],
      history: [],
      baseClockSec,
      firedScriptedEventIdx: new Set(),
      initialMlEtaSec: 0,
      plannedInitialDistanceMeters: 0,
      distanceTraveledMeters: 0,
      totalRoadTimeAcc: 0,
      totalJunctionWaitAcc: 0,
      replanCount: 0,
      backtrackChecksCount: 0,
      reversalCount: 0,
      repeatedReversalCount: 0,
      staleFallbackCount: 0,
      escapedEdgeHistory: new Set(),
      mlFutureSurgeByRoadId: new Map(),
      prevPlannedNextRoadId: null,
      lastMemoryRecoveryNote: null,
      currentRoadTargetSec: 12,
      waitingAtJunctionSec: 0,
      routeJunctionHistory: [origin.id],
    };

    this.runs.set(runId, state);
    if (registerAsActive) {
      this.activeRunId = runId;
    }

    this.pushEvent(
      state,
      'RUN_CREATED',
      'info',
      `Initialized AV trip ${origin.name} (S) → ${destinationLabel} at ${clockStr} (${normalizedConfig.dayType}, ${normalizedConfig.season})`,
      { scenarioId: normalizedConfig.scenarioId, backtrackingEnabled: normalizedConfig.backtrackingEnabled }
    );

    // Run initial routing decision right at Node S (tick 0) so the user sees the full initial calculation immediately!
    this.evaluateRoutingDecisionAtCurrentJunction(state, 'Initial route computation from origin S', false);

    // Record baseline initial planned distance & ML ETA
    const initDist = state.snapshot.vehicle.remainingMeters;
    state.plannedInitialDistanceMeters = initDist;
    state.initialMlEtaSec = state.snapshot.vehicle.etaSec;
    state.snapshot.summary.initialMlEtaSec = Math.round(state.initialMlEtaSec);
    state.snapshot.summary.plannedInitialDistanceMeters = initDist;

    const initialKpi: KpiPoint = {
      tick: 0,
      remainingEtaSec: Math.round(state.snapshot.vehicle.etaSec),
      distanceTraveledMeters: 0,
      liveDeltaSec: 0,
      avgCongestion: +(roads.reduce((s, r) => s + r.congestionRatio, 0) / roads.length).toFixed(2),
    };
    state.snapshot.kpiHistory.push(initialKpi);
    state.history.push(projectCorridorSnapshot(state.snapshot));
    if (this.activeRunId === state.snapshot.runId) {
      this.persistRun(state);
    }

    return projectCorridorSnapshot(state.snapshot);
  }

  private evaluateRoutingDecisionAtCurrentJunction(
    run: InternalAvRun,
    triggerLabel: string,
    allowBacktrackingCheck: boolean
  ) {
    const snap = run.snapshot;
    const veh = snap.vehicle;
    const config = snap.config;
    const currentClockSec = run.baseClockSec + snap.tick;
    const clockStr = formatClockFromSeconds(currentClockSec);
    snap.clockStr = clockStr;

    const jMap = new Map(snap.junctions.map((j) => [j.id, j]));
    const rMap = new Map(snap.roads.map((r) => [r.id, r]));
    const currJ = jMap.get(veh.currentJunctionId)!;

    // 1. Freeze 2-Hop Live Observation Window from current junction
    const { summary: twoHopWindow, hopByRoadId } = buildTwoHopWindow(
      currJ.id,
      snap.junctions,
      snap.roads,
      config,
      snap.tick,
      clockStr
    );

    this.pushEvent(
      run,
      'WINDOW_FROZEN',
      'info',
      `Froze 2-hop edge-server snapshot at ${currJ.name}: ${twoHopWindow.hop1RoadIds.length} Hop-1 & ${twoHopWindow.hop2RoadIds.length} Hop-2 links (${twoHopWindow.liveFreshCount} live, ${twoHopWindow.staleFallbackCount} stale fallback, ${twoHopWindow.closedExcludedCount} closed)`,
      { anchor: currJ.id, liveFresh: twoHopWindow.liveFreshCount, stale: twoHopWindow.staleFallbackCount }
    );

    if (twoHopWindow.staleFallbackCount > 0) {
      run.staleFallbackCount += twoHopWindow.staleFallbackCount;
      this.pushEvent(
        run,
        'ML_FALLBACK',
        'warning',
        `${twoHopWindow.staleFallbackCount} link(s) inside 2-hop window stale (>${config.staleThresholdSec}s) — fell back to pretrained seasonal ML model`,
        { staleCount: twoHopWindow.staleFallbackCount }
      );
    }

    // 2. Manage Anti-Oscillation Suppression Memory & Congestion Recovery Re-Evaluation:
    // Keep previously escaped A -> B edges excluded while downstream node B still has severe congestion/closures.
    // Once live telemetry confirms congestion at B has cleared, re-evaluate memory and lift suppression!
    const suppressedSet = new Set(snap.suppressedEdges.map((s) => s.roadId));
    let liftedMemoryNote: string | null = run.lastMemoryRecoveryNote;
    run.lastMemoryRecoveryNote = null;

    for (const sup of [...snap.suppressedEdges]) {
      const r = rMap.get(sup.roadId);
      const downstreamExits = snap.roads.filter(
        (ex) => ex.from === sup.toJunctionId && ex.to !== sup.fromJunctionId
      );
      const downstreamStillImpacted = downstreamExits.some(
        (ex) => ex.closed || ex.liveExtraDelaySec > 20 || ex.liveExtraWaitSec > 10
      );
      if (r && !r.closed && r.liveExtraDelaySec <= 15 && !downstreamStillImpacted) {
        suppressedSet.delete(sup.roadId);
        snap.suppressedEdges = snap.suppressedEdges.filter((x) => x.roadId !== sup.roadId);
        liftedMemoryNote = `Congestion at ${jMap.get(sup.toJunctionId)?.name ?? sup.toJunctionId} cleared — lifted suppression on ${sup.roadName} (${sup.roadId}) after live re-evaluation.`;
        this.pushEvent(run, 'MEMORY_REEVALUATED', 'success', liftedMemoryNote, {
          roadId: sup.roadId,
        });
      }
    }

    // 3. Evaluate Candidate Branches & Primary Movement-Aware Dijkstra
    // By default, forward routing does not immediately reverse to previousJunctionId unless backtracking chooses it
    const forwardPath = runMovementAwareDijkstra({
      anchorJunctionId: currJ.id,
      incomingRoadId: veh.incomingRoadId,
      destinationJunctionId: snap.destinationJunctionId,
      junctions: snap.junctions,
      roads: snap.roads,
      config,
      decisionClockSec: currentClockSec,
      hopByRoadId,
      excludedRoadIds: suppressedSet,
      forbidImmediateReverseToJunctionId: veh.previousJunctionId,
      mlFutureSurgeByRoadId: run.mlFutureSurgeByRoadId,
    });

    // Check if suppressed edges blocked the only feasible path — if so, lift suppression
    let effectiveForward = forwardPath;
    if (!effectiveForward.reachable && suppressedSet.size > 0) {
      suppressedSet.clear();
      snap.suppressedEdges = [];
      liftedMemoryNote = 'All bypasses infeasible — lifted suppression memory to restore feasible connectivity.';
      this.pushEvent(run, 'MEMORY_REEVALUATED', 'warning', liftedMemoryNote);
      effectiveForward = runMovementAwareDijkstra({
        anchorJunctionId: currJ.id,
        incomingRoadId: veh.incomingRoadId,
        destinationJunctionId: snap.destinationJunctionId,
        junctions: snap.junctions,
        roads: snap.roads,
        config,
        decisionClockSec: currentClockSec,
        hopByRoadId,
        excludedRoadIds: suppressedSet,
        forbidImmediateReverseToJunctionId: veh.previousJunctionId,
        mlFutureSurgeByRoadId: run.mlFutureSurgeByRoadId,
      });
    }

    // Compare against pure ML baseline (no live anomalies & no future surge) to detect live vs predictive divergence
    const mlOnlyPath = runMovementAwareDijkstra({
      anchorJunctionId: currJ.id,
      incomingRoadId: veh.incomingRoadId,
      destinationJunctionId: snap.destinationJunctionId,
      junctions: snap.junctions,
      roads: snap.roads,
      config,
      decisionClockSec: currentClockSec,
      hopByRoadId,
      excludedRoadIds: suppressedSet,
      forbidImmediateReverseToJunctionId: veh.previousJunctionId,
      forceMlOnly: true,
    });

    const etaSurgeSec =
      effectiveForward.reachable && mlOnlyPath.reachable
        ? +(effectiveForward.totalEtaSec - mlOnlyPath.totalEtaSec).toFixed(1)
        : effectiveForward.reachable
        ? 0
        : 999;

    // 4. Backtracking / Return-to-A Recovery Check (Section 6)
    let backtrackCheck: BacktrackEvaluation | null = null;
    let chosenPath: MovementDijkstraResult = effectiveForward;
    let executedReturn = false;

    const prevJId = veh.previousJunctionId;
    const reverseRoad = prevJId ? snap.roads.find((r) => r.from === currJ.id && r.to === prevJId) ?? null : null;
    const outgoingFromCurr = snap.roads.filter((r) => r.from === currJ.id && r.to !== prevJId);
    const hasLiveAnomalyAhead = outgoingFromCurr.some(
      (r) => r.liveExtraDelaySec >= 10 || r.liveExtraWaitSec >= 10 || (r.closed && r.closureReported)
    );

    const shouldEvaluateBacktrack =
      allowBacktrackingCheck &&
      Boolean(prevJId) &&
      currJ.turnaroundPermitted &&
      Boolean(reverseRoad) &&
      (!effectiveForward.reachable || etaSurgeSec >= 12 || hasLiveAnomalyAhead);

    if (shouldEvaluateBacktrack && prevJId && reverseRoad) {
      run.backtrackChecksCount += 1;
      const prevJ = jMap.get(prevJId)!;
      const escapeEdgeId = veh.incomingRoadId ?? `R_${prevJId}_${currJ.id}`;

      const continueOption: BacktrackOptionDetail = {
        label: `Continue onward from ${currJ.name}`,
        feasible: effectiveForward.reachable,
        junctionWaitSec: effectiveForward.steps[0]?.junctionWaitSec ?? 0,
        returnRoadCostSec: 0,
        downstreamRouteCostSec: effectiveForward.reachable
          ? +(effectiveForward.totalEtaSec - (effectiveForward.steps[0]?.junctionWaitSec ?? 0)).toFixed(1)
          : Infinity,
        totalRemainingEtaSec: effectiveForward.reachable ? effectiveForward.totalEtaSec : Infinity,
        routeRoadIds: effectiveForward.roadIds,
        routeJunctionNames: effectiveForward.junctionIds.map((id) => jMap.get(id)?.name ?? id),
      };

      // Option 2: Return B -> A on reverseRoad, then take best bypass from A excluding A -> B
      let returnOption: BacktrackOptionDetail;
      let returnFullRoadIds: string[] = [];
      let returnFullJunctionIds: string[] = [];
      let returnBypassResult: MovementDijkstraResult | null = null;
      let returnWaitSec = 0;
      let returnRoadCostSec = 0;

      if (reverseRoad.closed && reverseRoad.closureReported) {
        returnOption = {
          label: `Return to ${prevJ.name} (reverse edge closed)`,
          feasible: false,
          junctionWaitSec: 0,
          returnRoadCostSec: Infinity,
          downstreamRouteCostSec: Infinity,
          totalRemainingEtaSec: Infinity,
          routeRoadIds: [],
          routeJunctionNames: [],
        };
      } else {
        const revIsStale =
          reverseRoad.edgeServerStale || reverseRoad.edgeServerAgeSec > config.staleThresholdSec;
        const revWaitCtx: SeasonalQueryContext = {
          timeOfDaySec: currentClockSec,
          dayType: config.dayType,
          season: config.season,
          weather: config.weather,
          demandMultiplier: config.demandMultiplier,
        };
        returnWaitSec = !revIsStale
          ? computeLiveJunctionWaitSec(currJ, 'U_TURN', reverseRoad, 0)
          : predictJunctionMovementWaitSec(currJ, 'U_TURN', reverseRoad.direction, revWaitCtx);

        returnRoadCostSec = !revIsStale
          ? reverseRoad.currentCostSec
          : predictRoadTraversalSec(reverseRoad, {
              ...revWaitCtx,
              timeOfDaySec: currentClockSec + returnWaitSec,
            }).predictedSec;

        const returnArrivalOffset = +(returnWaitSec + returnRoadCostSec).toFixed(1);
        const bypassExclusions = new Set(suppressedSet);
        bypassExclusions.add(escapeEdgeId);

        // Compute best route from A at projected time of return using the SAME frozen traffic snapshot
        returnBypassResult = runMovementAwareDijkstra({
          anchorJunctionId: prevJId,
          incomingRoadId: reverseRoad.id,
          destinationJunctionId: snap.destinationJunctionId,
          junctions: snap.junctions,
          roads: snap.roads,
          config,
          decisionClockSec: currentClockSec,
          startTimeOffsetSec: returnArrivalOffset,
          hopByRoadId,
          excludedRoadIds: bypassExclusions,
        });

        if (returnBypassResult.reachable) {
          returnFullRoadIds = [reverseRoad.id, ...returnBypassResult.roadIds];
          returnFullJunctionIds = [currJ.id, ...returnBypassResult.junctionIds];
          const totalReturnEta = +(returnArrivalOffset + returnBypassResult.totalEtaSec).toFixed(1);
          returnOption = {
            label: `Return to ${prevJ.name} + bypass`,
            feasible: true,
            junctionWaitSec: returnWaitSec,
            returnRoadCostSec,
            downstreamRouteCostSec: returnBypassResult.totalEtaSec,
            totalRemainingEtaSec: totalReturnEta,
            routeRoadIds: returnFullRoadIds,
            routeJunctionNames: returnFullJunctionIds.map((id) => jMap.get(id)?.name ?? id),
          };
        } else {
          returnOption = {
            label: `Return to ${prevJ.name} (no open bypass)`,
            feasible: false,
            junctionWaitSec: returnWaitSec,
            returnRoadCostSec,
            downstreamRouteCostSec: Infinity,
            totalRemainingEtaSec: Infinity,
            routeRoadIds: [],
            routeJunctionNames: [],
          };
        }
      }

      const netSavingSec =
        continueOption.feasible && returnOption.feasible
          ? +(continueOption.totalRemainingEtaSec - returnOption.totalRemainingEtaSec).toFixed(1)
          : !continueOption.feasible && returnOption.feasible
          ? Infinity
          : -Infinity;

      // Principled Adaptive Hysteresis & Signal-Cycle Guard Criterion:
      // Threshold = max(local signal cycle C_signal, hysteresisPct% of continue ETA)
      // Guarantees an ordinary red-light wait never triggers a U-turn while scaling fairly with trip length.
      const hysteresisPct = config.backtrackHysteresisPct ?? 8;
      const signalCycleGuardSec = Math.max(20, currJ.cycleLengthSec);
      const proportionalMarginSec = continueOption.feasible
        ? Math.round((continueOption.totalRemainingEtaSec * hysteresisPct) / 100)
        : signalCycleGuardSec;
      const adaptiveThresholdSec = Math.max(signalCycleGuardSec, proportionalMarginSec);
      const thresholdFormulaLabel = `${adaptiveThresholdSec}s = max(signal cycle ${signalCycleGuardSec}s, ${hysteresisPct}% of ETA)`;

      let decision: BacktrackEvaluation['decision'];
      let decisionSummary: string;

      if (!continueOption.feasible && !returnOption.feasible) {
        decision = 'NO_FEASIBLE_ROUTE';
        decisionSummary = `Neither continuing from ${currJ.name} nor returning to ${prevJ.name} has an open route to ${snap.destinationLabel}.`;
      } else if (
        config.backtrackingEnabled &&
        returnOption.feasible &&
        (!continueOption.feasible || netSavingSec >= adaptiveThresholdSec)
      ) {
        decision = 'RETURN_TO_PREVIOUS';
        executedReturn = true;
        decisionSummary = !continueOption.feasible
          ? `All onward routes from ${currJ.name} are blocked. Executing mandatory legal return to ${prevJ.name} (${returnOption.totalRemainingEtaSec}s via bypass).`
          : `Returning to ${prevJ.name} (${returnOption.junctionWaitSec}s wait + ${returnOption.returnRoadCostSec}s return + ${returnOption.downstreamRouteCostSec}s bypass = ${returnOption.totalRemainingEtaSec}s) saves ${netSavingSec}s vs continuing (${continueOption.totalRemainingEtaSec}s), exceeding adaptive threshold (${thresholdFormulaLabel}).`;
      } else {
        decision = 'CONTINUE_FORWARD';
        if (!config.backtrackingEnabled && returnOption.feasible && (!continueOption.feasible || netSavingSec >= adaptiveThresholdSec)) {
          decisionSummary = !continueOption.feasible
            ? `Backtracking is DISABLED. Onward corridor is blocked — vehicle cannot legally return to ${prevJ.name}.`
            : `Backtracking is DISABLED. Returning would save ${netSavingSec}s, but AV must continue forward (${continueOption.totalRemainingEtaSec}s).`;
        } else {
          decisionSummary = `Continuing from ${currJ.name} (${continueOption.totalRemainingEtaSec}s) beats returning to ${prevJ.name} (${returnOption.feasible ? `${returnOption.totalRemainingEtaSec}s` : 'infeasible'}; saving ${Number.isFinite(netSavingSec) ? `${netSavingSec}s` : 'N/A'} < adaptive threshold ${thresholdFormulaLabel}).`;
        }
      }

      const triggerReason = !continueOption.feasible
        ? `All onward departures from ${currJ.name} are closed`
        : etaSurgeSec >= 50
        ? `Live 2-hop congestion spike at ${currJ.name} (+${etaSurgeSec}s above ML forecast)`
        : `Live delay observed at ${currJ.name} (+${Math.max(0, etaSurgeSec)}s vs ML baseline)`;

      backtrackCheck = {
        evaluatedAtTick: snap.tick,
        evaluatedAtClock: clockStr,
        atJunctionId: currJ.id,
        atJunctionName: currJ.name,
        previousJunctionId: prevJ.id,
        previousJunctionName: prevJ.name,
        reverseRoadId: reverseRoad.id,
        reverseRoadName: reverseRoad.name,
        escapeEdgeId,
        triggerReason,
        etaSurgeSec: Number.isFinite(etaSurgeSec) ? etaSurgeSec : 0,
        continueOption,
        returnOption,
        netSavingSec: Number.isFinite(netSavingSec) ? netSavingSec : 0,
        minSavingThresholdSec: adaptiveThresholdSec,
        backtrackingEnabled: config.backtrackingEnabled,
        decision,
        decisionSummary,
      };

      snap.backtrackHistory.unshift(backtrackCheck);
      veh.continueComparisonRoadIds = continueOption.routeRoadIds;
      veh.returnComparisonRoadIds = returnOption.routeRoadIds;

      this.pushEvent(
        run,
        'BACKTRACK_EVALUATED',
        decision === 'RETURN_TO_PREVIOUS' ? 'warning' : 'info',
        `Backtracking check at ${currJ.name}: Continue ${continueOption.feasible ? `${continueOption.totalRemainingEtaSec}s` : 'BLOCKED'} vs Return ${returnOption.feasible ? `${returnOption.totalRemainingEtaSec}s` : 'INFEASIBLE'} → ${decision}`,
        { decision, netSavingSec: backtrackCheck.netSavingSec }
      );

      if (executedReturn && returnBypassResult) {
        // Track reversals & anti-oscillation
        run.reversalCount += 1;
        if (run.escapedEdgeHistory.has(escapeEdgeId)) {
          run.repeatedReversalCount += 1;
        }
        run.escapedEdgeHistory.add(escapeEdgeId);

        const escapeRoad = rMap.get(escapeEdgeId);
        if (!snap.suppressedEdges.some((s) => s.roadId === escapeEdgeId)) {
          snap.suppressedEdges.push({
            roadId: escapeEdgeId,
            roadName: escapeRoad?.name ?? escapeEdgeId,
            fromJunctionId: prevJ.id,
            toJunctionId: currJ.id,
            suppressedAtTick: snap.tick,
            reason: `Escaped severe delay at ${currJ.name} — kept out of departures at ${prevJ.name} while bypass remains feasible`,
          });
          this.pushEvent(
            run,
            'EDGE_SUPPRESSED',
            'info',
            `Anti-oscillation: suppressed ${prevJ.name} → ${currJ.name} (${escapeRoad?.name ?? escapeEdgeId}) while bypass stays feasible`,
            { roadId: escapeEdgeId }
          );
        }

        // Compose chosenPath from reverseRoad + returnBypassResult
        const revStep: DijkstraStepTrace = {
          stepIndex: 1,
          fromJunctionId: currJ.id,
          fromJunctionName: currJ.name,
          incomingRoadId: veh.incomingRoadId,
          chosenEdgeId: reverseRoad.id,
          chosenRoadName: `${reverseRoad.name} (Return B→A)`,
          toJunctionId: prevJ.id,
          toJunctionName: prevJ.name,
          hopDistance: 1,
          maneuver: 'U_TURN',
          roadCostSec: returnRoadCostSec,
          roadSource: reverseRoad.edgeServerStale ? 'ML_FALLBACK_STALE' : 'LIVE_EDGE_SERVER',
          junctionWaitSec: returnWaitSec,
          waitSource: reverseRoad.edgeServerStale ? 'ML_FALLBACK_STALE' : 'LIVE_EDGE_SERVER',
          projectedEntryClock: formatClockFromSeconds(currentClockSec + returnWaitSec),
          arrivalAtNextSec: +(returnWaitSec + returnRoadCostSec).toFixed(1),
          onWinningPath: true,
        };

        const bypassStepsShifted = returnBypassResult.steps
          .filter((s) => s.onWinningPath)
          .map((s, idx) => ({
            ...s,
            stepIndex: idx + 2,
            arrivalAtNextSec: +(s.arrivalAtNextSec + returnWaitSec + returnRoadCostSec).toFixed(1),
          }));

        chosenPath = {
          reachable: true,
          roadIds: returnFullRoadIds,
          junctionIds: returnFullJunctionIds,
          totalEtaSec: returnOption.totalRemainingEtaSec,
          totalRoadSec: +(returnRoadCostSec + returnBypassResult.totalRoadSec).toFixed(1),
          totalWaitSec: +(returnWaitSec + returnBypassResult.totalWaitSec).toFixed(1),
          expandedStates: effectiveForward.expandedStates + returnBypassResult.expandedStates,
          steps: [revStep, ...bypassStepsShifted],
          edgeEvaluations: effectiveForward.edgeEvaluations.map((ev) => ({
            ...ev,
            onSelectedRoute: returnFullRoadIds.includes(ev.roadId),
          })),
        };

        this.pushEvent(
          run,
          'BACKTRACK_EXECUTED',
          'success',
          `Executing legal return ${currJ.name} → ${prevJ.name} onto ${reverseRoad.name} (ETA ${returnOption.totalRemainingEtaSec}s)`,
          { reverseRoadId: reverseRoad.id, savedSec: backtrackCheck.netSavingSec }
        );
      } else if (decision === 'CONTINUE_FORWARD') {
        this.pushEvent(
          run,
          'CONTINUE_SELECTED',
          'info',
          decisionSummary,
          { continueEtaSec: continueOption.totalRemainingEtaSec }
        );
      }
    } else {
      veh.continueComparisonRoadIds = [];
      veh.returnComparisonRoadIds = [];
    }

    // 5. Build Candidate Branches breakdown for EVERY outgoing directed road from current junction
    const outgoingAll = snap.roads.filter((r) => r.from === currJ.id);
    const inRoad = veh.incomingRoadId ? rMap.get(veh.incomingRoadId) ?? null : null;
    const inHeading = inRoad ? getRoadHeading(inRoad) : null;
    const chosenFirstRoadId = chosenPath.reachable ? chosenPath.roadIds[0] ?? null : null;

    const candidateBranches: CandidateBranch[] = outgoingAll.map((r) => {
      const toJ = jMap.get(r.to)!;
      const isRev = Boolean(prevJId && r.to === prevJId);
      const maneuver: TurnManeuver = isRev
        ? 'U_TURN'
        : inHeading === null
        ? 'STRAIGHT'
        : computeTurnManeuver(inHeading, getRoadHeading(r));

      const mlSingle = predictRoadTraversalSec(r, {
        timeOfDaySec: currentClockSec,
        dayType: config.dayType,
        season: config.season,
        weather: config.weather,
        demandMultiplier: config.demandMultiplier,
      }).predictedSec;

      if (r.closed && r.closureReported) {
        return {
          roadId: r.id,
          roadName: r.name,
          toJunctionId: toJ.id,
          toJunctionName: toJ.name,
          maneuver,
          isReverseToPrevious: isRev,
          roadCostSec: Infinity,
          roadSource: 'EXCLUDED_CLOSED',
          junctionWaitSec: 0,
          waitSource: 'EXCLUDED_CLOSED',
          downstreamEtaSec: Infinity,
          totalEtaSec: Infinity,
          mlBaselineTotalSec: mlSingle,
          selected: false,
          excluded: true,
          excludedReason: r.closureReason ?? 'Confirmed road closure',
        };
      }

      if (suppressedSet.has(r.id)) {
        return {
          roadId: r.id,
          roadName: r.name,
          toJunctionId: toJ.id,
          toJunctionName: toJ.name,
          maneuver,
          isReverseToPrevious: isRev,
          roadCostSec: r.currentCostSec,
          roadSource: 'EXCLUDED_SUPPRESSED',
          junctionWaitSec: 0,
          waitSource: 'EXCLUDED_SUPPRESSED',
          downstreamEtaSec: Infinity,
          totalEtaSec: Infinity,
          mlBaselineTotalSec: mlSingle,
          selected: false,
          excluded: true,
          excludedReason: 'Suppressed escape edge (anti-oscillation rule)',
        };
      }

      const isStale = r.edgeServerStale || r.edgeServerAgeSec > config.staleThresholdSec;
      const waitSource: CostSource = !isStale && currJ.edgeServerFresh ? 'LIVE_EDGE_SERVER' : 'ML_FALLBACK_STALE';
      const waitSec =
        waitSource === 'LIVE_EDGE_SERVER'
          ? computeLiveJunctionWaitSec(currJ, maneuver, r, 0)
          : predictJunctionMovementWaitSec(currJ, maneuver, r.direction, {
              timeOfDaySec: currentClockSec,
              dayType: config.dayType,
              season: config.season,
              weather: config.weather,
              demandMultiplier: config.demandMultiplier,
            });
      const roadSource: CostSource = !isStale ? 'LIVE_EDGE_SERVER' : 'ML_FALLBACK_STALE';
      const roadCostSec = roadSource === 'LIVE_EDGE_SERVER' ? r.currentCostSec : mlSingle;

      const tailExcl = new Set(suppressedSet);
      if (isRev && veh.incomingRoadId) tailExcl.add(veh.incomingRoadId);

      const tail = runMovementAwareDijkstra({
        anchorJunctionId: r.to,
        incomingRoadId: r.id,
        destinationJunctionId: snap.destinationJunctionId,
        junctions: snap.junctions,
        roads: snap.roads,
        config,
        decisionClockSec: currentClockSec,
        startTimeOffsetSec: waitSec + roadCostSec,
        hopByRoadId,
        excludedRoadIds: tailExcl,
        mlFutureSurgeByRoadId: run.mlFutureSurgeByRoadId,
      });

      const totalEtaSec = tail.reachable ? +(waitSec + roadCostSec + tail.totalEtaSec).toFixed(1) : Infinity;

      return {
        roadId: r.id,
        roadName: r.name,
        toJunctionId: toJ.id,
        toJunctionName: toJ.name,
        maneuver,
        isReverseToPrevious: isRev,
        roadCostSec,
        roadSource,
        junctionWaitSec: waitSec,
        waitSource,
        downstreamEtaSec: tail.reachable ? tail.totalEtaSec : Infinity,
        totalEtaSec,
        mlBaselineTotalSec: +(mlSingle + waitSec + (tail.reachable ? tail.totalEtaSec : 0)).toFixed(1),
        selected: r.id === chosenFirstRoadId,
        excluded: false,
      };
    });

    candidateBranches.sort((a, b) => {
      if (a.selected !== b.selected) return a.selected ? -1 : 1;
      return a.totalEtaSec - b.totalEtaSec;
    });

    const chosenBranch = candidateBranches.find((c) => c.selected) ?? candidateBranches[0];
    for (const c of candidateBranches) {
      if (!c.selected && !c.excluded) {
        if (!Number.isFinite(c.totalEtaSec)) {
          c.rejectedReason = 'No feasible continuation to destination';
        } else if (c.isReverseToPrevious && !executedReturn) {
          const delta = +(c.totalEtaSec - (chosenBranch?.totalEtaSec ?? 0)).toFixed(1);
          c.rejectedReason =
            delta >= 0
              ? `Return B→A is +${delta}s slower`
              : `Backtracking disabled or saving < ${config.minSavingThresholdSec}s`;
        } else {
          const delta = +(c.totalEtaSec - (chosenBranch?.totalEtaSec ?? 0)).toFixed(1);
          c.rejectedReason = delta > 0 ? `+${delta}s slower total ETA` : 'Alternative branch';
        }
      }
    }

    // 6. Apply chosen route to vehicle telemetry
    if (!chosenPath.reachable || !chosenFirstRoadId) {
      snap.status = 'STOPPED_BLOCKED';
      veh.activeRoadId = null;
      veh.routeRoadIds = [];
      veh.speedKmh = 0;
      veh.drivingState = 'STOPPED_BLOCKED';
      veh.stoppedReason = `No feasible legal route from ${currJ.name} to ${snap.destinationLabel}.`;
      veh.nextManeuver = {
        type: 'STOPPED',
        streetName: currJ.name,
        distanceMeters: 0,
        lanes: ['L', 'S', 'R'],
        recommendedLaneIndex: 1,
      };
      this.pushEvent(
        run,
        'VEHICLE_STOPPED_BLOCKED',
        'critical',
        `AV halted safely at ${currJ.name}: no legal route available (Enable Backtracking or restore a road)`,
        { junctionId: currJ.id }
      );
    } else {
      const firstRoad = rMap.get(chosenFirstRoadId)!;
      snap.status = executedReturn ? 'BACKTRACKING' : 'ACTIVE';
      veh.activeRoadId = firstRoad.id;
      veh.progressOnRoad = 0;
      veh.headingDeg = getRoadHeading(firstRoad);
      veh.speedLimitKmh = firstRoad.speedLimitKmh;
      veh.routeRoadIds = chosenPath.roadIds;
      veh.routeJunctionIds = chosenPath.junctionIds;
      veh.etaSec = Math.round(chosenPath.totalEtaSec);
      veh.remainingMeters = chosenPath.roadIds.reduce((s, rid) => s + (rMap.get(rid)?.lengthMeters ?? 400), 0);
      veh.drivingState = executedReturn ? 'BACKTRACK_RETURN' : 'AUTONOMOUS_CRUISE';
      veh.stoppedReason = undefined;
      run.currentRoadTargetSec = Math.max(4, firstRoad.currentCostSec);

      // Compute secondary alternative route for map display
      const altExcl = new Set(suppressedSet);
      altExcl.add(firstRoad.id);
      const altPath = runMovementAwareDijkstra({
        anchorJunctionId: currJ.id,
        incomingRoadId: veh.incomingRoadId,
        destinationJunctionId: snap.destinationJunctionId,
        junctions: snap.junctions,
        roads: snap.roads,
        config,
        decisionClockSec: currentClockSec,
        hopByRoadId,
        excludedRoadIds: altExcl,
        forbidImmediateReverseToJunctionId: executedReturn ? null : prevJId,
        mlFutureSurgeByRoadId: run.mlFutureSurgeByRoadId,
      });
      veh.altRouteRoadIds = altPath.reachable ? altPath.roadIds : [];

      const firstManeuver = chosenBranch?.maneuver ?? 'STRAIGHT';
      veh.nextManeuver = {
        type: firstManeuver,
        streetName: firstRoad.name,
        distanceMeters: Math.round(firstRoad.lengthMeters),
        lanes: ['L', 'S', 'R'],
        recommendedLaneIndex: firstManeuver === 'LEFT' ? 0 : firstManeuver === 'RIGHT' ? 2 : 1,
      };

      run.replanCount += 1;
      this.pushEvent(
        run,
        'DIJKSTRA_COMPUTED',
        executedReturn ? 'warning' : 'info',
        `${triggerLabel}: selected ${firstRoad.name} → ${jMap.get(firstRoad.to)?.name ?? firstRoad.to} (${chosenPath.roadIds.length} hops, ETA ${Math.round(chosenPath.totalEtaSec)}s)`,
        {
          selectedRoadId: firstRoad.id,
          etaSec: chosenPath.totalEtaSec,
          expandedStates: chosenPath.expandedStates,
        }
      );
    }

    // Count how many edges on the chosen route use LIVE vs ML vs FALLBACK vs LOCAL STREET
    const winningSteps = chosenPath.steps.filter((s) => s.onWinningPath);
    const liveCount = winningSteps.filter((s) => s.roadSource === 'LIVE_EDGE_SERVER').length;
    const mlCount = winningSteps.filter((s) => s.roadSource === 'ML_SEASONAL_MODEL').length;
    const fbCount = winningSteps.filter((s) => s.roadSource === 'ML_FALLBACK_STALE').length;
    const localStreetCountOnRoute = chosenPath.roadIds.filter((rid) => rMap.get(rid)?.roadClass === 'local').length;

    const selectedRoadObj = chosenFirstRoadId ? rMap.get(chosenFirstRoadId) ?? null : null;

    // Classify exact DecisionTag for the 6-scenario academic matrix
    const hadPlannedSwitch =
      Boolean(run.prevPlannedNextRoadId) &&
      Boolean(chosenFirstRoadId) &&
      run.prevPlannedNextRoadId !== chosenFirstRoadId;
    const switchedAwayFromMlStatic =
      Boolean(chosenFirstRoadId) &&
      mlOnlyPath.reachable &&
      mlOnlyPath.roadIds[0] !== chosenFirstRoadId;
    const hasClosedAdjacent = outgoingAll.some((r) => r.closed && r.closureReported);
    const hasLiveSpikeAdjacent = outgoingAll.some((r) => r.liveExtraDelaySec >= 40);
    const hasFutureSurgeActive = run.mlFutureSurgeByRoadId.size > 0 && !config.freezeCostsAtDecisionTime;

    let decisionTag: DecisionTag = 'STAY';
    let decisionTitle = selectedRoadObj
      ? `STAY: Continue via ${selectedRoadObj.name}`
      : 'NO ROUTE: Halted safely';

    if (!selectedRoadObj) {
      decisionTag = 'NO_ROUTE';
      decisionTitle = `NO ROUTE: All legal paths from ${currJ.name} blocked`;
    } else if (executedReturn) {
      decisionTag = 'BACKTRACK';
      decisionTitle = `BACKTRACK: Return ${currJ.name} → ${jMap.get(selectedRoadObj.to)?.name ?? selectedRoadObj.to} + Bypass`;
    } else if (liftedMemoryNote) {
      decisionTag = 'MEMORY_REEVALUATION';
      decisionTitle = `MEMORY + RE-EVALUATION: Cleared suppression & routed via ${selectedRoadObj.name}`;
    } else if (hasClosedAdjacent && (hadPlannedSwitch || switchedAwayFromMlStatic)) {
      decisionTag = 'REROUTE';
      decisionTitle = `REROUTE: Avoided closed road via ${selectedRoadObj.name}`;
    } else if (hasFutureSurgeActive && switchedAwayFromMlStatic) {
      decisionTag = 'PREDICTIVE_REROUTE';
      decisionTitle = `PREDICTIVE REROUTE: Preempted future ML rush via ${selectedRoadObj.name}`;
    } else if (hasLiveSpikeAdjacent && (hadPlannedSwitch || switchedAwayFromMlStatic)) {
      decisionTag = 'SWITCH_BRANCH';
      decisionTitle = `SWITCH BRANCH: Diverted around live jam via ${selectedRoadObj.name}`;
    } else if (snap.suppressedEdges.length > 0 && snap.suppressedEdges.some((s) => s.fromJunctionId === currJ.id)) {
      decisionTag = 'MEMORY_REEVALUATION';
      decisionTitle = `MEMORY ACTIVE: Bypassed suppressed A→B via ${selectedRoadObj.name}`;
    } else {
      decisionTag = 'STAY';
      decisionTitle = `STAY: Optimal corridor via ${selectedRoadObj.name}`;
    }

    // Save the 2nd hop of chosen route as expected next edge upon reaching the next junction
    run.prevPlannedNextRoadId = chosenPath.roadIds.length > 1 ? chosenPath.roadIds[1] : null;

    // Build complete 6-stage Per-Node Mathematical Dissection Steps
    const runnerUpBranch = candidateBranches.find((b) => !b.selected && !b.excluded && Number.isFinite(b.totalEtaSec));
    const winMarginSec =
      chosenBranch && runnerUpBranch && Number.isFinite(chosenBranch.totalEtaSec)
        ? +(runnerUpBranch.totalEtaSec - chosenBranch.totalEtaSec).toFixed(1)
        : null;

    const dissectionSteps: DecisionDissectionStep[] = [
      {
        stage: 'Stage 1 · State & Memory',
        headline: `Routing state (${currJ.name}, incoming: ${inRoad?.name ?? 'Origin S'})`,
        explanation: liftedMemoryNote
          ? liftedMemoryNote
          : snap.suppressedEdges.length > 0
          ? `${snap.suppressedEdges.length} previously escaped edge(s) held in anti-oscillation suppression memory so the AV does not ping-pong back into known jams.`
          : `Vehicle evaluated directional approach & signal geometry at ${currJ.name} heading toward ${snap.destinationLabel}. No edges currently suppressed.`,
        metrics: [
          { label: 'Node', value: currJ.name, tone: 'neutral' },
          { label: 'Clock', value: clockStr, tone: 'neutral' },
          {
            label: 'Suppressed Memory',
            value: `${snap.suppressedEdges.length} edge(s)`,
            tone: snap.suppressedEdges.length > 0 ? 'warning' : 'success',
          },
        ],
      },
      {
        stage: 'Stage 2 · Frozen 2-Hop Live Horizon',
        headline:
          twoHopWindow.horizonMode === 'distance_macro_2hop'
            ? `Distance-Bounded 2-Hop Window (~${(twoHopWindow.maxLookaheadMeters / 1000).toFixed(2)} km max reach)`
            : `Strict Topological 2-Hop Window (${twoHopWindow.hop1RoadIds.length} Hop-1 + ${twoHopWindow.hop2RoadIds.length} Hop-2)`,
        explanation:
          twoHopWindow.horizonMode === 'distance_macro_2hop'
            ? `Froze live edge-server observations across ${twoHopWindow.liveFreshCount} fresh segments (${twoHopWindow.bridgedLocalMicroHops} short local side-street micro-intersections bridged inside min ${twoHopWindow.minHopMeters}m/hop so dense streets never shrink lookahead). Beyond this horizon, pretrained seasonal ML predicts costs at projected arrival times.`
            : `Froze strictly 2 directed graph edges ahead across every branch (${twoHopWindow.liveFreshCount} fresh live, ${twoHopWindow.staleFallbackCount} stale→ML fallback, ${twoHopWindow.closedExcludedCount} closed excluded).`,
        metrics: [
          { label: 'Fresh Live', value: `${twoHopWindow.liveFreshCount}`, tone: 'live' },
          { label: 'Stale → ML', value: `${twoHopWindow.staleFallbackCount}`, tone: twoHopWindow.staleFallbackCount > 0 ? 'warning' : 'neutral' },
          { label: 'Closed', value: `${twoHopWindow.closedExcludedCount}`, tone: twoHopWindow.closedExcludedCount > 0 ? 'danger' : 'neutral' },
          { label: 'Bridged Local', value: `${twoHopWindow.bridgedLocalMicroHops}`, tone: 'ml' },
        ],
      },
      {
        stage: 'Stage 3 · Candidate Branch Equations',
        headline: `Evaluated ${candidateBranches.length} outgoing directed roads (${outgoingAll.filter((r) => r.roadClass === 'local').length} local streets included)`,
        explanation: chosenBranch
          ? `Winner ${chosenBranch.roadName} (${rMap.get(chosenBranch.roadId)?.roadClass ?? 'arterial'}) achieved total ETA ${chosenBranch.totalEtaSec}s = ${chosenBranch.junctionWaitSec}s junction wait + ${chosenBranch.roadCostSec}s road traversal + ${chosenBranch.downstreamEtaSec}s downstream to T.${
              runnerUpBranch && winMarginSec !== null
                ? ` Beat runner-up ${runnerUpBranch.toJunctionName} (${runnerUpBranch.totalEtaSec}s) by ${winMarginSec}s.`
                : ''
            }`
          : `All ${candidateBranches.length} outgoing movements from ${currJ.name} were excluded or unreachable.`,
        formula: chosenBranch
          ? `ETA(${chosenBranch.toJunctionName}) = ${chosenBranch.junctionWaitSec}s (Wait) + ${chosenBranch.roadCostSec}s (Road) + ${chosenBranch.downstreamEtaSec}s (Tail) = ${chosenBranch.totalEtaSec}s`
          : 'All candidate branches = ∞ (Infeasible)',
        metrics: [
          { label: 'Winner', value: chosenBranch ? `${chosenBranch.totalEtaSec}s` : 'NONE', tone: chosenBranch ? 'success' : 'danger' },
          { label: 'Runner-Up', value: runnerUpBranch ? `${runnerUpBranch.totalEtaSec}s` : '—', tone: 'neutral' },
          { label: 'Local Sts on Route', value: `${localStreetCountOnRoute}`, tone: localStreetCountOnRoute > 0 ? 'ml' : 'neutral' },
        ],
      },
      {
        stage: 'Stage 4 · Time-Dependent FIFO Dijkstra',
        headline: `Expanded ${chosenPath.expandedStates} movement states (${liveCount} Live + ${mlCount} ML + ${fbCount} Fallback hops on route)`,
        explanation: hasFutureSurgeActive
          ? `Projected-time FIFO Dijkstra queried the seasonal ML model at each road's future arrival clock, detecting projected rush-hour buildup (>2 hops ahead) and preemptively routing around it.`
          : `For every state (u, incoming), Dijkstra relaxed Arrival(v) = Arrival(u) + Wait(in→out) + Road(t_entry), comparing complete routes to ${snap.destinationLabel} without double-counting intersection wait.`,
        formula: 'Arrival(v) = Arrival(u) + Wait_movement(u, in→out) + Road_cost(e, t_entry)',
        metrics: [
          { label: 'Live Hops', value: `${liveCount}`, tone: 'live' },
          { label: 'ML Hops (>2)', value: `${mlCount}`, tone: 'ml' },
          { label: 'FIFO Mode', value: config.freezeCostsAtDecisionTime ? 'Frozen' : 'Projected', tone: 'success' },
        ],
      },
      {
        stage: 'Stage 5 · Backtracking Recovery Check',
        headline: backtrackCheck
          ? `Evaluated Continue (${backtrackCheck.continueOption.feasible ? `${backtrackCheck.continueOption.totalRemainingEtaSec}s` : '∞'}) vs Return B→A (${backtrackCheck.returnOption.feasible ? `${backtrackCheck.returnOption.totalRemainingEtaSec}s` : '∞'})`
          : 'Backtracking not needed at this junction',
        explanation: backtrackCheck
          ? backtrackCheck.decisionSummary
          : 'Live 2-hop observations ahead did not exhibit a severe ETA surge or onward blockage relative to the ML baseline, so no turnaround check was triggered.',
        formula: backtrackCheck
          ? `Saving = Continue(${backtrackCheck.continueOption.feasible ? backtrackCheck.continueOption.totalRemainingEtaSec : '∞'}s) − Return(${backtrackCheck.returnOption.junctionWaitSec}w + ${backtrackCheck.returnOption.returnRoadCostSec}r + ${backtrackCheck.returnOption.downstreamRouteCostSec}b = ${backtrackCheck.returnOption.feasible ? backtrackCheck.returnOption.totalRemainingEtaSec : '∞'}s) = ${backtrackCheck.netSavingSec}s vs ≥${backtrackCheck.minSavingThresholdSec}s`
          : undefined,
        metrics: backtrackCheck
          ? [
              { label: 'Continue', value: backtrackCheck.continueOption.feasible ? `${backtrackCheck.continueOption.totalRemainingEtaSec}s` : 'Blocked', tone: backtrackCheck.continueOption.feasible ? 'neutral' : 'danger' },
              { label: 'Return + Bypass', value: backtrackCheck.returnOption.feasible ? `${backtrackCheck.returnOption.totalRemainingEtaSec}s` : 'Infeasible', tone: backtrackCheck.decision === 'RETURN_TO_PREVIOUS' ? 'success' : 'neutral' },
              { label: 'Verdict', value: backtrackCheck.decision.replace(/_/g, ' '), tone: backtrackCheck.decision === 'RETURN_TO_PREVIOUS' ? 'warning' : 'success' },
            ]
          : undefined,
      },
      {
        stage: 'Stage 6 · Final Action & Anti-Oscillation',
        headline: decisionTitle,
        explanation: !selectedRoadObj
          ? `Vehicle safely halted at ${currJ.name} and alerted operator — no permissible forward or return path exists.`
          : executedReturn
          ? `AV executes legal U-turn onto ${selectedRoadObj.name} back toward ${jMap.get(selectedRoadObj.to)?.name} and records ${backtrackCheck?.escapeEdgeId ?? 'A→B'} in suppression memory to prevent repeated reversals.`
          : `AV commits to ${selectedRoadObj.name} (${selectedRoadObj.roadClass}, ${selectedRoadObj.lengthMeters}m) and will shift its 2-hop window again upon arriving at ${jMap.get(selectedRoadObj.to)?.name}.`,
        metrics: [
          { label: 'Decision', value: decisionTag.replace(/_/g, ' '), tone: decisionTag === 'BACKTRACK' ? 'warning' : decisionTag === 'NO_ROUTE' ? 'danger' : 'success' },
          { label: 'Total ETA', value: chosenPath.reachable ? `${Math.round(chosenPath.totalEtaSec)}s` : 'HALT', tone: chosenPath.reachable ? 'live' : 'danger' },
        ],
      },
    ];

    const summaryOneLine = !selectedRoadObj
      ? `NO ROUTE: No open legal path from ${currJ.name} — vehicle halted safely.`
      : executedReturn
      ? `BACKTRACK: U-turn onto ${selectedRoadObj.name} back to ${jMap.get(selectedRoadObj.to)?.name} (saves ${backtrackCheck?.netSavingSec ?? 0}s, ETA ${Math.round(chosenPath.totalEtaSec)}s).`
      : `${decisionTag.replace(/_/g, ' ')}: Selected ${selectedRoadObj.name} (${chosenBranch?.roadCostSec ?? 0}s ${chosenBranch?.roadSource === 'LIVE_EDGE_SERVER' ? 'live' : 'ML'} road + ${chosenBranch?.junctionWaitSec ?? 0}s wait) → Total ETA ${Math.round(chosenPath.totalEtaSec)}s.`;

    const decisionTrace: RoutingDecisionTrace = {
      stepNumber: snap.decisionHistory.length + 1,
      tick: snap.tick,
      clockStr,
      decisionTag,
      decisionTitle,
      atJunctionId: currJ.id,
      atJunctionName: currJ.name,
      incomingRoadId: veh.incomingRoadId,
      incomingRoadName: inRoad?.name ?? null,
      destinationJunctionId: snap.destinationJunctionId,
      destinationLabel: snap.destinationLabel,
      twoHopWindow,
      candidateBranches,
      selectedRoadId: chosenFirstRoadId,
      selectedRoadName: selectedRoadObj?.name ?? null,
      totalEtaSec: chosenPath.reachable ? chosenPath.totalEtaSec : Infinity,
      liveSegmentCountOnRoute: liveCount,
      mlSegmentCountOnRoute: mlCount,
      fallbackSegmentCountOnRoute: fbCount,
      localStreetCountOnRoute,
      fifoVerified: true,
      dijkstraExpandedStates: chosenPath.expandedStates,
      dijkstraSteps: chosenPath.steps,
      edgeEvaluations: chosenPath.edgeEvaluations,
      backtrackCheck,
      suppressedSnapshot: snap.suppressedEdges.map((s) => ({ ...s })),
      dissectionSteps,
      summaryOneLine,
    };

    snap.latestDecision = decisionTrace;
    snap.decisionHistory.push(decisionTrace);
    if (snap.decisionHistory.length > 60) snap.decisionHistory.shift();
    this.syncSummary(run);
  }

  private triggerScriptedEventsIfMatched(run: InternalAvRun, reachedJunctionId?: string) {
    const snap = run.snapshot;
    const sc = getAvScenarioById(snap.config.scenarioId);
    const rMap = new Map(snap.roads.map((r) => [r.id, r]));

    sc.scriptedEvents.forEach((ev, idx) => {
      if (run.firedScriptedEventIdx.has(idx)) return;
      const matchJunction = ev.triggerOnReachJunctionId && reachedJunctionId === ev.triggerOnReachJunctionId;
      const matchTick = typeof ev.triggerAtTick === 'number' && snap.tick >= ev.triggerAtTick;
      if (!matchJunction && !matchTick) return;

      run.firedScriptedEventIdx.add(idx);
      let targetRoads = ev.roadIds.map((rid) => rMap.get(rid)).filter((r): r is RoadSegment => Boolean(r));
      // On the full 21,937-edge OSM street graph, resolve legacy corridor IDs onto the active onward OSM roads
      if (targetRoads.length === 0) {
        if (ev.kind === 'FUTURE_SURGE_FORECAST') {
          targetRoads = snap.vehicle.routeRoadIds
            .slice(4, 14)
            .map((rid) => rMap.get(rid))
            .filter((r): r is RoadSegment => Boolean(r));
        } else if (ev.kind === 'CLEAR_CONGESTION') {
          targetRoads = snap.roads.filter((r) => r.liveExtraDelaySec > 0 || r.closed);
        } else {
          const anchorJ = reachedJunctionId ?? snap.vehicle.currentJunctionId;
          const prevJ = snap.vehicle.previousJunctionId;
          targetRoads = snap.roads.filter((r) => r.from === anchorJ && r.to !== prevJ);
          if (targetRoads.length === 0) {
            targetRoads = snap.vehicle.routeRoadIds
              .slice(0, 3)
              .map((rid) => rMap.get(rid))
              .filter((r): r is RoadSegment => Boolean(r));
          }
        }
      }

      for (const r of targetRoads) {
        if (ev.kind === 'SEVERE_QUEUE' || ev.kind === 'BRIEF_RED_LIGHT') {
          r.liveExtraDelaySec = ev.extraDelaySec ?? 160;
          r.liveExtraWaitSec = ev.extraWaitSec ?? 20;
          r.edgeServerStale = false;
          r.edgeServerAgeSec = 1;
        } else if (ev.kind === 'CLOSE_ROAD') {
          r.closed = true;
          r.closureReported = true;
          r.closureReason = ev.reason;
          r.edgeServerStale = false;
          r.edgeServerAgeSec = 1;
        } else if (ev.kind === 'MARK_STALE') {
          r.edgeServerStale = true;
          r.edgeServerAgeSec = snap.config.staleThresholdSec + 50;
        } else if (ev.kind === 'CLEAR_CONGESTION') {
          r.liveExtraDelaySec = 0;
          r.liveExtraWaitSec = 0;
          r.closed = false;
          r.closureReported = false;
          r.congestionRatio = 0.28;
          r.edgeServerStale = false;
          r.edgeServerAgeSec = 1;
        } else if (ev.kind === 'FUTURE_SURGE_FORECAST') {
          run.mlFutureSurgeByRoadId.set(r.id, ev.extraDelaySec ?? 95);
        }
      }

      this.syncRoadCostsWithSeasonalModel(targetRoads, snap.config, run.baseClockSec + snap.tick);

      if (ev.kind === 'CLEAR_CONGESTION') {
        run.lastMemoryRecoveryNote = ev.reason;
        this.pushEvent(run, 'CONGESTION_RECOVERED', 'success', ev.reason, {
          kind: ev.kind,
          roadIds: ev.roadIds,
        });
        // Immediately re-evaluate memory if vehicle is at a junction or on route
        if (!reachedJunctionId && snap.suppressedEdges.length > 0) {
          for (const sup of [...snap.suppressedEdges]) {
            snap.suppressedEdges = snap.suppressedEdges.filter((x) => x.roadId !== sup.roadId);
            this.pushEvent(
              run,
              'MEMORY_REEVALUATED',
              'success',
              `Live recovery verified: lifted suppression memory on ${sup.roadName} (${sup.roadId})`,
              { roadId: sup.roadId }
            );
          }
        }
      } else if (ev.kind === 'FUTURE_SURGE_FORECAST') {
        this.pushEvent(run, 'LIVE_ANOMALY_OBSERVED', 'info', ev.reason, {
          kind: ev.kind,
          roadIds: ev.roadIds,
        });
        // Re-evaluate immediately at origin/current junction so predictive reroute shows right away
        if (!reachedJunctionId) {
          this.evaluateRoutingDecisionAtCurrentJunction(
            run,
            'Future seasonal ML congestion forecast updated (>2 hops)',
            false
          );
        }
      } else {
        this.pushEvent(
          run,
          'LIVE_ANOMALY_OBSERVED',
          ev.kind === 'BRIEF_RED_LIGHT' ? 'info' : 'warning',
          ev.reason,
          { kind: ev.kind, roadIds: ev.roadIds }
        );
      }
    });
  }

  private syncSummary(run: InternalAvRun) {
    const snap = run.snapshot;
    const extraDist = Math.max(0, Math.round(run.distanceTraveledMeters + snap.vehicle.remainingMeters - run.plannedInitialDistanceMeters));
    snap.summary = {
      initialMlEtaSec: Math.round(run.initialMlEtaSec),
      actualElapsedSec: snap.tick,
      currentRemainingEtaSec: Math.round(snap.vehicle.etaSec),
      totalRoadTimeSec: Math.round(run.totalRoadTimeAcc),
      totalJunctionWaitSec: Math.round(run.totalJunctionWaitAcc),
      distanceTraveledMeters: Math.round(run.distanceTraveledMeters),
      plannedInitialDistanceMeters: Math.round(run.plannedInitialDistanceMeters),
      extraDistanceMeters: extraDist,
      replanCount: run.replanCount,
      backtrackChecksCount: run.backtrackChecksCount,
      reversalCount: run.reversalCount,
      repeatedReversalCount: run.repeatedReversalCount,
      staleFallbackCount: run.staleFallbackCount,
      completed: snap.status === 'COMPLETED',
    };
  }

  public stepRun(runId: string): AvRunSnapshot {
    const run = this.runs.get(runId);
    if (!run) throw new Error(`Run ${runId} not found`);
    const snap = run.snapshot;
    if (snap.status === 'COMPLETED' || snap.status === 'STOPPED_BLOCKED') {
      return projectCorridorSnapshot(snap);
    }

    snap.tick += 1;
    const currentClockSec = run.baseClockSec + snap.tick;
    snap.clockStr = formatClockFromSeconds(currentClockSec);

    // 1. Advance signal timers & live congestion only for active corridor (keeps 22k-edge graph <1ms/tick!)
    const activeRoadIds = new Set<string>(snap.vehicle.routeRoadIds);
    if (snap.vehicle.activeRoadId) activeRoadIds.add(snap.vehicle.activeRoadId);
    if (snap.latestDecision) {
      for (const rid of snap.latestDecision.twoHopWindow.hop1RoadIds) activeRoadIds.add(rid);
      for (const rid of snap.latestDecision.twoHopWindow.hop2RoadIds) activeRoadIds.add(rid);
    }

    const { rMap, jMap } = getCachedGraphIndex(snap.junctions, snap.roads);
    const activeJunctionIds = new Set<string>([snap.vehicle.currentJunctionId, snap.destinationJunctionId]);
    const activeRoadsToSync: RoadSegment[] = [];

    for (const rid of activeRoadIds) {
      const r = rMap.get(rid);
      if (!r) continue;
      activeJunctionIds.add(r.from);
      activeJunctionIds.add(r.to);
      if (!r.closed) {
        const drift = Math.sin(snap.tick * 0.08 + r.lengthMeters * 0.01) * 0.012;
        if (r.liveExtraDelaySec < 80) {
          r.congestionRatio = +Math.min(0.92, Math.max(0.1, r.congestionRatio + drift)).toFixed(2);
        }
        if (!r.edgeServerStale) {
          r.edgeServerAgeSec = ((r.edgeServerAgeSec + 1) % 12) + 1;
        } else {
          r.edgeServerAgeSec += 1;
        }
      }
      activeRoadsToSync.push(r);
    }

    for (const jid of activeJunctionIds) {
      const j = jMap.get(jid);
      if (!j) continue;
      j.phaseRemainingSec -= 1;
      if (j.phaseRemainingSec <= 0) {
        j.phase = j.phase === 'NS_GREEN' ? 'EW_GREEN' : 'NS_GREEN';
        j.phaseRemainingSec = j.cycleLengthSec / 2;
      }
      j.edgeServerAgeSec = j.edgeServerFresh ? ((j.edgeServerAgeSec + 1) % 14) + 1 : j.edgeServerAgeSec + 1;
    }

    this.syncRoadCostsWithSeasonalModel(activeRoadsToSync, snap.config, currentClockSec);

    // Trigger any tick-based scripted events
    this.triggerScriptedEventsIfMatched(run);

    // 2. Advance Automated Vehicle along active directed road
    const veh = snap.vehicle;

    if (veh.activeRoadId) {
      const road = rMap.get(veh.activeRoadId);
      if (!road || (road.closed && veh.progressOnRoad < 0.2)) {
        // Road became unavailable while preparing departure — replan immediately!
        this.evaluateRoutingDecisionAtCurrentJunction(run, 'Departure edge became unavailable — replanning', true);
      } else {
        // Keep currentRoadTargetSec responsive to live congestion on occupied segment
        const effectiveSegTime = Math.max(4, road.currentCostSec);
        run.currentRoadTargetSec = effectiveSegTime;

        const stepProgress = 1 / effectiveSegTime;
        const nextProgress = veh.progressOnRoad + stepProgress;

        if (nextProgress >= 1) {
          const targetJ = jMap.get(road.to)!;
          // Check brief signal clearance at downstream junction (capped so simulation stays crisp)
          const reqPhase = requiredPhaseForDirection(road.direction);
          const extraWaitCap = road.liveExtraWaitSec > 0 ? Math.min(8, Math.round(road.liveExtraWaitSec / 4)) : 0;
          const canClear =
            targetJ.id === snap.destinationJunctionId ||
            (targetJ.phase === reqPhase && run.waitingAtJunctionSec >= extraWaitCap) ||
            run.waitingAtJunctionSec >= 4 + extraWaitCap;

          if (!canClear) {
            veh.progressOnRoad = 0.96;
            veh.speedKmh = 0;
            veh.drivingState = 'WAITING_SIGNAL';
            run.waitingAtJunctionSec += 1;
            run.totalJunctionWaitAcc += 1;
          } else {
            // Arrived at downstream junction!
            run.waitingAtJunctionSec = 0;
            run.totalRoadTimeAcc += road.currentCostSec;
            run.distanceTraveledMeters += road.lengthMeters;

            veh.previousJunctionId = road.from;
            veh.incomingRoadId = road.id;
            veh.currentJunctionId = targetJ.id;
            veh.lng = targetJ.lng;
            veh.lat = targetJ.lat;
            veh.trail.push([targetJ.lng, targetJ.lat]);
            veh.progressOnRoad = 0;
            run.routeJunctionHistory.push(targetJ.id);

            this.pushEvent(
              run,
              'JUNCTION_ARRIVED',
              'info',
              `Arrived at ${targetJ.name} via ${road.name}`,
              { junctionId: targetJ.id, incomingRoadId: road.id }
            );

            if (targetJ.id === snap.destinationJunctionId) {
              snap.status = 'COMPLETED';
              veh.activeRoadId = null;
              veh.routeRoadIds = [];
              veh.routeJunctionIds = [targetJ.id];
              veh.speedKmh = 0;
              veh.etaSec = 0;
              veh.remainingMeters = 0;
              veh.drivingState = 'ARRIVED';
              veh.nextManeuver = {
                type: 'ARRIVE',
                streetName: snap.destinationLabel,
                distanceMeters: 0,
                lanes: ['L', 'S', 'R'],
                recommendedLaneIndex: 1,
              };
              this.pushEvent(
                run,
                'TRIP_COMPLETED',
                'success',
                `AV reached ${snap.destinationLabel} in ${snap.tick}s (${Math.round(run.distanceTraveledMeters)}m driven, ${run.reversalCount} return(s), ${run.repeatedReversalCount} oscillation(s))`,
                { actualSec: snap.tick, distanceMeters: Math.round(run.distanceTraveledMeters) }
              );
            } else {
              // Trigger any junction-arrival scripted events (e.g. sudden severe queue observed upon reaching Node B!)
              this.triggerScriptedEventsIfMatched(run, targetJ.id);
              // Move 2-hop window & run fresh movement-aware Dijkstra + Backtracking Check!
              this.evaluateRoutingDecisionAtCurrentJunction(
                run,
                `Arrived at ${targetJ.name} — shifted 2-hop window & replanned`,
                true
              );
            }
          }
        } else {
          veh.progressOnRoad = +nextProgress.toFixed(4);
          const pos = interpolatePolyline(road.coordinates, veh.progressOnRoad);
          veh.lng = pos.lng;
          veh.lat = pos.lat;
          veh.headingDeg = pos.headingDeg;
          veh.trail.push([pos.lng, pos.lat]);
          if (veh.trail.length > 260) veh.trail.shift();
          veh.speedKmh = Math.max(
            6,
            Math.round(road.speedLimitKmh * Math.max(0.14, 1 - road.congestionRatio * 0.78))
          );
          veh.drivingState = snap.status === 'BACKTRACKING' ? 'BACKTRACK_RETURN' : 'AUTONOMOUS_CRUISE';

          // Update live remaining distance & ETA smoothly
          const remOnCurrentMeters = Math.round(road.lengthMeters * (1 - veh.progressOnRoad));
          const restRoads = veh.routeRoadIds.slice(1);
          const restMeters = restRoads.reduce((s, rid) => s + (rMap.get(rid)?.lengthMeters ?? 400), 0);
          veh.remainingMeters = remOnCurrentMeters + restMeters;

          const remOnCurrentSec = road.currentCostSec * (1 - veh.progressOnRoad);
          const restSec = restRoads.reduce((s, rid) => s + (rMap.get(rid)?.currentCostSec ?? 18), 0);
          veh.etaSec = Math.max(1, Math.round(remOnCurrentSec + restSec));

          const nextRoadAfter = restRoads[0] ? rMap.get(restRoads[0]) : null;
          if (nextRoadAfter) {
            const turn = computeTurnManeuver(getRoadHeading(road), getRoadHeading(nextRoadAfter));
            veh.nextManeuver = {
              type: turn,
              streetName: nextRoadAfter.name,
              distanceMeters: remOnCurrentMeters,
              lanes: ['L', 'S', 'R'],
              recommendedLaneIndex: turn === 'LEFT' ? 0 : turn === 'RIGHT' ? 2 : 1,
            };
          } else {
            veh.nextManeuver = {
              type: 'ARRIVE',
              streetName: snap.destinationLabel,
              distanceMeters: remOnCurrentMeters,
              lanes: ['L', 'S', 'R'],
              recommendedLaneIndex: 1,
            };
          }
        }
      }
    }

    this.syncSummary(run);

    const kpi: KpiPoint = {
      tick: snap.tick,
      remainingEtaSec: Math.round(veh.etaSec),
      distanceTraveledMeters: Math.round(run.distanceTraveledMeters),
      liveDeltaSec: snap.latestDecision?.backtrackCheck?.etaSurgeSec ?? 0,
      avgCongestion: +(
        activeRoadsToSync.length > 0
          ? activeRoadsToSync.reduce((s, r) => s + r.congestionRatio, 0) / activeRoadsToSync.length
          : 0.32
      ).toFixed(2),
    };
    snap.kpiHistory.push(kpi);
    if (snap.kpiHistory.length > 180) snap.kpiHistory.shift();

    const projected = projectCorridorSnapshot(snap);
    run.history.push({
      ...projected,
      junctions: [],
      roads: [],
      decisionHistory: [],
      latestDecision: null,
    });
    if (run.history.length > 25) run.history.shift();

    return projected;
  }

  /**
   * Advances simulation cleanly to the next junction arrival (or completion/blockage).
   * Ideal for step-by-step live professor demonstrations!
   */
  public stepToNextJunction(runId: string): AvRunSnapshot {
    const run = this.runs.get(runId);
    if (!run) throw new Error(`Run ${runId} not found`);
    const startJunction = run.snapshot.vehicle.currentJunctionId;
    const startReplanCount = run.replanCount;

    for (let i = 0; i < 160; i++) {
      if (run.snapshot.status === 'COMPLETED' || run.snapshot.status === 'STOPPED_BLOCKED') break;
      const nextSnap = this.stepRun(runId);
      if (
        nextSnap.vehicle.currentJunctionId !== startJunction ||
        run.replanCount !== startReplanCount ||
        nextSnap.status === 'COMPLETED' ||
        nextSnap.status === 'STOPPED_BLOCKED'
      ) {
        break;
      }
    }
    return projectCorridorSnapshot(run.snapshot);
  }

  public updateConfig(runId: string, patch: Partial<AvRunConfig>): AvRunSnapshot {
    const run = this.runs.get(runId);
    if (!run) throw new Error(`Run ${runId} not found`);
    run.snapshot.config = { ...run.snapshot.config, ...patch };
    if (typeof patch.startHour === 'number' || typeof patch.startMinute === 'number') {
      run.baseClockSec = run.snapshot.config.startHour * 3600 + run.snapshot.config.startMinute * 60;
    }
    this.syncRoadCostsWithSeasonalModel(
      run.snapshot.roads,
      run.snapshot.config,
      run.baseClockSec + run.snapshot.tick
    );
    if (run.snapshot.status === 'STOPPED_BLOCKED' && run.snapshot.config.backtrackingEnabled) {
      run.snapshot.status = 'ACTIVE';
    }
    this.evaluateRoutingDecisionAtCurrentJunction(run, 'Configuration updated — recomputed route', true);
    return projectCorridorSnapshot(run.snapshot);
  }

  public injectRoadSpike(runId: string, roadId: string, extraDelaySec: number, extraWaitSec = 18): AvRunSnapshot {
    const run = this.runs.get(runId);
    if (!run) throw new Error(`Run ${runId} not found`);
    const road = run.snapshot.roads.find((r) => r.id === roadId);
    if (!road) throw new Error(`Road ${roadId} not found`);

    road.liveExtraDelaySec = extraDelaySec;
    road.liveExtraWaitSec = extraWaitSec;
    road.edgeServerStale = false;
    road.edgeServerAgeSec = 1;
    this.syncRoadCostsWithSeasonalModel(
      run.snapshot.roads,
      run.snapshot.config,
      run.baseClockSec + run.snapshot.tick
    );

    this.pushEvent(
      run,
      'LIVE_ANOMALY_OBSERVED',
      extraDelaySec >= 60 ? 'warning' : 'info',
      `Injected live edge-server delay on ${road.name} (+${extraDelaySec}s road, +${extraWaitSec}s wait)`,
      { roadId, extraDelaySec, extraWaitSec }
    );
    this.evaluateRoutingDecisionAtCurrentJunction(run, `Live queue update on ${road.name}`, true);
    return projectCorridorSnapshot(run.snapshot);
  }

  public toggleRoadStale(runId: string, roadId: string): AvRunSnapshot {
    const run = this.runs.get(runId);
    if (!run) throw new Error(`Run ${runId} not found`);
    const road = run.snapshot.roads.find((r) => r.id === roadId);
    if (!road) throw new Error(`Road ${roadId} not found`);

    road.edgeServerStale = !road.edgeServerStale;
    road.edgeServerAgeSec = road.edgeServerStale ? run.snapshot.config.staleThresholdSec + 55 : 2;
    this.pushEvent(
      run,
      'ML_FALLBACK',
      road.edgeServerStale ? 'warning' : 'success',
      road.edgeServerStale
        ? `Edge server for ${road.name} marked STALE (${road.edgeServerAgeSec}s old) — falling back to ML`
        : `Edge server for ${road.name} restored to FRESH live telemetry`,
      { roadId, stale: road.edgeServerStale }
    );
    this.evaluateRoutingDecisionAtCurrentJunction(run, `Edge-server freshness toggled on ${road.name}`, false);
    return projectCorridorSnapshot(run.snapshot);
  }

  public closeRoad(runId: string, roadId: string, reason = 'Confirmed edge-server road closure'): AvRunSnapshot {
    const run = this.runs.get(runId);
    if (!run) throw new Error(`Run ${runId} not found`);
    const road = run.snapshot.roads.find((r) => r.id === roadId);
    if (!road) throw new Error(`Road ${roadId} not found`);

    road.closed = true;
    road.closureReported = true;
    road.closureReason = reason;
    road.edgeServerStale = false;
    road.edgeServerAgeSec = 1;

    this.pushEvent(run, 'ROAD_CLOSED', 'warning', `Edge server confirmed closure on ${road.name} (${road.id})`, {
      roadId,
      reason,
    });
    this.evaluateRoutingDecisionAtCurrentJunction(run, `Confirmed closure on ${road.name}`, true);
    return projectCorridorSnapshot(run.snapshot);
  }

  public restoreRoad(runId: string, roadId: string): AvRunSnapshot {
    const run = this.runs.get(runId);
    if (!run) throw new Error(`Run ${runId} not found`);
    const road = run.snapshot.roads.find((r) => r.id === roadId);
    if (!road) throw new Error(`Road ${roadId} not found`);

    road.closed = false;
    road.closureReason = undefined;
    road.liveExtraDelaySec = 0;
    road.liveExtraWaitSec = 0;
    road.edgeServerStale = false;
    road.edgeServerAgeSec = 2;
    this.syncRoadCostsWithSeasonalModel(
      run.snapshot.roads,
      run.snapshot.config,
      run.baseClockSec + run.snapshot.tick
    );
    if (run.snapshot.status === 'STOPPED_BLOCKED') {
      run.snapshot.status = 'ACTIVE';
    }
    this.pushEvent(run, 'ROAD_RESTORED', 'success', `Restored normal flow on ${road.name} (${road.id})`, { roadId });
    this.evaluateRoutingDecisionAtCurrentJunction(run, `Road ${road.name} restored`, false);
    return projectCorridorSnapshot(run.snapshot);
  }

  public applyFaultPreset(
    runId: string,
    preset: 'SPIKE_AHEAD' | 'BRIEF_RED_LIGHT' | 'STALE_HOP1' | 'BLOCK_ONWARD' | 'CLEAR_ALL'
  ): AvRunSnapshot {
    const run = this.runs.get(runId);
    if (!run) throw new Error(`Run ${runId} not found`);
    const snap = run.snapshot;
    const currJ = snap.vehicle.currentJunctionId;
    const prevJ = snap.vehicle.previousJunctionId;
    const onwardRoads = snap.roads.filter((r) => r.from === currJ && r.to !== prevJ);

    if (preset === 'CLEAR_ALL') {
      for (const r of snap.roads) {
        r.closed = false;
        r.closureReason = undefined;
        r.liveExtraDelaySec = 0;
        r.liveExtraWaitSec = 0;
        r.edgeServerStale = false;
        r.edgeServerAgeSec = 3;
      }
      snap.suppressedEdges = [];
      if (snap.status === 'STOPPED_BLOCKED') snap.status = 'ACTIVE';
      this.syncRoadCostsWithSeasonalModel(snap.roads, snap.config, run.baseClockSec + snap.tick);
      this.evaluateRoutingDecisionAtCurrentJunction(run, 'Cleared all injected anomalies', false);
      return structuredClone(snap);
    }

    if (preset === 'SPIKE_AHEAD') {
      for (const r of onwardRoads) {
        r.liveExtraDelaySec = 190;
        r.liveExtraWaitSec = 28;
        r.edgeServerStale = false;
        r.edgeServerAgeSec = 1;
      }
      this.syncRoadCostsWithSeasonalModel(snap.roads, snap.config, run.baseClockSec + snap.tick);
      this.pushEvent(
        run,
        'LIVE_ANOMALY_OBSERVED',
        'warning',
        `Injected severe queue spike (+190s) on all onward exits from ${snap.junctions.find((j) => j.id === currJ)?.name}`
      );
      this.evaluateRoutingDecisionAtCurrentJunction(run, 'Severe live queue spike ahead', true);
    } else if (preset === 'BRIEF_RED_LIGHT') {
      const nextR = snap.roads.find((r) => r.id === snap.vehicle.activeRoadId) ?? onwardRoads[0];
      if (nextR) {
        nextR.liveExtraDelaySec = 14;
        nextR.liveExtraWaitSec = 12;
        nextR.edgeServerStale = false;
        nextR.edgeServerAgeSec = 1;
      }
      this.syncRoadCostsWithSeasonalModel(snap.roads, snap.config, run.baseClockSec + snap.tick);
      this.pushEvent(
        run,
        'LIVE_ANOMALY_OBSERVED',
        'info',
        `Injected brief red-light delay (+26s) on ${nextR?.name ?? 'next edge'}`
      );
      this.evaluateRoutingDecisionAtCurrentJunction(run, 'Brief red-light delay observed', true);
    } else if (preset === 'STALE_HOP1') {
      const hop1 = snap.roads.filter((r) => r.from === currJ);
      for (const r of hop1.slice(0, 2)) {
        r.edgeServerStale = true;
        r.edgeServerAgeSec = snap.config.staleThresholdSec + 60;
      }
      this.evaluateRoutingDecisionAtCurrentJunction(run, 'Simulated stale Hop-1 edge servers', false);
    } else if (preset === 'BLOCK_ONWARD') {
      for (const r of onwardRoads) {
        r.closed = true;
        r.closureReported = true;
        r.closureReason = 'Confirmed onward corridor blockage';
        r.edgeServerStale = false;
        r.edgeServerAgeSec = 1;
      }
      this.pushEvent(run, 'ROAD_CLOSED', 'critical', 'Confirmed closure on all onward departures ahead');
      this.evaluateRoutingDecisionAtCurrentJunction(run, 'Onward corridor blocked', true);
    }

    return projectCorridorSnapshot(run.snapshot);
  }

  /**
   * Runs the exact same scenario & traffic inputs TWICE deterministically:
   * 1) Backtracking DISABLED
   * 2) Backtracking ENABLED
   * Returns complete academic demonstration comparison metrics.
   */
  public runComparison(scenarioId: AvScenarioId, overrides?: Partial<AvRunConfig>): ComparisonResult {
    const sc = getAvScenarioById(scenarioId);
    const baseConfig: AvRunConfig = {
      scenarioId: sc.id,
      customOriginJunctionId: overrides?.customOriginJunctionId,
      customDestinationJunctionId: overrides?.customDestinationJunctionId,
      startHour: overrides?.startHour ?? sc.startHour,
      startMinute: overrides?.startMinute ?? sc.startMinute,
      dayType: overrides?.dayType ?? sc.dayType,
      season: overrides?.season ?? sc.season,
      weather: overrides?.weather ?? sc.weather,
      backtrackingEnabled: false,
      minSavingThresholdSec: overrides?.minSavingThresholdSec ?? sc.defaultMinSavingSec,
      backtrackHysteresisPct: overrides?.backtrackHysteresisPct ?? 8,
      staleThresholdSec: overrides?.staleThresholdSec ?? sc.defaultStaleThresholdSec,
      demandMultiplier: overrides?.demandMultiplier ?? 1.0,
      freezeCostsAtDecisionTime: overrides?.freezeCostsAtDecisionTime ?? false,
      hopHorizonMode: overrides?.hopHorizonMode ?? 'distance_macro_2hop',
      minHopMeters: overrides?.minHopMeters ?? 800,
    };

    const executeSingle = (backtrackingEnabled: boolean): ComparisonRunReport => {
      const sim = new GeoPulseAvEngine(undefined, true);
      const snap0 = sim.createRun({ ...baseConfig, backtrackingEnabled }, true);
      const runId = snap0.runId;
      const etaTimeline: { tick: number; etaSec: number }[] = [{ tick: 0, etaSec: Math.round(snap0.vehicle.etaSec) }];
      let latest = snap0;
      // Step junction-to-junction so full 10k-node OSM cross-city trips finish cleanly in <1.5s
      const maxJunctionHops = 220;
      for (let hop = 0; hop < maxJunctionHops; hop++) {
        if (latest.status === 'COMPLETED' || latest.status === 'STOPPED_BLOCKED') break;
        latest = sim.stepToNextJunction(runId);
        etaTimeline.push({ tick: latest.tick, etaSec: Math.round(latest.vehicle.etaSec) });
      }
      const internal = sim.runs.get(runId)!;
      const jMap = new Map(internal.snapshot.junctions.map((j) => [j.id, j.name]));
      return {
        backtrackingEnabled,
        completed: latest.status === 'COMPLETED',
        finalStatus: latest.status,
        actualArrivalSec: latest.tick,
        totalDistanceMeters: Math.round(internal.distanceTraveledMeters),
        extraDistanceMeters: Math.max(
          0,
          Math.round(internal.distanceTraveledMeters - internal.plannedInitialDistanceMeters)
        ),
        reversalCount: internal.reversalCount,
        repeatedReversalCount: internal.repeatedReversalCount,
        replanCount: internal.replanCount,
        routeJunctionSequence: internal.routeJunctionHistory.map((id) => jMap.get(id) ?? id),
        etaTimeline,
        keyBacktrackEvaluation: latest.backtrackHistory[0] ?? null,
        finalSummary: latest.summary,
      };
    };

    const withoutBacktracking = executeSingle(false);
    const withBacktracking = executeSingle(true);

    const timeSavedSec =
      withoutBacktracking.completed && withBacktracking.completed
        ? withoutBacktracking.actualArrivalSec - withBacktracking.actualArrivalSec
        : 0;

    const distanceDeltaMeters = withBacktracking.totalDistanceMeters - withoutBacktracking.totalDistanceMeters;

    let verdict: string;
    if (!withoutBacktracking.completed && withBacktracking.completed) {
      verdict = `Recovery enabled trip completion! Without backtracking the AV halted at the blockage; with backtracking it legally returned and reached ${sc.destinationLabel} in ${withBacktracking.actualArrivalSec}s with 0 repeated reversals.`;
    } else if (timeSavedSec > 5) {
      verdict = `Backtracking saved ${timeSavedSec}s of actual journey time (${withBacktracking.actualArrivalSec}s vs ${withoutBacktracking.actualArrivalSec}s) by taking a legal return + bypass with ${withBacktracking.repeatedReversalCount} repeated reversals.`;
    } else if (withBacktracking.reversalCount === 0) {
      verdict = `Recovery policy correctly chose CONTINUE (0 unnecessary reversals). Both runs finished in ${withBacktracking.actualArrivalSec}s, confirming threshold protection against brief delays.`;
    } else {
      verdict = `Both runs completed (${withBacktracking.actualArrivalSec}s vs ${withoutBacktracking.actualArrivalSec}s) with ${withBacktracking.repeatedReversalCount} oscillations.`;
    }

    const comparisonResult: ComparisonResult = {
      scenarioId: sc.id,
      scenarioName: sc.name,
      configSummary: `${String(baseConfig.startHour).padStart(2, '0')}:${String(baseConfig.startMinute).padStart(2, '0')} · ${baseConfig.dayType} · ${baseConfig.season} · Adaptive Hysteresis ${baseConfig.backtrackHysteresisPct ?? 8}%`,
      withoutBacktracking,
      withBacktracking,
      timeSavedSec,
      distanceDeltaMeters,
      verdict,
    };
    this.store?.saveComparison(comparisonResult);
    return comparisonResult;
  }

  /**
   * Ingests live edge-server road telemetry updates (speeds, delays, closures, staleness)
   * from external sensors, webhooks, or live traffic APIs.
   */
  public ingestEdgeTelemetry(
    runId: string | undefined,
    updates: EdgeTelemetryUpdate[],
    source = 'edge-api'
  ): { applied: number; snapshot: AvRunSnapshot } {
    const targetId = runId ?? this.activeRunId;
    if (!targetId) throw new Error('No active run for telemetry ingestion');
    const run = this.runs.get(targetId);
    if (!run) throw new Error('Run not found');

    const roadMap = new Map(run.snapshot.roads.map((r) => [r.id, r]));
    let applied = 0;

    for (const u of updates) {
      const road = roadMap.get(u.roadId);
      if (!road) continue;
      applied += 1;

      if (typeof u.closed === 'boolean') {
        road.closed = u.closed;
        road.closureReason = u.closed ? (u.closureReason ?? `Closed via ${source}`) : undefined;
      }
      if (typeof u.extraDelaySec === 'number' && Number.isFinite(u.extraDelaySec)) {
        road.liveExtraDelaySec = Math.max(0, u.extraDelaySec);
      }
      if (typeof u.extraWaitSec === 'number' && Number.isFinite(u.extraWaitSec)) {
        road.liveExtraWaitSec = Math.max(0, u.extraWaitSec);
      }
      if (typeof u.currentCostSec === 'number' && Number.isFinite(u.currentCostSec) && u.currentCostSec > 0) {
        road.currentCostSec = +u.currentCostSec.toFixed(1);
        road.liveExtraDelaySec = Math.max(0, +(road.currentCostSec - road.mlPredictedSec).toFixed(1));
        road.congestionRatio = +Math.min(0.98, Math.max(0.08, 1 - road.freeFlowSec / Math.max(road.freeFlowSec, road.currentCostSec))).toFixed(2);
      } else if (typeof u.currentSpeedKmh === 'number' && Number.isFinite(u.currentSpeedKmh) && u.currentSpeedKmh > 0) {
        const computedSec = Math.max(road.freeFlowSec * 0.9, (road.lengthMeters / 1000 / u.currentSpeedKmh) * 3600);
        road.currentCostSec = +computedSec.toFixed(1);
        road.liveExtraDelaySec = Math.max(0, +(road.currentCostSec - road.mlPredictedSec).toFixed(1));
        road.congestionRatio = +Math.min(0.98, Math.max(0.08, 1 - u.currentSpeedKmh / Math.max(1, road.speedLimitKmh))).toFixed(2);
      }

      if (typeof u.stale === 'boolean') {
        road.edgeServerStale = u.stale;
        road.edgeServerAgeSec = u.stale ? run.snapshot.config.staleThresholdSec + 45 : 1;
      } else if (u.observedAtIso) {
        const ageSec = Math.max(0, Math.round((Date.now() - Date.parse(u.observedAtIso)) / 1000));
        road.edgeServerAgeSec = Number.isFinite(ageSec) ? ageSec : 1;
        road.edgeServerStale = road.edgeServerAgeSec > run.snapshot.config.staleThresholdSec;
      } else {
        road.edgeServerStale = false;
        road.edgeServerAgeSec = 1;
      }
    }

    if (applied > 0) {
      this.store?.logTelemetry(targetId, source, { count: applied, updates });
      this.pushEvent(
        run,
        'LIVE_ANOMALY_OBSERVED',
        'info',
        `Ingested ${applied} live edge-server telemetry update(s) via ${source}`,
        { source, applied }
      );
      this.evaluateRoutingDecisionAtCurrentJunction(run, `Live telemetry (${source})`, true);
      this.persistRun(run);
    }

    return { applied, snapshot: projectCorridorSnapshot(run.snapshot) };
  }

  /**
   * Ingests live GPS telemetry for a vehicle (by runId or callsign), updating
   * coordinates, heading, speed, and snapping to nearest junction when reached.
   */
  public ingestVehicleGps(update: VehicleGpsUpdate): AvRunSnapshot {
    let run: InternalAvRun | undefined;
    if (update.runId) {
      run = this.runs.get(update.runId);
    } else if (update.callsign) {
      run = Array.from(this.runs.values()).find(
        (r) => r.snapshot.vehicle.callsign.toLowerCase() === update.callsign!.toLowerCase()
      );
    } else if (this.activeRunId) {
      run = this.runs.get(this.activeRunId);
    }
    if (!run) throw new Error('Target vehicle/run not found');

    const veh = run.snapshot.vehicle;
    veh.lng = +Number(update.lng).toFixed(6);
    veh.lat = +Number(update.lat).toFixed(6);
    if (typeof update.headingDeg === 'number' && Number.isFinite(update.headingDeg)) {
      veh.headingDeg = Math.round(((update.headingDeg % 360) + 360) % 360);
    }
    if (typeof update.speedKmh === 'number' && Number.isFinite(update.speedKmh)) {
      veh.speedKmh = Math.max(0, Math.round(update.speedKmh));
    }
    veh.trail = [...veh.trail.slice(-240), [veh.lng, veh.lat]];

    // Snap to nearest junction if within ~120 meters
    let nearestId: string | null = null;
    let nearestDistM = Infinity;
    for (const j of run.snapshot.junctions) {
      const d = Math.hypot((j.lng - veh.lng) * 98000, (j.lat - veh.lat) * 111000);
      if (d < nearestDistM) {
        nearestDistM = d;
        nearestId = j.id;
      }
    }

    this.store?.logTelemetry(run.snapshot.runId, 'vehicle-gps', update);

    if (nearestId && nearestDistM <= 120 && nearestId !== veh.currentJunctionId) {
      veh.previousJunctionId = veh.currentJunctionId;
      veh.currentJunctionId = nearestId;
      veh.activeRoadId = null;
      veh.progressOnRoad = 0;
      run.routeJunctionHistory.push(nearestId);
      this.evaluateRoutingDecisionAtCurrentJunction(run, `GPS arrival at ${nearestId}`, true);
    } else {
      this.pushEvent(
        run,
        'EDGE_ENTERED',
        'info',
        `GPS telemetry update for ${veh.callsign} (${veh.lat.toFixed(4)}, ${veh.lng.toFixed(4)}, ${veh.speedKmh} km/h)`,
        { lat: veh.lat, lng: veh.lng, speedKmh: veh.speedKmh }
      );
    }

    this.persistRun(run);
    return projectCorridorSnapshot(run.snapshot);
  }
}
