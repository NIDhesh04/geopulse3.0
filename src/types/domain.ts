/* ==========================================================================
   GeoPulse Automated Vehicle Routing & Backtracking Domain Types
   Backend-authoritative simulation contracts for:
   1. Directed road graph + movement-aware routing state (node, incomingRoad)
   2. Pretrained seasonal ML travel-time model + separate junction wait model
   3. Live two-hop edge-server observation window with staleness fallback
   4. Time-dependent Dijkstra with full step-by-step trace
   5. Backtracking recovery check (Continue from B vs Return B->A) & anti-oscillation
   6. Deterministic A/B comparison (Recovery OFF vs ON)
   ========================================================================== */

export type ThemeMode = 'dark' | 'light' | 'cab-night';

export type ConnectionHealth = 'LIVE' | 'RECONNECTING' | 'CATCHING_UP' | 'OFFLINE';

export type Season = 'winter' | 'summer' | 'monsoon';

export type DayType =
  | 'monday'
  | 'tuesday'
  | 'wednesday'
  | 'thursday'
  | 'friday'
  | 'saturday'
  | 'sunday';

export const ALL_DAYS_OF_WEEK: DayType[] = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
];

export function normalizeDayType(raw: unknown): DayType {
  const s = String(raw ?? '').toLowerCase().trim();
  if ((ALL_DAYS_OF_WEEK as string[]).includes(s)) return s as DayType;
  if (s === 'weekend') return 'saturday';
  return 'tuesday';
}

export type WeatherCondition = 'clear' | 'rain' | 'heavy_monsoon' | 'scheduled_event';

export type RoadClass = 'highway' | 'arterial' | 'heritage' | 'local';

export type TurnManeuver = 'STRAIGHT' | 'LEFT' | 'RIGHT' | 'U_TURN' | 'ARRIVE' | 'STOPPED';

export type CostSource =
  | 'LIVE_EDGE_SERVER'
  | 'ML_SEASONAL_MODEL'
  | 'ML_FALLBACK_STALE'
  | 'EXCLUDED_CLOSED'
  | 'EXCLUDED_PROHIBITED'
  | 'EXCLUDED_SUPPRESSED';

export type SignalPhase = 'NS_GREEN' | 'EW_GREEN';

export type RunStatus = 'CREATED' | 'ACTIVE' | 'BACKTRACKING' | 'STOPPED_BLOCKED' | 'COMPLETED';

export type AvScenarioId =
  | 'normal_traffic_stay'
  | 'sudden_congestion_switch'
  | 'future_congestion_predictive'
  | 'road_closure_reroute'
  | 'controlled_backtracking'
  | 'congestion_recovery_memory'
  | 'brief_red_light_continue'
  | 'stale_edge_server_fallback'
  | 'custom_route';

export type DecisionTag =
  | 'STAY'
  | 'SWITCH_BRANCH'
  | 'PREDICTIVE_REROUTE'
  | 'REROUTE'
  | 'NO_ROUTE'
  | 'BACKTRACK'
  | 'MEMORY_REEVALUATION';

export type HopHorizonMode = 'topological_2hop' | 'distance_macro_2hop';

export interface ScriptedRoadEvent {
  triggerOnReachJunctionId?: string;
  triggerAtTick?: number;
  roadIds: string[];
  kind: 'SEVERE_QUEUE' | 'BRIEF_RED_LIGHT' | 'CLOSE_ROAD' | 'MARK_STALE' | 'CLEAR_CONGESTION' | 'FUTURE_SURGE_FORECAST';
  extraDelaySec?: number;
  extraWaitSec?: number;
  reason: string;
}

export interface AvScenarioDefinition {
  id: AvScenarioId;
  orderNumber: number;
  expectedDecisionBadge: string;
  name: string;
  shortLabel: string;
  description: string;
  learningGoal: string;
  originJunctionId: string;
  destinationJunctionId: string;
  destinationLabel: string;
  startHour: number;
  startMinute: number;
  dayType: DayType;
  season: Season;
  weather: WeatherCondition;
  defaultBacktrackingEnabled: boolean;
  defaultMinSavingSec: number;
  defaultStaleThresholdSec: number;
  initialClosedRoadIds: string[];
  initialStaleRoadIds: string[];
  scriptedEvents: ScriptedRoadEvent[];
  expectedOutcome: string;
}

