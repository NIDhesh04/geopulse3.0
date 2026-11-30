import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  CornerUpLeft,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Zap,
} from 'lucide-react';
import { TopNavBar } from '../components/layout/TopNavBar';

/* ============================================================================
   Simple Textbook Graph — Step-by-Step Hybrid 2-Hop Live + ML Dijkstra
   with Adaptive Controlled Backtracking & Anti-Oscillation Memory
   ============================================================================ */

interface SimpleNode {
  id: string;
  label: string;
  x: number;
  y: number;
  signalCycleSec: number;
  role?: 'origin' | 'target';
}

interface SimpleEdge {
  id: string;
  from: string;
  to: string;
  mlWeight: number;
  liveWeight: number;
  stale?: boolean;
  closed?: boolean;
  curve?: number; // perpendicular offset for clean parallel opposite edges
}

type EdgeCostSource = 'LIVE_H1' | 'LIVE_H2' | 'ML' | 'STALE_ML' | 'CLOSED' | 'SUPPRESSED';

interface EffectiveEdgeEval {
  edge: SimpleEdge;
  cost: number; // Infinity if closed or suppressed
  source: EdgeCostSource;
  hop: 1 | 2 | 3;
}

interface DijkstraTableRow {
  nodeId: string;
  dist: number;
  parent: string | null;
  viaEdgeId: string | null;
  viaSource: EdgeCostSource | null;
  onWinningPath: boolean;
}

interface BacktrackEval {
  previousNode: string;
  returnEdgeId: string;
  returnEdgeCost: number;
  continueEta: number;
  continuePath: string[];
  returnEta: number;
  returnPath: string[]; // starts from currentNode -> previousNode -> ... -> T
  thresholdSec: number;
  savingSec: number;
  triggered: boolean;
  reason: string;
}

interface AlgoStepFrame {
  stepIndex: number;
  title: string;
  tag: 'START' | 'ADVANCE' | 'SPIKE_OBSERVED' | 'BACKTRACK' | 'STAY_COMMITTED' | 'STALE_FALLBACK' | 'ARRIVED' | 'HALTED';
  explanation: string;
  currentNode: string;
  previousNode: string | null;
  elapsedSec: number;
  visitedTrail: string[];
  hop1EdgeIds: string[];
  hop2EdgeIds: string[];
  effectiveEdges: Record<string, EffectiveEdgeEval>;
  dijkstraTable: DijkstraTableRow[];
  plannedPathNodes: string[];
  plannedPathEdgeIds: string[];
  chosenNextEdgeId: string | null;
  suppressedEdgeIds: string[];
  backtrackEval: BacktrackEval | null;
  eventBanner?: string;
}

type PresetId = 'backtracking_spike' | 'red_light_hysteresis' | 'stale_and_closure';

interface PresetDefinition {
  id: PresetId;
  name: string;
  subtitle: string;
  defaultBacktracking: boolean;
  triggerAtNode?: string;
  triggerDescription?: string;
  applyTrigger?: (edges: SimpleEdge[]) => { edges: SimpleEdge[]; banner: string };
}

const GRAPH_NODES: SimpleNode[] = [
  { id: 'S', label: 'S (Start)', x: 80, y: 220, signalCycleSec: 25, role: 'origin' },
  { id: 'A', label: 'A', x: 245, y: 220, signalCycleSec: 30 },
  { id: 'B', label: 'B', x: 430, y: 110, signalCycleSec: 35 },
  { id: 'C', label: 'C', x: 615, y: 110, signalCycleSec: 30 },
  { id: 'D', label: 'D', x: 430, y: 330, signalCycleSec: 30 },
  { id: 'E', label: 'E', x: 545, y: 220, signalCycleSec: 25 },
  { id: 'F', label: 'F', x: 615, y: 330, signalCycleSec: 30 },
  { id: 'T', label: 'T (Target)', x: 755, y: 220, signalCycleSec: 25, role: 'target' },
];

function createBaseEdges(): SimpleEdge[] {
  return [
    { id: 'S->A', from: 'S', to: 'A', mlWeight: 20, liveWeight: 20 },
    // Bidirectional corridor A <-> B (enables legal controlled backtracking!)
    { id: 'A->B', from: 'A', to: 'B', mlWeight: 25, liveWeight: 25, curve: -18 },
    { id: 'B->A', from: 'B', to: 'A', mlWeight: 28, liveWeight: 28, curve: -18 },
    // Upper fast arterial: B -> C -> T
    { id: 'B->C', from: 'B', to: 'C', mlWeight: 22, liveWeight: 22 },
    { id: 'C->T', from: 'C', to: 'T', mlWeight: 25, liveWeight: 25 },
    // Cross connector B -> E -> T (also congested when upper corridor jams, or secondary)
    { id: 'B->E', from: 'B', to: 'E', mlWeight: 48, liveWeight: 48 },
    { id: 'E->T', from: 'E', to: 'T', mlWeight: 42, liveWeight: 42 },
    // Lower bypass arterial: A -> D -> F -> T
    { id: 'A->D', from: 'A', to: 'D', mlWeight: 32, liveWeight: 32, curve: 14 },
    { id: 'D->A', from: 'D', to: 'A', mlWeight: 34, liveWeight: 34, curve: 14 },
    { id: 'D->E', from: 'D', to: 'E', mlWeight: 30, liveWeight: 30 },
    { id: 'D->F', from: 'D', to: 'F', mlWeight: 26, liveWeight: 26 },
    { id: 'F->T', from: 'F', to: 'T', mlWeight: 24, liveWeight: 24 },
  ];
}

const PRESETS: PresetDefinition[] = [
  {
    id: 'backtracking_spike',
    name: '1. Controlled Backtracking',
    subtitle: 'Sudden +185 spike on B→C & +130 on B→E discovered upon reaching B',
    defaultBacktracking: true,
    triggerAtNode: 'B',
    triggerDescription: 'Live sensor spike hits B→C (+185) and B→E (+130) when agent arrives at B.',
    applyTrigger: (edges) => ({
      edges: edges.map((e) => {
        if (e.id === 'B->C') return { ...e, liveWeight: 207 };
        if (e.id === 'B->E') return { ...e, liveWeight: 178 };
        return e;
      }),
      banner: 'LIVE SENSOR ALERT at B: B→C spiked 22 → 207 (+185) and B→E spiked 48 → 178 (+130)!',
    }),
  },
  {
    id: 'red_light_hysteresis',
    name: '2. Red-Light Hysteresis',
    subtitle: 'Brief +22 delay on B→C stays below threshold → 0 false U-turns',
    defaultBacktracking: true,
    triggerAtNode: 'B',
    triggerDescription: 'Small +22 delay hits B→C at B — agent checks threshold and stays committed.',
    applyTrigger: (edges) => ({
      edges: edges.map((e) => (e.id === 'B->C' ? { ...e, liveWeight: 44 } : e)),
      banner: 'BRIEF DELAY at B: B→C increased 22 → 44 (+22). Checking adaptive hysteresis...',
    }),
  },
  {
    id: 'stale_and_closure',
    name: '3. Stale Fallback & Closure (∞)',
    subtitle: 'B→C closes (∞, never overridden by ML) & B→E sensor goes stale → ML fallback',
    defaultBacktracking: true,
    triggerAtNode: 'B',
    triggerDescription: 'B→C is confirmed CLOSED (∞) and B→E sensor becomes STALE (uses ML weight 48).',
    applyTrigger: (edges) => ({
      edges: edges.map((e) => {
        if (e.id === 'B->C') return { ...e, closed: true };
        if (e.id === 'B->E') return { ...e, stale: true, liveWeight: 190 };
        return e;
      }),
      banner: 'FAULT AT B: B→C confirmed CLOSED (∞); B→E sensor STALE (falls back to ML weight 48).',
    }),
  },
];

/* ---------------------- Core 4-Rule Hybrid Dijkstra ---------------------- */

function computeTwoHopSets(currentNode: string, edges: SimpleEdge[]) {
  const hop1 = new Set<string>();
  const hop2 = new Set<string>();
  const hop1Targets = new Set<string>();

  for (const e of edges) {
    if (e.from === currentNode) {
      hop1.add(e.id);
      hop1Targets.add(e.to);
    }
  }
  for (const e of edges) {
    if (!hop1.has(e.id) && hop1Targets.has(e.from)) {
      hop2.add(e.id);
    }
  }
  return { hop1, hop2 };
}

function evaluateEdgePolicy(
  edge: SimpleEdge,
  hop1: Set<string>,
  hop2: Set<string>,
  suppressed: Set<string>
): EffectiveEdgeEval {
  const hop: 1 | 2 | 3 = hop1.has(edge.id) ? 1 : hop2.has(edge.id) ? 2 : 3;

  // Rule 1: Confirmed closure = Infinity (never overridden by ML)
  if (edge.closed) {
    return { edge, cost: Infinity, source: 'CLOSED', hop };
  }
  // Rule 2: Anti-oscillation suppression memory = Infinity
  if (suppressed.has(edge.id)) {
    return { edge, cost: Infinity, source: 'SUPPRESSED', hop };
  }
  // Rule 3: Inside 2-hop window
  if (hop === 1 || hop === 2) {
    if (edge.stale) {
      // Rule 4a: Stale sensor inside 2-hop -> independent per-edge ML fallback
      return { edge, cost: edge.mlWeight, source: 'STALE_ML', hop };
    }
    return { edge, cost: edge.liveWeight, source: hop === 1 ? 'LIVE_H1' : 'LIVE_H2', hop };
  }
  // Rule 4b: Beyond 2-hop -> ML seasonal forecast
  return { edge, cost: edge.mlWeight, source: 'ML', hop: 3 };
}

function runSimpleDijkstra(
  startNode: string,
  targetNode: string,
  nodes: SimpleNode[],
  effectiveEdges: Record<string, EffectiveEdgeEval>,
  extraForbiddenEdgeIds: Set<string> = new Set(),
  forbidImmediateReturnTo: string | null = null
): {
  reachable: boolean;
  totalCost: number;
  pathNodes: string[];
  pathEdgeIds: string[];
  table: DijkstraTableRow[];
} {
  const dist: Record<string, number> = {};
  const parent: Record<string, string | null> = {};
  const viaEdge: Record<string, string | null> = {};
  const viaSource: Record<string, EdgeCostSource | null> = {};
  const visited = new Set<string>();

  for (const n of nodes) {
    dist[n.id] = Infinity;
    parent[n.id] = null;
    viaEdge[n.id] = null;
    viaSource[n.id] = null;
  }
  dist[startNode] = 0;

  const evalList = Object.values(effectiveEdges);

  for (let iter = 0; iter < nodes.length; iter++) {
    let u: string | null = null;
    let best = Infinity;
    for (const n of nodes) {
      if (!visited.has(n.id) && dist[n.id] < best) {
        best = dist[n.id];
        u = n.id;
      }
    }
    if (!u || !Number.isFinite(best)) break;
    visited.add(u);

    for (const ev of evalList) {
      if (ev.edge.from !== u) continue;
      if (extraForbiddenEdgeIds.has(ev.edge.id)) continue;
      if (u === startNode && forbidImmediateReturnTo && ev.edge.to === forbidImmediateReturnTo) continue;
      if (!Number.isFinite(ev.cost)) continue;

      const alt = dist[u] + ev.cost;
      if (alt < dist[ev.edge.to]) {
        dist[ev.edge.to] = alt;
        parent[ev.edge.to] = u;
        viaEdge[ev.edge.to] = ev.edge.id;
        viaSource[ev.edge.to] = ev.source;
      }
    }
  }

  const reachable = Number.isFinite(dist[targetNode]);
  const pathNodes: string[] = [];
  const pathEdgeIds: string[] = [];

  if (reachable) {
    let cur: string | null = targetNode;
    while (cur) {
      pathNodes.unshift(cur);
      const pe = viaEdge[cur];
      if (pe) pathEdgeIds.unshift(pe);
      cur = parent[cur];
    }
  }

  const winningSet = new Set(pathNodes);
  const table: DijkstraTableRow[] = nodes.map((n) => ({
    nodeId: n.id,
    dist: dist[n.id],
    parent: parent[n.id],
    viaEdgeId: viaEdge[n.id],
    viaSource: viaSource[n.id],
    onWinningPath: winningSet.has(n.id),
  }));

  return {
    reachable,
    totalCost: dist[targetNode],
    pathNodes,
    pathEdgeIds,
    table,
  };
}