export interface JunctionNode {
  id: string;
  name: string;
  row: number;
  col: number;
  lng: number;
  lat: number;
  phase: SignalPhase;
  phaseRemainingSec: number;
  cycleLengthSec: number;
  queueNS: number;
  queueEW: number;
  boundaryBacklog: number;
  priorityState: 'STANDARD' | 'GRANTED' | 'PARTIAL' | 'SUSPENDED';
  prioritySuspended: boolean;
  civilianDelayAddedSec: number;
  ambulanceWaitSec: number;
  isHospital?: boolean;
  hospitalName?: string;
  district?: string;
  turnaroundPermitted: boolean;
  edgeServerFresh: boolean;
  edgeServerAgeSec: number;
  sensorHealth: 'NOMINAL' | 'DEGRADED' | 'MAINTENANCE';
}

export interface RoadSegment {
  id: string;
  name: string;
  from: string;
  to: string;
  direction: 'N' | 'S' | 'E' | 'W';
  bearingDeg?: number;
  roadClass: RoadClass;
  lengthMeters: number;
  speedLimitKmh: number;
  freeFlowSec: number;
  congestionRatio: number; // 0..1 live congestion
  currentCostSec: number; // live ground-truth road traversal cost
  mlPredictedSec: number; // pretrained seasonal ML baseline at current clock
  liveExtraDelaySec: number; // injected incident/queue anomaly above ML baseline
  liveExtraWaitSec: number; // injected signal/queue wait anomaly at entry junction
  edgeServerAgeSec: number; // freshness of edge server reading (seconds)
  edgeServerStale: boolean; // true when age > staleThresholdSec or manually marked stale
  forecast5mCongestion: number;
  civilianVolume: number;
  closed: boolean;
  closureReported: boolean;
  closureReason?: string;
  coordinates: [number, number][];
}

export interface EdgeEvaluation {
  roadId: string;
  roadName: string;
  fromJunctionId: string;
  fromJunctionName: string;
  toJunctionId: string;
  toJunctionName: string;
  hopDistance: 1 | 2 | 3; // 3 means ">2 hops (ML horizon)"
  roadCostSource: CostSource;
  waitCostSource: CostSource;
  liveRoadCostSec: number;
  mlRoadCostSec: number;
  effectiveRoadCostSec: number;
  effectiveWaitSec: number;
  deltaVsMlSec: number;
  projectedEntryClock: string;
  cumulativeEtaSec: number | null;
  onSelectedRoute: boolean;
  closed: boolean;
  staleFallback: boolean;
  suppressed: boolean;
  note?: string;
}

export interface DijkstraStepTrace {
  stepIndex: number;
  fromJunctionId: string;
  fromJunctionName: string;
  incomingRoadId: string | null;
  chosenEdgeId: string;
  chosenRoadName: string;
  toJunctionId: string;
  toJunctionName: string;
  hopDistance: 1 | 2 | 3;
  maneuver: TurnManeuver;
  roadCostSec: number;
  roadSource: CostSource;
  junctionWaitSec: number;
  waitSource: CostSource;
  projectedEntryClock: string;
  arrivalAtNextSec: number;
  onWinningPath: boolean;
}

export interface CandidateBranch {
  roadId: string;
  roadName: string;
  toJunctionId: string;
  toJunctionName: string;
  maneuver: TurnManeuver;
  isReverseToPrevious: boolean;
  roadCostSec: number;
  roadSource: CostSource;
  junctionWaitSec: number;
  waitSource: CostSource;
  downstreamEtaSec: number;
  totalEtaSec: number;
  mlBaselineTotalSec: number;
  selected: boolean;
  excluded: boolean;
  excludedReason?: string;
  rejectedReason?: string;
}

export interface TwoHopWindowSummary {
  anchorJunctionId: string;
  anchorJunctionName: string;
  frozenAtTick: number;
  frozenAtClock: string;
  horizonMode: HopHorizonMode;
  minHopMeters: number;
  maxLookaheadMeters: number;
  bridgedLocalMicroHops: number;
  hop1RoadIds: string[];
  hop2RoadIds: string[];
  coveredJunctionIds: string[];
  liveFreshCount: number;
  staleFallbackCount: number;
  closedExcludedCount: number;
}

export interface DecisionDissectionStep {
  stage: string;
  headline: string;
  explanation: string;
  formula?: string;
  metrics?: {
    label: string;
    value: string;
    tone?: 'neutral' | 'live' | 'ml' | 'warning' | 'danger' | 'success';
  }[];
}