function buildStepTrace(
  preset: PresetDefinition,
  backtrackingEnabled: boolean,
  hysteresisPct: number,
  manualOverrides: Record<string, Partial<SimpleEdge>>
): AlgoStepFrame[] {
  let edges = createBaseEdges().map((e) => ({ ...e, ...(manualOverrides[e.id] ?? {}) }));
  const nodeMap = new Map(GRAPH_NODES.map((n) => [n.id, n]));
  const frames: AlgoStepFrame[] = [];

  let currentNode = 'S';
  let previousNode: string | null = null;
  let elapsedSec = 0;
  const visitedTrail: string[] = ['S'];
  const suppressed = new Set<string>();
  let presetTriggered = false;

  for (let step = 0; step < 12; step++) {
    let eventBanner: string | undefined;

    // Apply preset's live surprise upon reaching triggerAtNode
    if (!presetTriggered && preset.triggerAtNode === currentNode && preset.applyTrigger) {
      const res = preset.applyTrigger(edges);
      // Preserve any manual user overrides on top
      edges = res.edges.map((e) => ({ ...e, ...(manualOverrides[e.id] ?? {}) }));
      eventBanner = res.banner;
      presetTriggered = true;
    }

    const { hop1, hop2 } = computeTwoHopSets(currentNode, edges);
    const effectiveEdges: Record<string, EffectiveEdgeEval> = {};
    for (const e of edges) {
      effectiveEdges[e.id] = evaluateEdgePolicy(e, hop1, hop2, suppressed);
    }

    // Check arrival
    if (currentNode === 'T') {
      const trivial = runSimpleDijkstra('T', 'T', GRAPH_NODES, effectiveEdges);
      frames.push({
        stepIndex: frames.length,
        title: `Arrived at Target T (Total Cost: ${elapsedSec})`,
        tag: 'ARRIVED',
        explanation: `Traversal completed with total cost ${elapsedSec} via ${visitedTrail.join(' → ')} with ${suppressed.size} anti-oscillation suppression(s) and 0 ping-pong loops.`,
        currentNode,
        previousNode,
        elapsedSec,
        visitedTrail: [...visitedTrail],
        hop1EdgeIds: [...hop1],
        hop2EdgeIds: [...hop2],
        effectiveEdges,
        dijkstraTable: trivial.table,
        plannedPathNodes: ['T'],
        plannedPathEdgeIds: [],
        chosenNextEdgeId: null,
        suppressedEdgeIds: [...suppressed],
        backtrackEval: null,
      });
      break;
    }

    // 1. Forward Dijkstra (forbid immediate reverse to previousNode)
    const forward = runSimpleDijkstra(currentNode, 'T', GRAPH_NODES, effectiveEdges, new Set(), previousNode);

    // 2. Controlled Backtracking Check (when previousNode exists & return edge is legal)
    let backtrackEval: BacktrackEval | null = null;
    if (previousNode) {
      const returnEdgeId = `${currentNode}->${previousNode}`;
      const escapedEdgeId = `${previousNode}->${currentNode}`;
      const returnEval = effectiveEdges[returnEdgeId];

      if (returnEval && Number.isFinite(returnEval.cost)) {
        // Compute bypass from previousNode -> T excluding the escaped edge (previousNode -> currentNode)
        const bypass = runSimpleDijkstra(
          previousNode,
          'T',
          GRAPH_NODES,
          effectiveEdges,
          new Set([escapedEdgeId]),
          null
        );

        const returnEta = bypass.reachable ? returnEval.cost + bypass.totalCost : Infinity;
        const continueEta = forward.reachable ? forward.totalCost : Infinity;
        const cycleSec = nodeMap.get(currentNode)?.signalCycleSec ?? 30;
        const thresholdSec = Number.isFinite(continueEta)
          ? Math.round(Math.max(cycleSec, (hysteresisPct / 100) * continueEta))
          : cycleSec;
        const savingSec =
          Number.isFinite(continueEta) && Number.isFinite(returnEta)
            ? continueEta - returnEta
            : !Number.isFinite(continueEta) && Number.isFinite(returnEta)
            ? Infinity
            : -Infinity;

        const meetsCriterion =
          backtrackingEnabled &&
          Number.isFinite(returnEta) &&
          (!Number.isFinite(continueEta) || savingSec >= thresholdSec);

        const reason = !backtrackingEnabled
          ? `Backtracking is OFF — even though returning via ${previousNode} saves ${Number.isFinite(savingSec) ? `${savingSec}` : 'blocked route'}, agent must continue forward.`
          : meetsCriterion
          ? !Number.isFinite(continueEta)
            ? `Forward path is completely blocked (∞). Controlled Backtrack ${currentNode} → ${previousNode} is the only feasible escape.`
            : `Saving (${savingSec}) ≥ Adaptive Threshold (${thresholdSec} = max(${cycleSec} min floor, ${hysteresisPct}% × ${continueEta})). Triggering Controlled Backtrack & locking ${escapedEdgeId} = ∞!`
          : `Saving (${Number.isFinite(savingSec) ? `${savingSec}` : 'N/A'}) < Adaptive Threshold (${thresholdSec}). Hysteresis prevents an unnecessary U-turn — staying committed forward.`;

        backtrackEval = {
          previousNode,
          returnEdgeId,
          returnEdgeCost: returnEval.cost,
          continueEta,
          continuePath: forward.pathNodes,
          returnEta,
          returnPath: bypass.reachable ? [currentNode, ...bypass.pathNodes] : [],
          thresholdSec,
          savingSec,
          triggered: meetsCriterion,
          reason,
        };
      }
    }

    // Decide next move
    if (backtrackEval?.triggered) {
      const escapedEdgeId = `${backtrackEval.previousNode}->${currentNode}`;
      const returnEdge = effectiveEdges[backtrackEval.returnEdgeId].edge;
      const returnEdgeIds: string[] = [backtrackEval.returnEdgeId];
      for (let i = 1; i < backtrackEval.returnPath.length - 1; i++) {
        returnEdgeIds.push(`${backtrackEval.returnPath[i]}->${backtrackEval.returnPath[i + 1]}`);
      }

      frames.push({
        stepIndex: frames.length,
        title: `Backtrack at ${currentNode}: Return ${currentNode} → ${backtrackEval.previousNode}`,
        tag: 'BACKTRACK',
        explanation: backtrackEval.reason,
        currentNode,
        previousNode,
        elapsedSec,
        visitedTrail: [...visitedTrail],
        hop1EdgeIds: [...hop1],
        hop2EdgeIds: [...hop2],
        effectiveEdges,
        dijkstraTable: forward.table,
        plannedPathNodes: backtrackEval.returnPath,
        plannedPathEdgeIds: returnEdgeIds,
        chosenNextEdgeId: backtrackEval.returnEdgeId,
        suppressedEdgeIds: [...suppressed, escapedEdgeId],
        backtrackEval,
        eventBanner,
      });

      // Execute return & activate anti-oscillation suppression memory!
      suppressed.add(escapedEdgeId);
      elapsedSec += effectiveEdges[backtrackEval.returnEdgeId].cost;
      previousNode = currentNode;
      currentNode = returnEdge.to;
      visitedTrail.push(currentNode);
      continue;
    }

    if (!forward.reachable || forward.pathEdgeIds.length === 0) {
      frames.push({
        stepIndex: frames.length,
        title: `Halted at ${currentNode} — No Feasible Path`,
        tag: 'HALTED',
        explanation: `All onward edges from ${currentNode} are closed or infeasible and backtracking is unavailable.`,
        currentNode,
        previousNode,
        elapsedSec,
        visitedTrail: [...visitedTrail],
        hop1EdgeIds: [...hop1],
        hop2EdgeIds: [...hop2],
        effectiveEdges,
        dijkstraTable: forward.table,
        plannedPathNodes: [currentNode],
        plannedPathEdgeIds: [],
        chosenNextEdgeId: null,
        suppressedEdgeIds: [...suppressed],
        backtrackEval,
        eventBanner,
      });
      break;
    }

    const nextEdgeId = forward.pathEdgeIds[0];
    const nextEval = effectiveEdges[nextEdgeId];
    const nextNode = nextEval.edge.to;
    const usedStale = Object.values(effectiveEdges).some(
      (ev) => forward.pathEdgeIds.includes(ev.edge.id) && ev.source === 'STALE_ML'
    );

    const tag: AlgoStepFrame['tag'] =
      step === 0
        ? 'START'
        : usedStale
        ? 'STALE_FALLBACK'
        : eventBanner && backtrackEval && !backtrackEval.triggered
        ? 'STAY_COMMITTED'
        : eventBanner
        ? 'SPIKE_OBSERVED'
        : 'ADVANCE';

    const explanation =
      step === 0
        ? `At ${currentNode}, 2-hop live window covers {${[...hop1, ...hop2].join(', ')}}; edges beyond 2 hops use ML weights. Shortest path: ${forward.pathNodes.join(' → ')} (Cost ${forward.totalCost}). Stepping onto ${nextEdgeId} (w = ${nextEval.cost}, ${nextEval.source}).`
        : backtrackEval && eventBanner
        ? `${backtrackEval.reason} Proceeding via ${nextEdgeId} (w = ${nextEval.cost}).`
        : usedStale
        ? `At ${currentNode}, stale sensor inside 2-hop triggered per-edge ML fallback. Chosen path: ${forward.pathNodes.join(' → ')} (Cost ${forward.totalCost}).`
        : suppressed.size > 0
        ? `At ${currentNode}, Anti-Oscillation Memory blocks {${[...suppressed].join(', ')}} = ∞, preventing any ping-pong loop. Taking bypass ${forward.pathNodes.join(' → ')} (Cost ${forward.totalCost}).`
        : `Shifted 2-hop window to ${currentNode}. Recomputed Dijkstra: ${forward.pathNodes.join(' → ')} (Cost ${forward.totalCost}). Advancing on ${nextEdgeId} (w = ${nextEval.cost}).`;

    frames.push({
      stepIndex: frames.length,
      title: step === 0 ? `Init at S → Plan ${forward.pathNodes.join('→')}` : `At ${currentNode} → Take ${nextEdgeId} (w=${nextEval.cost})`,
      tag,
      explanation,
      currentNode,
      previousNode,
      elapsedSec,
      visitedTrail: [...visitedTrail],
      hop1EdgeIds: [...hop1],
      hop2EdgeIds: [...hop2],
      effectiveEdges,
      dijkstraTable: forward.table,
      plannedPathNodes: forward.pathNodes,
      plannedPathEdgeIds: forward.pathEdgeIds,
      chosenNextEdgeId: nextEdgeId,
      suppressedEdgeIds: [...suppressed],
      backtrackEval,
      eventBanner,
    });

    elapsedSec += nextEval.cost;
    previousNode = currentNode;
    currentNode = nextNode;
    visitedTrail.push(currentNode);
  }

  return frames;
}