export interface BacktrackOptionDetail {
  label: string;
  feasible: boolean;
  junctionWaitSec: number;
  returnRoadCostSec: number;
  downstreamRouteCostSec: number;
  totalRemainingEtaSec: number;
  routeRoadIds: string[];
  routeJunctionNames: string[];
}

export interface BacktrackEvaluation {
  evaluatedAtTick: number;
  evaluatedAtClock: string;
  atJunctionId: string;
  atJunctionName: string;
  previousJunctionId: string;
  previousJunctionName: string;
  reverseRoadId: string;
  reverseRoadName: string;
  escapeEdgeId: string; // A -> B edge to suppress if returning
  triggerReason: string;
  etaSurgeSec: number;
  continueOption: BacktrackOptionDetail;
  returnOption: BacktrackOptionDetail;
  netSavingSec: number;
  minSavingThresholdSec: number;
  backtrackingEnabled: boolean;
  decision: 'RETURN_TO_PREVIOUS' | 'CONTINUE_FORWARD' | 'NO_FEASIBLE_ROUTE';
  decisionSummary: string;
}

export interface SuppressedEdgeRecord {
  roadId: string;
  roadName: string;
  fromJunctionId: string;
  toJunctionId: string;
  suppressedAtTick: number;
  reason: string;
}

export interface RoutingDecisionTrace {
  stepNumber: number;
  tick: number;
  clockStr: string;
  decisionTag: DecisionTag;
  decisionTitle: string;
  atJunctionId: string;
  atJunctionName: string;
  incomingRoadId: string | null;
  incomingRoadName: string | null;
  destinationJunctionId: string;
  destinationLabel: string;
  twoHopWindow: TwoHopWindowSummary;
  candidateBranches: CandidateBranch[];
  selectedRoadId: string | null;
  selectedRoadName: string | null;
  totalEtaSec: number;
  liveSegmentCountOnRoute: number;
  mlSegmentCountOnRoute: number;
  fallbackSegmentCountOnRoute: number;
  localStreetCountOnRoute: number;
  fifoVerified: boolean;
  dijkstraExpandedStates: number;
  dijkstraSteps: DijkstraStepTrace[];
  edgeEvaluations: EdgeEvaluation[];
  backtrackCheck: BacktrackEvaluation | null;
  suppressedSnapshot: SuppressedEdgeRecord[];
  dissectionSteps: DecisionDissectionStep[];
  summaryOneLine: string;
}

export interface AvTelemetry {
  id: string;
  callsign: string;
  currentJunctionId: string;
  previousJunctionId: string | null;
  incomingRoadId: string | null;
  activeRoadId: string | null;
  progressOnRoad: number; // 0..1
  lng: number;
  lat: number;
  headingDeg: number;
  speedKmh: number;
  speedLimitKmh: number;
  trail: [number, number][];
  routeRoadIds: string[];
  routeJunctionIds: string[];
  altRouteRoadIds: string[];
  continueComparisonRoadIds: string[];
  returnComparisonRoadIds: string[];
  etaSec: number;
  remainingMeters: number;
  nextManeuver: {
    type: TurnManeuver;
    streetName: string;
    distanceMeters: number;
    lanes: ('L' | 'S' | 'R')[];
    recommendedLaneIndex: number;
  };
  drivingState: 'AUTONOMOUS_CRUISE' | 'WAITING_SIGNAL' | 'BACKTRACK_RETURN' | 'STOPPED_BLOCKED' | 'ARRIVED';
  stoppedReason?: string;
}

export interface AvSimEvent {
  seq: number;
  tick: number;
  clockStr: string;
  timestamp: string;
  type:
  | 'RUN_CREATED'
  | 'WINDOW_FROZEN'
  | 'ML_FALLBACK'
  | 'DIJKSTRA_COMPUTED'
  | 'EDGE_ENTERED'
  | 'JUNCTION_ARRIVED'
  | 'LIVE_ANOMALY_OBSERVED'
  | 'CONGESTION_RECOVERED'
  | 'MEMORY_REEVALUATED'
  | 'BACKTRACK_EVALUATED'
  | 'BACKTRACK_EXECUTED'
  | 'CONTINUE_SELECTED'
  | 'EDGE_SUPPRESSED'
  | 'ROAD_CLOSED'
  | 'ROAD_RESTORED'
  | 'VEHICLE_STOPPED_BLOCKED'
  | 'TRIP_COMPLETED';
  severity: 'info' | 'warning' | 'critical' | 'success';
  summary: string;
  payload: Record<string, unknown>;
}