/* ----------------------------- SVG Helpers ----------------------------- */

function edgeGeometry(from: SimpleNode, to: SimpleNode, curve = 0) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;

  const r = 27; // node radius clearance
  const sx = from.x + ux * r + nx * (curve * 0.25);
  const sy = from.y + uy * r + ny * (curve * 0.25);
  const ex = to.x - ux * (r + 5) + nx * (curve * 0.25);
  const ey = to.y - uy * (r + 5) + ny * (curve * 0.25);

  const cx = (sx + ex) / 2 + nx * curve;
  const cy = (sy + ey) / 2 + ny * curve;

  // Point at t=0.5 on quadratic Bezier
  const lx = 0.25 * sx + 0.5 * cx + 0.25 * ex;
  const ly = 0.25 * sy + 0.5 * cy + 0.25 * ey;

  const pathD = curve === 0 ? `M ${sx} ${sy} L ${ex} ${ey}` : `M ${sx} ${sy} Q ${cx} ${cy} ${ex} ${ey}`;
  return { pathD, lx, ly };
}

function sourceBadgeStyle(source: EdgeCostSource): { label: string; color: string; bg: string } {
  switch (source) {
    case 'LIVE_H1':
      return { label: 'H1 LIVE', color: '#38bdf8', bg: 'rgba(14, 165, 233, 0.16)' };
    case 'LIVE_H2':
      return { label: 'H2 LIVE', color: '#2dd4bf', bg: 'rgba(20, 184, 166, 0.16)' };
    case 'ML':
      return { label: 'ML >2H', color: '#c084fc', bg: 'rgba(168, 85, 247, 0.16)' };
    case 'STALE_ML':
      return { label: 'STALE→ML', color: '#fbbf24', bg: 'rgba(245, 158, 11, 0.18)' };
    case 'CLOSED':
      return { label: 'CLOSED ∞', color: '#f87171', bg: 'rgba(239, 68, 68, 0.22)' };
    case 'SUPPRESSED':
      return { label: 'BAN ∞', color: '#f472b6', bg: 'rgba(236, 72, 153, 0.22)' };
  }
}

export const AlgoVisualizerPage: React.FC = () => {
  const [presetId, setPresetId] = useState<PresetId>('backtracking_spike');
  const [backtrackingEnabled, setBacktrackingEnabled] = useState(true);
  const [hysteresisPct, setHysteresisPct] = useState(8);
  const [manualOverrides, setManualOverrides] = useState<Record<string, Partial<SimpleEdge>>>({});
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>('B->C');
  const [stepIdx, setStepIdx] = useState(0);
  const [autoPlay, setAutoPlay] = useState(false);

  const preset = useMemo(
    () => PRESETS.find((p) => p.id === presetId) ?? PRESETS[0],
    [presetId]
  );

  const frames = useMemo(
    () => buildStepTrace(preset, backtrackingEnabled, hysteresisPct, manualOverrides),
    [preset, backtrackingEnabled, hysteresisPct, manualOverrides]
  );

  const safeStepIdx = Math.min(stepIdx, Math.max(0, frames.length - 1));
  const frame = frames[safeStepIdx];

  useEffect(() => {
    if (!autoPlay) return;
    if (safeStepIdx >= frames.length - 1) {
      setAutoPlay(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setStepIdx((i) => Math.min(frames.length - 1, i + 1));
    }, 1700);
    return () => window.clearTimeout(timer);
  }, [autoPlay, safeStepIdx, frames.length]);

  const handleSelectPreset = (id: PresetId) => {
    const p = PRESETS.find((x) => x.id === id) ?? PRESETS[0];
    setPresetId(id);
    setBacktrackingEnabled(p.defaultBacktracking);
    setManualOverrides({});
    setStepIdx(0);
    setAutoPlay(false);
  };

  const handleReset = () => {
    setManualOverrides({});
    setStepIdx(0);
    setAutoPlay(false);
  };

  const mutateSelectedEdge = (patch: Partial<SimpleEdge> | null) => {
    if (!selectedEdgeId) return;
    setManualOverrides((prev) => {
      const next = { ...prev };
      if (patch === null) {
        delete next[selectedEdgeId];
      } else {
        next[selectedEdgeId] = { ...(next[selectedEdgeId] ?? {}), ...patch };
      }
      return next;
    });
  };

  const nodeMap = useMemo(() => new Map(GRAPH_NODES.map((n) => [n.id, n])), []);
  const distByNode = useMemo(() => {
    const m = new Map<string, number>();
    frame?.dijkstraTable.forEach((r) => m.set(r.nodeId, r.dist));
    return m;
  }, [frame]);

  const selectedEdgeEval = selectedEdgeId ? frame?.effectiveEdges[selectedEdgeId] : null;
  const plannedEdgeSet = new Set(frame?.plannedPathEdgeIds ?? []);
  const continueEdgeSet = new Set<string>();
  if (frame?.backtrackEval?.triggered && frame.backtrackEval.continuePath.length > 1) {
    for (let i = 0; i < frame.backtrackEval.continuePath.length - 1; i++) {
      continueEdgeSet.add(`${frame.backtrackEval.continuePath[i]}->${frame.backtrackEval.continuePath[i + 1]}`);
    }
  }

  return (
    <div className="min-h-screen flex flex-col" style={{ backgroundColor: 'var(--gp-bg-canvas)' }}>
      <TopNavBar />

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 py-4 space-y-4">
        {/* Header + Scenario Presets + Step Controls */}
        <section
          className="rounded-xl border gp-divider p-3 sm:p-4 flex flex-col gap-3"
          style={{ backgroundColor: 'var(--gp-bg-surface)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1
                className="text-base sm:text-lg font-bold tracking-tight"
                style={{ color: 'var(--gp-text-primary)', fontFamily: 'var(--gp-font-display)' }}
              >
                Algorithm Step-by-Step Visualizer (Graph Proof Lab)
              </h1>
              <p className="text-xs" style={{ color: 'var(--gp-text-secondary)' }}>
                Inspect every Dijkstra relaxation, 2-hop Live vs ML weight transition, Adaptive Controlled Backtracking inequality, and Anti-Oscillation Memory on a clean 8-node graph.
              </p>
            </div>

            {/* Playback & Policy Toggles */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setBacktrackingEnabled((v) => !v);
                  setStepIdx(0);
                  setAutoPlay(false);
                }}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition-colors"
                style={{
                  backgroundColor: backtrackingEnabled ? 'rgba(16, 185, 129, 0.14)' : 'rgba(239, 68, 68, 0.14)',
                  borderColor: backtrackingEnabled ? 'rgba(16, 185, 129, 0.45)' : 'rgba(239, 68, 68, 0.45)',
                  color: backtrackingEnabled ? '#34d399' : '#f87171',
                }}
              >
                Backtracking: {backtrackingEnabled ? 'ON' : 'OFF'}
              </button>

              <label
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs border gp-divider gp-tabular"
                style={{ color: 'var(--gp-text-secondary)' }}
              >
                <span>Hysteresis</span>
                <select
                  value={hysteresisPct}
                  onChange={(e) => {
                    setHysteresisPct(Number(e.target.value));
                    setStepIdx(0);
                  }}
                  className="bg-transparent font-semibold outline-none cursor-pointer"
                  style={{ color: 'var(--gp-text-primary)' }}
                >
                  <option value={5} className="bg-slate-900">5%</option>
                  <option value={8} className="bg-slate-900">8%</option>
                  <option value={15} className="bg-slate-900">15%</option>
                  <option value={25} className="bg-slate-900">25%</option>
                </select>
              </label>

              <div className="flex items-center gap-1 border-l gp-divider pl-2">
                <button
                  type="button"
                  onClick={() => {
                    setAutoPlay(false);
                    setStepIdx((i) => Math.max(0, i - 1));
                  }}
                  disabled={safeStepIdx === 0}
                  className="gp-btn-secondary px-2.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Prev</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (safeStepIdx >= frames.length - 1) {
                      setStepIdx(0);
                      setAutoPlay(true);
                    } else {
                      setAutoPlay((v) => !v);
                    }
                  }}
                  className="gp-btn-primary px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {autoPlay ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  <span>{autoPlay ? 'Pause' : 'Auto-Step'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setAutoPlay(false);
                    setStepIdx((i) => Math.min(frames.length - 1, i + 1));
                  }}
                  disabled={safeStepIdx >= frames.length - 1}
                  className="gp-btn-secondary px-2.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={handleReset}
                  className="gp-btn-secondary p-1.5 rounded-lg cursor-pointer"
                  title="Reset graph & overrides"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Preset selector + step pills */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t gp-divider">
            <div className="flex flex-wrap items-center gap-1.5">
              {PRESETS.map((p) => {
                const active = p.id === presetId;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleSelectPreset(p.id)}
                    className="px-2.5 py-1 rounded-lg text-xs font-medium border cursor-pointer transition-colors"
                    style={{
                      backgroundColor: active ? 'rgba(56, 189, 248, 0.15)' : 'transparent',
                      borderColor: active ? 'rgba(56, 189, 248, 0.55)' : 'var(--gp-border)',
                      color: active ? '#38bdf8' : 'var(--gp-text-secondary)',
                    }}
                  >
                    {p.name}
                  </button>
                );
              })}
            </div>

            {/* Step Scrubber Pills */}
            <div className="flex items-center gap-1 overflow-x-auto gp-tabular">
              {frames.map((fr) => {
                const isCur = fr.stepIndex === safeStepIdx;
                const isBt = fr.tag === 'BACKTRACK';
                return (
                  <button
                    key={fr.stepIndex}
                    type="button"
                    onClick={() => {
                      setAutoPlay(false);
                      setStepIdx(fr.stepIndex);
                    }}
                    className="px-2.5 py-1 rounded-md text-[11px] font-semibold border cursor-pointer shrink-0 transition-colors"
                    style={{
                      backgroundColor: isCur
                        ? isBt
                          ? '#d97706'
                          : '#0284c7'
                        : isBt
                        ? 'rgba(245, 158, 11, 0.14)'
                        : 'transparent',
                      borderColor: isCur
                        ? 'transparent'
                        : isBt
                        ? 'rgba(245, 158, 11, 0.45)'
                        : 'var(--gp-border)',
                      color: isCur ? '#ffffff' : isBt ? '#fbbf24' : 'var(--gp-text-secondary)',
                    }}
                  >
                    Step {fr.stepIndex + 1} · {fr.currentNode}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Main 2-Column Workspace: Left Interactive SVG Graph + Right Step Dissection */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left: Interactive Directed Graph Canvas */}
          <section
            className="lg:col-span-7 rounded-xl border gp-divider p-3 sm:p-4 flex flex-col gap-3"
            style={{ backgroundColor: 'var(--gp-bg-surface)' }}
          >
            {/* Event / Alert Banner when a spike or backtrack fires */}
            {frame.eventBanner && (
              <div
                className="px-3 py-2 rounded-lg text-xs font-medium flex items-center gap-2 border"
                style={{
                  backgroundColor: 'rgba(120, 53, 15, 0.35)',
                  borderColor: 'rgba(251, 191, 36, 0.5)',
                  color: '#fde68a',
                }}
              >
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
                <span>{frame.eventBanner}</span>
              </div>
            )}

            {/* SVG Graph */}
            <div
              className="w-full rounded-xl border gp-divider overflow-hidden relative"
              style={{ backgroundColor: 'var(--gp-map-bg, #070b11)' }}
            >
              <svg viewBox="0 0 835 440" className="w-full h-auto block select-none">
                <defs>
                  <marker id="arrow-default" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#64748b" />
                  </marker>
                  <marker id="arrow-live" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#38bdf8" />
                  </marker>
                  <marker id="arrow-route" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                    <path d="M 0 1 L 9 5 L 0 9 z" fill="#34d399" />
                  </marker>
                  <marker id="arrow-backtrack" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                    <path d="M 0 1 L 9 5 L 0 9 z" fill="#fbbf24" />
                  </marker>
                  <marker id="arrow-danger" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#ef4444" />
                  </marker>
                  <marker id="arrow-ml" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                    <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#a855f7" />
                  </marker>
                </defs>

                {/* Subtle Grid Background */}
                <g opacity="0.08">
                  {[110, 220, 330].map((y) => (
                    <line key={`hy-${y}`} x1="20" y1={y} x2="815" y2={y} stroke="#94a3b8" strokeDasharray="4 6" />
                  ))}
                  {[80, 245, 430, 615, 755].map((x) => (
                    <line key={`vx-${x}`} x1={x} y1="20" x2={x} y2="420" stroke="#94a3b8" strokeDasharray="4 6" />
                  ))}
                </g>

                {/* Directed Edges */}
                {Object.values(frame.effectiveEdges).map((ev) => {
                  const fromN = nodeMap.get(ev.edge.from)!;
                  const toN = nodeMap.get(ev.edge.to)!;
                  const { pathD, lx, ly } = edgeGeometry(fromN, toN, ev.edge.curve ?? 0);

                  const isChosenNext = frame.chosenNextEdgeId === ev.edge.id;
                  const isPlanned = plannedEdgeSet.has(ev.edge.id);
                  const isRejectedContinue = continueEdgeSet.has(ev.edge.id);
                  const isSelected = selectedEdgeId === ev.edge.id;
                  const isSpiked = ev.source !== 'CLOSED' && ev.source !== 'SUPPRESSED' && ev.edge.liveWeight > ev.edge.mlWeight + 15 && ev.hop <= 2 && !ev.edge.stale;

                  let stroke = '#475569';
                  let strokeWidth = 2;
                  let dashArray: string | undefined = ev.source === 'ML' ? '6 4' : undefined;
                  let marker = 'url(#arrow-default)';

                  if (ev.source === 'CLOSED' || ev.source === 'SUPPRESSED') {
                    stroke = ev.source === 'SUPPRESSED' ? '#f472b6' : '#ef4444';
                    strokeWidth = 2.5;
                    dashArray = '4 4';
                    marker = 'url(#arrow-danger)';
                  } else if (isChosenNext && frame.tag === 'BACKTRACK') {
                    stroke = '#fbbf24';
                    strokeWidth = 4.5;
                    dashArray = undefined;
                    marker = 'url(#arrow-backtrack)';
                  } else if (isPlanned) {
                    stroke = frame.tag === 'BACKTRACK' ? '#fbbf24' : '#34d399';
                    strokeWidth = isChosenNext ? 4.5 : 3.2;
                    dashArray = ev.source === 'ML' ? '7 4' : undefined;
                    marker = frame.tag === 'BACKTRACK' ? 'url(#arrow-backtrack)' : 'url(#arrow-route)';
                  } else if (isSpiked || isRejectedContinue) {
                    stroke = '#ef4444';
                    strokeWidth = 3;
                    dashArray = isRejectedContinue ? '5 4' : undefined;
                    marker = 'url(#arrow-danger)';
                  } else if (ev.source === 'LIVE_H1') {
                    stroke = '#38bdf8';
                    strokeWidth = 2.6;
                    marker = 'url(#arrow-live)';
                  } else if (ev.source === 'LIVE_H2') {
                    stroke = '#2dd4bf';
                    strokeWidth = 2.2;
                    marker = 'url(#arrow-live)';
                  } else if (ev.source === 'STALE_ML') {
                    stroke = '#f59e0b';
                    strokeWidth = 2.4;
                    dashArray = '5 3';
                    marker = 'url(#arrow-backtrack)';
                  } else if (ev.source === 'ML') {
                    stroke = '#a855f7';
                    strokeWidth = 1.9;
                    dashArray = '6 4';
                    marker = 'url(#arrow-ml)';
                  }

                  const weightText =
                    ev.source === 'CLOSED'
                      ? '∞ CLOSED'
                      : ev.source === 'SUPPRESSED'
                      ? '∞ BAN'
                      : `${ev.cost}`;

                  const pillBg =
                    ev.source === 'CLOSED'
                      ? '#7f1d1d'
                      : ev.source === 'SUPPRESSED'
                      ? '#831843'
                      : isSpiked
                      ? '#991b1b'
                      : isChosenNext && frame.tag === 'BACKTRACK'
                      ? '#92400e'
                      : isPlanned
                      ? '#065f46'
                      : ev.source === 'LIVE_H1'
                      ? '#0c4a6e'
                      : ev.source === 'LIVE_H2'
                      ? '#134e4a'
                      : ev.source === 'STALE_ML'
                      ? '#78350f'
                      : '#3b0764';

                  const pillWidth = weightText.length > 4 ? 64 : 44;

                  return (
                    <g
                      key={ev.edge.id}
                      onClick={() => setSelectedEdgeId(ev.edge.id)}
                      className="cursor-pointer"
                    >
                      {/* Invisible wide hit-target for effortless clicking */}
                      <path d={pathD} fill="none" stroke="transparent" strokeWidth={18} />
                      {/* Selection halo */}
                      {isSelected && (
                        <path d={pathD} fill="none" stroke="#ffffff" strokeWidth={strokeWidth + 4} opacity={0.22} />
                      )}
                      <path
                        d={pathD}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={strokeWidth}
                        strokeDasharray={dashArray}
                        markerEnd={marker}
                      />

                      {/* Crisp Edge Weight Pill */}
                      <g transform={`translate(${lx}, ${ly})`}>
                        <rect
                          x={-pillWidth / 2}
                          y={-11}
                          width={pillWidth}
                          height={22}
                          rx={6}
                          fill={pillBg}
                          stroke={isSelected ? '#ffffff' : stroke}
                          strokeWidth={isSelected ? 1.8 : 1.1}
                        />
                        <text
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill="#f8fafc"
                          fontSize="10.5"
                          fontWeight="700"
                          fontFamily="var(--gp-font-mono)"
                        >
                          {weightText}
                        </text>
                      </g>
                    </g>
                  );
                })}

                {/* Graph Nodes */}
                {GRAPH_NODES.map((n) => {
                  const isCurrent = frame.currentNode === n.id;
                  const isVisited = frame.visitedTrail.includes(n.id);
                  const isOnPlan = frame.plannedPathNodes.includes(n.id);
                  const dVal = distByNode.get(n.id);

                  const fill = isCurrent
                    ? frame.tag === 'BACKTRACK'
                      ? '#d97706'
                      : '#0284c7'
                    : n.role === 'target'
                    ? '#047857'
                    : n.role === 'origin'
                    ? '#0369a1'
                    : isOnPlan
                    ? '#0f172a'
                    : '#111827';

                  const stroke = isCurrent
                    ? '#ffffff'
                    : n.role === 'target'
                    ? '#34d399'
                    : n.role === 'origin'
                    ? '#38bdf8'
                    : isOnPlan
                    ? '#34d399'
                    : isVisited
                    ? '#94a3b8'
                    : '#475569';

                  return (
                    <g key={n.id} transform={`translate(${n.x}, ${n.y})`}>
                      {isCurrent && (
                        <circle
                          r={34}
                          fill="none"
                          stroke={frame.tag === 'BACKTRACK' ? '#fbbf24' : '#38bdf8'}
                          strokeWidth={2.5}
                          opacity={0.75}
                          strokeDasharray="5 4"
                        />
                      )}
                      <circle r={24} fill={fill} stroke={stroke} strokeWidth={isCurrent ? 3 : 2} />
                      <text
                        textAnchor="middle"
                        dominantBaseline="central"
                        fill="#ffffff"
                        fontSize="15"
                        fontWeight="800"
                        fontFamily="var(--gp-font-display)"
                      >
                        {n.id}
                      </text>

                      {/* Dijkstra distance badge below/above node */}
                      <g transform={`translate(0, ${n.y < 180 ? -36 : 36})`}>
                        <rect
                          x={-28}
                          y={-10}
                          width={56}
                          height={20}
                          rx={5}
                          fill="rgba(15, 23, 42, 0.92)"
                          stroke={isOnPlan ? '#34d399' : '#334155'}
                          strokeWidth={1}
                        />
                        <text
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill={dVal !== undefined && Number.isFinite(dVal) ? '#e2e8f0' : '#f87171'}
                          fontSize="10"
                          fontWeight="700"
                          fontFamily="var(--gp-font-mono)"
                        >
                          {dVal === undefined ? '—' : Number.isFinite(dVal) ? `d=${dVal}` : 'd=∞'}
                        </text>
                      </g>

                      {isCurrent && (
                        <g transform="translate(0, -48)">
                          <rect x={-26} y={-9} width={52} height={18} rx={9} fill={frame.tag === 'BACKTRACK' ? '#f59e0b' : '#38bdf8'} />
                          <text
                            textAnchor="middle"
                            dominantBaseline="central"
                            fill="#090d14"
                            fontSize="9.5"
                            fontWeight="800"
                          >
                            AV HERE
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}
              </svg>
            </div>

            {/* Crisp Visual Legend */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px]" style={{ color: 'var(--gp-text-secondary)' }}>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-1 rounded bg-emerald-400 inline-block" /> Chosen Path
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-1 rounded bg-sky-400 inline-block" /> Hop-1 Live
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-1 rounded bg-teal-400 inline-block" /> Hop-2 Live
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 border-t-2 border-dashed border-purple-400 inline-block" /> ML Forecast (&gt;2-hop)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-1 rounded bg-amber-400 inline-block" /> Backtrack Return / Stale→ML
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-1 rounded bg-pink-400 inline-block" /> Suppressed (∞ Ban)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-1 rounded bg-red-500 inline-block" /> Spiked / Closed (∞)
              </span>
            </div>

            {/* Interactive Edge Fault Injector */}
            {selectedEdgeEval && (
              <div
                className="rounded-lg border gp-divider p-3 flex flex-wrap items-center justify-between gap-2.5"
                style={{ backgroundColor: 'var(--gp-bg-canvas)' }}
              >
                <div className="text-xs gp-tabular">
                  <span className="font-bold" style={{ color: 'var(--gp-text-primary)' }}>
                    Selected Edge: {selectedEdgeEval.edge.id}
                  </span>
                  <span className="ml-2" style={{ color: 'var(--gp-text-secondary)' }}>
                    Live: {selectedEdgeEval.edge.liveWeight} · ML: {selectedEdgeEval.edge.mlWeight} · Active:{' '}
                    <strong style={{ color: sourceBadgeStyle(selectedEdgeEval.source).color }}>
                      {Number.isFinite(selectedEdgeEval.cost) ? `${selectedEdgeEval.cost}` : '∞'} ({sourceBadgeStyle(selectedEdgeEval.source).label})
                    </strong>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => mutateSelectedEdge({ liveWeight: selectedEdgeEval.edge.mlWeight + 180, closed: false, stale: false })}
                    className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-red-500/15 text-red-400 border border-red-500/35 cursor-pointer"
                  >
                    +180 Spike
                  </button>
                  <button
                    type="button"
                    onClick={() => mutateSelectedEdge({ stale: !selectedEdgeEval.edge.stale })}
                    className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/35 cursor-pointer"
                  >
                    {selectedEdgeEval.edge.stale ? 'Unmark Stale' : 'Mark Stale'}
                  </button>
                  <button
                    type="button"
                    onClick={() => mutateSelectedEdge({ closed: !selectedEdgeEval.edge.closed })}
                    className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-rose-500/15 text-rose-300 border border-rose-500/35 cursor-pointer"
                  >
                    {selectedEdgeEval.edge.closed ? 'Reopen Edge' : 'Close (∞)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => mutateSelectedEdge(null)}
                    className="px-2.5 py-1 rounded-md text-[11px] font-medium border gp-divider cursor-pointer"
                    style={{ color: 'var(--gp-text-secondary)' }}
                  >
                    Restore
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Right: Step-by-Step Algorithmic Dissection */}
          <aside className="lg:col-span-5 flex flex-col gap-4">
            {/* Card 1: Current Step Decision & Backtracking Proof */}
            <div
              className="rounded-xl border gp-divider p-4 space-y-3"
              style={{ backgroundColor: 'var(--gp-bg-surface)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {frame.tag === 'BACKTRACK' ? (
                    <CornerUpLeft className="w-4 h-4 text-amber-400" />
                  ) : frame.tag === 'ARRIVED' ? (
                    <Sparkles className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Zap className="w-4 h-4 text-sky-400" />
                  )}
                  <h2 className="text-sm font-bold" style={{ color: 'var(--gp-text-primary)' }}>
                    Step {frame.stepIndex + 1}/{frames.length}: {frame.title}
                  </h2>
                </div>
                <span className="text-xs font-bold gp-tabular text-emerald-400">
                  Cost = {frame.elapsedSec}
                </span>
              </div>

              <p className="text-xs leading-relaxed" style={{ color: 'var(--gp-text-secondary)' }}>
                {frame.explanation}
              </p>

              {/* Trail + Active Memory Chips */}
              <div className="flex flex-wrap items-center gap-2 text-[11px] pt-1 gp-tabular">
                <span className="px-2 py-1 rounded-md border gp-divider" style={{ color: 'var(--gp-text-primary)' }}>
                  Trail: <strong>{frame.visitedTrail.join(' → ')}</strong>
                </span>
                <span
                  className="px-2 py-1 rounded-md border inline-flex items-center gap-1"
                  style={{
                    borderColor: frame.suppressedEdgeIds.length > 0 ? 'rgba(244, 114, 182, 0.5)' : 'var(--gp-border)',
                    backgroundColor: frame.suppressedEdgeIds.length > 0 ? 'rgba(244, 114, 182, 0.12)' : 'transparent',
                    color: frame.suppressedEdgeIds.length > 0 ? '#f472b6' : 'var(--gp-text-secondary)',
                  }}
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  Memory: {frame.suppressedEdgeIds.length > 0 ? `${frame.suppressedEdgeIds.join(', ')} = ∞` : 'Empty'}
                </span>
              </div>

              {/* Adaptive Controlled Backtracking Inequality Proof Box */}
              {frame.backtrackEval && (
                <div
                  className="rounded-lg border p-3 space-y-2 text-xs gp-tabular"
                  style={{
                    backgroundColor: frame.backtrackEval.triggered
                      ? 'rgba(120, 53, 15, 0.28)'
                      : 'var(--gp-bg-canvas)',
                    borderColor: frame.backtrackEval.triggered
                      ? 'rgba(251, 191, 36, 0.5)'
                      : 'var(--gp-border)',
                  }}
                >
                  <div className="flex items-center justify-between font-bold">
                    <span className={frame.backtrackEval.triggered ? 'text-amber-300' : 'text-sky-400'}>
                      Controlled Backtracking Check at {frame.currentNode}
                    </span>
                    <span
                      className="px-2 py-0.5 rounded text-[10px]"
                      style={{
                        backgroundColor: frame.backtrackEval.triggered
                          ? 'rgba(251, 191, 36, 0.22)'
                          : 'rgba(56, 189, 248, 0.16)',
                        color: frame.backtrackEval.triggered ? '#fde68a' : '#7dd3fc',
                      }}
                    >
                      {frame.backtrackEval.triggered ? 'TRIGGERED (B → A)' : 'STAY FORWARD'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="p-2 rounded border gp-divider">
                      <div className="text-[10px] text-slate-400">Continue Forward Cost</div>
                      <div className="font-bold text-sm text-rose-400">
                        {Number.isFinite(frame.backtrackEval.continueEta)
                          ? `${frame.backtrackEval.continueEta}`
                          : '∞ (Blocked)'}
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">
                        {frame.backtrackEval.continuePath.join(' → ') || 'No path'}
                      </div>
                    </div>

                    <div className="p-2 rounded border gp-divider">
                      <div className="text-[10px] text-slate-400">Backtrack Return Cost</div>
                      <div className="font-bold text-sm text-emerald-400">
                        {Number.isFinite(frame.backtrackEval.returnEta)
                          ? `${frame.backtrackEval.returnEta}`
                          : '∞'}
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">
                        {frame.backtrackEval.returnPath.join(' → ') || 'No bypass'}
                      </div>
                    </div>
                  </div>

                  <div className="text-[11px] flex items-center justify-between pt-1 border-t gp-divider">
                    <span style={{ color: 'var(--gp-text-secondary)' }}>
                      Saving:{' '}
                      <strong className="text-white">
                        {Number.isFinite(frame.backtrackEval.savingSec)
                          ? `${frame.backtrackEval.savingSec}`
                          : '∞'}
                      </strong>
                    </span>
                    <ArrowRight className="w-3 h-3 text-slate-500" />
                    <span style={{ color: 'var(--gp-text-secondary)' }}>
                      Threshold: <strong className="text-amber-300">{frame.backtrackEval.thresholdSec}</strong>
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Card 2: Exact Dijkstra Distance & Parent Table */}
            <div
              className="rounded-xl border gp-divider p-4 space-y-2.5"
              style={{ backgroundColor: 'var(--gp-bg-surface)' }}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--gp-text-primary)' }}>
                  Dijkstra Shortest-Path Table from {frame.currentNode}
                </h3>
                <span className="text-[11px]" style={{ color: 'var(--gp-text-secondary)' }}>
                  Click any edge on graph to inject faults
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs gp-tabular border-collapse">
                  <thead>
                    <tr className="border-b gp-divider text-left text-[11px]" style={{ color: 'var(--gp-text-secondary)' }}>
                      <th className="py-1.5 pr-2">Node</th>
                      <th className="py-1.5 px-2">dist[v]</th>
                      <th className="py-1.5 px-2">Parent</th>
                      <th className="py-1.5 pl-2">Cost Source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {frame.dijkstraTable.map((row) => {
                      const badge = row.viaSource ? sourceBadgeStyle(row.viaSource) : null;
                      return (
                        <tr
                          key={row.nodeId}
                          className="border-b gp-divider last:border-b-0"
                          style={{
                            backgroundColor: row.onWinningPath ? 'rgba(16, 185, 129, 0.08)' : 'transparent',
                          }}
                        >
                          <td className="py-1.5 pr-2 font-bold" style={{ color: 'var(--gp-text-primary)' }}>
                            {row.nodeId}
                            {row.nodeId === frame.currentNode && (
                              <span className="ml-1.5 text-[10px] text-sky-400">(curr)</span>
                            )}
                          </td>
                          <td
                            className="py-1.5 px-2 font-semibold"
                            style={{ color: Number.isFinite(row.dist) ? '#34d399' : '#f87171' }}
                          >
                            {Number.isFinite(row.dist) ? `${row.dist}` : '∞'}
                          </td>
                          <td className="py-1.5 px-2" style={{ color: 'var(--gp-text-secondary)' }}>
                            {row.parent ?? '—'}
                          </td>
                          <td className="py-1.5 pl-2">
                            {badge ? (
                              <span
                                className="px-1.5 py-0.5 rounded text-[10px] font-semibold"
                                style={{ backgroundColor: badge.bg, color: badge.color }}
                              >
                                {badge.label}
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-500">Origin</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
};