export interface AvRunConfig {
  scenarioId: AvScenarioId;
  vehicleCallsign?: string;
  customOriginJunctionId?: string;
  customDestinationJunctionId?: string;
  startHour: number;
  startMinute: number;
  dayType: DayType;
  season: Season;
  weather: WeatherCondition;
  backtrackingEnabled: boolean;
  minSavingThresholdSec: number;
  backtrackHysteresisPct?: number;
  staleThresholdSec: number;
  demandMultiplier: number;
  freezeCostsAtDecisionTime: boolean; // false = projected-time FIFO Dijkstra, true = frozen-cost baseline
  hopHorizonMode: HopHorizonMode; // topological_2hop vs distance_macro_2hop
  minHopMeters: number; // minimum physical distance per hop in distance_macro_2hop mode
}

export interface KpiPoint {
  tick: number;
  remainingEtaSec: number;
  distanceTraveledMeters: number;
  liveDeltaSec: number;
  avgCongestion: number;
}

export interface TripMetricsSummary {
  initialMlEtaSec: number;
  actualElapsedSec: number;
  currentRemainingEtaSec: number;
  totalRoadTimeSec: number;
  totalJunctionWaitSec: number;
  distanceTraveledMeters: number;
  plannedInitialDistanceMeters: number;
  extraDistanceMeters: number;
  replanCount: number;
  backtrackChecksCount: number;
  reversalCount: number;
  repeatedReversalCount: number;
  staleFallbackCount: number;
  completed: boolean;
}

export interface AvRunSnapshot {
  runId: string;
  seq: number;
  tick: number;
  clockStr: string;
  createdAt: string;
  config: AvRunConfig;
  status: RunStatus;
  topology: 'jaipur-city';
  gridSize: number;
  originJunctionId: string;
  destinationJunctionId: string;
  destinationLabel: string;
  junctions: JunctionNode[];
  roads: RoadSegment[];
  vehicle: AvTelemetry;
  latestDecision: RoutingDecisionTrace | null;
  decisionHistory: RoutingDecisionTrace[];
  backtrackHistory: BacktrackEvaluation[];
  suppressedEdges: SuppressedEdgeRecord[];
  kpiHistory: KpiPoint[];
  summary: TripMetricsSummary;
  syntheticMarker: string;
}

export interface RunListItem {
  runId: string;
  callsign: string;
  scenarioId: AvScenarioId;
  scenarioName: string;
  status: RunStatus;
  tick: number;
  backtrackingEnabled: boolean;
  createdAt: string;
  etaSec: number;
}

export interface EdgeTelemetryUpdate {
  roadId: string;
  currentCostSec?: number;
  currentSpeedKmh?: number;
  extraDelaySec?: number;
  extraWaitSec?: number;
  closed?: boolean;
  closureReason?: string;
  stale?: boolean;
  observedAtIso?: string;
}

export interface VehicleGpsUpdate {
  runId?: string;
  callsign?: string;
  lat: number;
  lng: number;
  headingDeg?: number;
  speedKmh?: number;
}

export interface ComparisonRunReport {
  backtrackingEnabled: boolean;
  completed: boolean;
  finalStatus: RunStatus;
  actualArrivalSec: number;
  totalDistanceMeters: number;
  extraDistanceMeters: number;
  reversalCount: number;
  repeatedReversalCount: number;
  replanCount: number;
  routeJunctionSequence: string[];
  etaTimeline: { tick: number; etaSec: number }[];
  keyBacktrackEvaluation: BacktrackEvaluation | null;
  finalSummary: TripMetricsSummary;
}

export interface ComparisonResult {
  scenarioId: AvScenarioId;
  scenarioName: string;
  configSummary: string;
  withoutBacktracking: ComparisonRunReport;
  withBacktracking: ComparisonRunReport;
  timeSavedSec: number;
  distanceDeltaMeters: number;
  verdict: string;
}

export interface ModelMetadata {
  name: string;
  calibrationSource: string;
  trainDateRange: string;
  validationDateRange: string;
  trainObservations: number;
  validationObservations: number;
  valMaeSpeedRatio: number;
  valRmseSpeedRatio: number;
  valMapeTravelTimePct: number;
  fifoEnforced: boolean;
  fifoNote: string;
  features: string[];
  separateJunctionEstimatorNote: string;
}
