import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  CheckCircle2,
  Clock,
  CornerUpLeft,
  Cpu,
  Flame,
  MapPin,
  Microscope,
  Radio,
  RefreshCw,
  RotateCcw,
  Route,
  ShieldAlert,
  SlidersHorizontal,
  WifiOff,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { formatCostSourceLabel } from '../ui/Primitives';
import type {
  AvScenarioId,
  DayType,
  EdgeEvaluation,
  HopHorizonMode,
  JunctionNode,
  RoadSegment,
  Season,
  WeatherCondition,
} from '../../types/domain';

type InspectorTab = 'pipeline' | 'dijkstra' | 'events';
type EdgeFilter = 'route' | 'hop1' | 'hop2' | 'ml' | 'local' | 'stale';

interface AlgorithmInspectorProps {
  selectedRoad: RoadSegment | null;
  selectedJunction: JunctionNode | null;
  onClearSelection: () => void;
  onSelectRoadById: (roadId: string) => void;
  onOpenDissection: (stepNumber?: number) => void;
  pickMode: 'none' | 'origin' | 'destination';
  onSetPickMode: (mode: 'none' | 'origin' | 'destination') => void;
  customOriginId: string;
  customDestId: string;
  onCustomOriginChange: (id: string) => void;
  onCustomDestChange: (id: string) => void;
  onRunCustomRoute: () => void;
}

export const AlgorithmInspector: React.FC<AlgorithmInspectorProps> = ({
  selectedRoad,
  selectedJunction,
  onClearSelection,
  onSelectRoadById,
  onOpenDissection,
  pickMode,
  onSetPickMode,
  customOriginId,
  customDestId,
  onCustomOriginChange,
  onCustomDestChange,
  onRunCustomRoute,
}) => {
  const {
    scenarios,
    modelMeta,
    snapshot,
    events,
    createRun,
    updateConfig,
    injectRoadSpike,
    toggleRoadStale,
    closeRoad,
    restoreRoad,
    applyFaultPreset,
    syncTomTomLive,
  } = useApp();

  const [tab, setTab] = useState<InspectorTab>('pipeline');
  const [edgeFilter, setEdgeFilter] = useState<EdgeFilter>('route');
  const [showEnvControls, setShowEnvControls] = useState(false);
  const [showCustomPicker, setShowCustomPicker] = useState(false);
  const [tomtomSyncing, setTomtomSyncing] = useState(false);
  const [tomtomMsg, setTomtomMsg] = useState<string | null>(null);

  const currentScenario = useMemo(
    () => scenarios.find((s) => s.id === snapshot?.config.scenarioId) ?? scenarios[0],
    [scenarios, snapshot?.config.scenarioId]
  );

  const decision = snapshot?.latestDecision ?? null;

  const sortedJunctions = useMemo(() => {
    if (!snapshot) return [];
    return [...snapshot.junctions].sort((a, b) => a.name.localeCompare(b.name));
  }, [snapshot]);

  const roadMap = useMemo(
    () => new Map((snapshot?.roads ?? []).map((r) => [r.id, r])),
    [snapshot?.roads]
  );

  const filteredEdges = useMemo<EdgeEvaluation[]>(() => {
    const all = decision?.edgeEvaluations ?? [];
    switch (edgeFilter) {
      case 'route':
        return all.filter((e) => e.onSelectedRoute);
      case 'hop1':
        return all.filter((e) => e.hopDistance === 1);
      case 'hop2':
        return all.filter((e) => e.hopDistance === 2);
      case 'ml':
        return all.filter((e) => e.hopDistance === 3 && e.onSelectedRoute);
      case 'local':
        return all.filter((e) => roadMap.get(e.roadId)?.roadClass === 'local');
      case 'stale':
        return all.filter((e) => e.staleFallback || e.closed || e.suppressed);
    }
  }, [decision?.edgeEvaluations, edgeFilter, roadMap]);

  if (!snapshot) return null;

  const cfg = snapshot.config;
  const backtrack = decision?.backtrackCheck ?? snapshot.backtrackHistory[0] ?? null;

  const handleScenarioChange = (scenarioId: AvScenarioId) => {
    onClearSelection();
    onSetPickMode('none');
    if (scenarioId === 'custom_route') {
      setShowCustomPicker(true);
      const fallbackOrig = customOriginId || snapshot.originJunctionId || snapshot.junctions[0]?.id;
      const fallbackDest = customDestId || snapshot.destinationJunctionId || snapshot.junctions[snapshot.junctions.length - 1]?.id;
      void createRun({
        scenarioId: 'custom_route',
        customOriginJunctionId: fallbackOrig,
        customDestinationJunctionId: fallbackDest,
      });
    } else {
      void createRun({ scenarioId });
    }
  };

  return (
    <aside
      aria-label="GeoPulse Algorithm Step-by-Step Inspector"
      className="h-full flex flex-col border-l gp-divider overflow-hidden"
      style={{ backgroundColor: 'var(--gp-bg-surface)' }}
    >
      {/* Top Scenario, Custom S->T Picker & Policy Bar */}
      <div className="px-4 py-3 border-b gp-divider space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="av-scenario-select"
            className="text-xs font-semibold uppercase tracking-wide"
            style={{ color: 'var(--gp-text-muted)' }}
          >
            Scenario Matrix (1–6 + Custom)
          </label>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setShowCustomPicker((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-medium cursor-pointer hover:underline"
              style={{ color: showCustomPicker || cfg.scenarioId === 'custom_route' ? 'var(--gp-accent)' : 'var(--gp-text-secondary)' }}
            >
              <Route className="w-3.5 h-3.5" />
              <span>Pick S → T</span>
            </button>
            <button
              type="button"
              onClick={() => setShowEnvControls((v) => !v)}
              className="inline-flex items-center gap-1 text-xs font-medium cursor-pointer hover:underline"
              style={{ color: showEnvControls ? 'var(--gp-accent)' : 'var(--gp-text-secondary)' }}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Policy</span>
            </button>
          </div>
        </div>

        <select
          id="av-scenario-select"
          value={cfg.scenarioId}
          onChange={(e) => handleScenarioChange(e.target.value as AvScenarioId)}
          className="w-full px-3 py-2 rounded-lg text-xs font-semibold cursor-pointer"
          style={{
            backgroundColor: 'var(--gp-bg-canvas)',
            border: '1px solid var(--gp-border-default)',
            color: 'var(--gp-text-primary)',
          }}
        >
          {scenarios.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>

        {currentScenario && (
          <p className="text-xs leading-relaxed" style={{ color: 'var(--gp-text-secondary)' }}>
            {currentScenario.learningGoal}
          </p>
        )}

        {/* Custom Source (S) -> Target (T) Selector */}
        {(showCustomPicker || cfg.scenarioId === 'custom_route') && (
          <div
            className="p-2.5 rounded-lg border space-y-2 text-xs"
            style={{
              backgroundColor: 'var(--gp-bg-canvas)',
              borderColor: 'var(--gp-accent)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold" style={{ color: 'var(--gp-text-primary)' }}>
                Custom Source (S) → Target (T)
              </span>
              <span className="text-[10px]" style={{ color: 'var(--gp-text-muted)' }}>
                {snapshot.junctions.length} nodes (incl. local streets)
              </span>
            </div>

            <div className="grid grid-cols-1 gap-1.5 min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <select
                  aria-label="Select Source Node S"
                  value={customOriginId}
                  onChange={(e) => onCustomOriginChange(e.target.value)}
                  className="flex-1 min-w-0 w-full truncate px-2 py-1.5 rounded text-xs"
                  style={{
                    backgroundColor: 'var(--gp-bg-surface)',
                    border: '1px solid var(--gp-border-default)',
                    color: 'var(--gp-text-primary)',
                  }}
                >
                  {sortedJunctions.map((j) => (
                    <option key={j.id} value={j.id}>
                      S: {j.name} ({j.district})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => onSetPickMode(pickMode === 'origin' ? 'none' : 'origin')}
                  className="shrink-0 px-2.5 py-1.5 rounded text-[11px] font-medium whitespace-nowrap cursor-pointer inline-flex items-center gap-1"
                  style={{
                    backgroundColor: pickMode === 'origin' ? 'var(--gp-accent)' : 'var(--gp-bg-surface)',
                    color: pickMode === 'origin' ? 'var(--gp-text-inverse)' : 'var(--gp-text-secondary)',
                    border: '1px solid var(--gp-border-default)',
                  }}
                >
                  <MapPin className="w-3 h-3" />
                  {pickMode === 'origin' ? 'Click Map…' : 'Pick S'}
                </button>
              </div>

              <div className="flex items-center gap-1.5 min-w-0">
                <select
                  aria-label="Select Target Node T"
                  value={customDestId}
                  onChange={(e) => onCustomDestChange(e.target.value)}
                  className="flex-1 min-w-0 w-full truncate px-2 py-1.5 rounded text-xs"
                  style={{
                    backgroundColor: 'var(--gp-bg-surface)',
                    border: '1px solid var(--gp-border-default)',
                    color: 'var(--gp-text-primary)',
                  }}
                >
                  {sortedJunctions.map((j) => (
                    <option key={j.id} value={j.id}>
                      T: {j.name} ({j.district})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => onSetPickMode(pickMode === 'destination' ? 'none' : 'destination')}
                  className="shrink-0 px-2.5 py-1.5 rounded text-[11px] font-medium whitespace-nowrap cursor-pointer inline-flex items-center gap-1"
                  style={{
                    backgroundColor: pickMode === 'destination' ? 'var(--gp-success)' : 'var(--gp-bg-surface)',
                    color: pickMode === 'destination' ? 'var(--gp-text-inverse)' : 'var(--gp-text-secondary)',
                    border: '1px solid var(--gp-border-default)',
                  }}
                >
                  <MapPin className="w-3 h-3" />
                  {pickMode === 'destination' ? 'Click Map…' : 'Pick T'}
                </button>
              </div>
            </div>

            <button
              type="button"
              disabled={!customOriginId || !customDestId || customOriginId === customDestId}
              onClick={onRunCustomRoute}
              className="w-full gp-btn-primary py-1.5 rounded-lg text-xs font-semibold disabled:opacity-50"
            >
              Compute GeoPulse Route (S → T)
            </button>
          </div>
        )}

        {/* Inline Unboxed Run Context Metadata */}
        <div
          className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] gp-tabular"
          style={{ color: 'var(--gp-text-muted)' }}
        >
          <span className="font-semibold" style={{ color: 'var(--gp-text-primary)' }}>
            {snapshot.clockStr}
          </span>
          <span aria-hidden="true">·</span>
          <span className="capitalize">{cfg.season}</span>
          <span aria-hidden="true">·</span>
          <span>
            {cfg.hopHorizonMode === 'distance_macro_2hop'
              ? `2-Hop Macro (≥${cfg.minHopMeters}m)`
              : '2-Hop Strict Graph'}
          </span>
          <span aria-hidden="true">·</span>
          <span
            className="font-semibold"
            style={{ color: cfg.backtrackingEnabled ? 'var(--gp-success)' : 'var(--gp-warning)' }}
          >
            Backtrack {cfg.backtrackingEnabled ? `ON (max(C, ${cfg.backtrackHysteresisPct ?? 8}%))` : 'OFF'}
          </span>
        </div>

        {/* Collapsible Environment, 2-Hop Horizon & Policy Controls */}
        {showEnvControls && (
          <div
            className="pt-2.5 mt-2 border-t gp-divider space-y-2.5 text-xs"
            style={{ color: 'var(--gp-text-secondary)' }}
          >
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] mb-1" style={{ color: 'var(--gp-text-muted)' }}>
                  Season
                </label>
                <select
                  value={cfg.season}
                  onChange={(e) => void updateConfig({ season: e.target.value as Season })}
                  className="w-full px-2 py-1.5 rounded-md text-xs"
                  style={{
                    backgroundColor: 'var(--gp-bg-canvas)',
                    border: '1px solid var(--gp-border-default)',
                    color: 'var(--gp-text-primary)',
                  }}
                >
                  <option value="winter">Winter ({(modelMeta?.seasonMultipliers?.winter ?? 1.0).toFixed(2)}×)</option>
                  <option value="summer">Summer ({(modelMeta?.seasonMultipliers?.summer ?? 1.07).toFixed(2)}×)</option>
                  <option value="monsoon">Monsoon ({(modelMeta?.seasonMultipliers?.monsoon ?? 1.25).toFixed(2)}×)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] mb-1" style={{ color: 'var(--gp-text-muted)' }}>
                  Day of Week
                </label>
                <select
                  value={cfg.dayType}
                  onChange={(e) => void updateConfig({ dayType: e.target.value as DayType })}
                  className="w-full px-2 py-1.5 rounded-md text-xs"
                  style={{
                    backgroundColor: 'var(--gp-bg-canvas)',
                    border: '1px solid var(--gp-border-default)',
                    color: 'var(--gp-text-primary)',
                  }}
                >
                  <option value="monday">Monday</option>
                  <option value="tuesday">Tuesday</option>
                  <option value="wednesday">Wednesday</option>
                  <option value="thursday">Thursday</option>
                  <option value="friday">Friday</option>
                  <option value="saturday">Saturday</option>
                  <option value="sunday">Sunday</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] mb-1" style={{ color: 'var(--gp-text-muted)' }}>
                  Weather
                </label>
                <select
                  value={cfg.weather}
                  onChange={(e) => void updateConfig({ weather: e.target.value as WeatherCondition })}
                  className="w-full px-2 py-1.5 rounded-md text-xs"
                  style={{
                    backgroundColor: 'var(--gp-bg-canvas)',
                    border: '1px solid var(--gp-border-default)',
                    color: 'var(--gp-text-primary)',
                  }}
                >
                  <option value="clear">Clear</option>
                  <option value="rain">Rain</option>
                  <option value="heavy_monsoon">Heavy Monsoon</option>
                  <option value="scheduled_event">Scheduled Event</option>
                </select>
              </div>
            </div>

            {/* 2-Hop Horizon Mode Selector (Answers Graph Hops vs Distance/Macro-Junction Horizon) */}
            <div className="space-y-1.5 pt-1 border-t gp-divider">
              <label className="block text-[11px] font-medium" style={{ color: 'var(--gp-text-muted)' }}>
                Two-Hop Live Window Definition
              </label>
              <select
                value={cfg.hopHorizonMode ?? 'distance_macro_2hop'}
                onChange={(e) => void updateConfig({ hopHorizonMode: e.target.value as HopHorizonMode })}
                className="w-full px-2 py-1.5 rounded-md text-xs"
                style={{
                  backgroundColor: 'var(--gp-bg-canvas)',
                  border: '1px solid var(--gp-border-default)',
                  color: 'var(--gp-text-primary)',
                }}
              >
                <option value="distance_macro_2hop">Distance-Bounded Macro 2-Hop (Bridges short side-streets)</option>
                <option value="topological_2hop">Strict Topological 2-Hop (2 Directed Graph Edges)</option>
              </select>
              {(cfg.hopHorizonMode ?? 'distance_macro_2hop') === 'distance_macro_2hop' && (
                <div>
                  <div className="flex items-center justify-between text-[11px] mb-0.5">
                    <span style={{ color: 'var(--gp-text-muted)' }}>Min Physical Distance per Hop</span>
                    <span className="font-semibold gp-tabular" style={{ color: 'var(--gp-text-primary)' }}>
                      {cfg.minHopMeters ?? 800} m (~{(((cfg.minHopMeters ?? 800) * 2) / 1000).toFixed(1)} km 2-hop)
                    </span>
                  </div>
                  <input
                    type="range"
                    min={400}
                    max={1600}
                    step={100}
                    value={cfg.minHopMeters ?? 800}
                    onChange={(e) => void updateConfig({ minHopMeters: Number(e.target.value) })}
                    className="w-full"
                  />
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cfg.backtrackingEnabled}
                  onChange={(e) => void updateConfig({ backtrackingEnabled: e.target.checked })}
                />
                <span className="font-medium" style={{ color: 'var(--gp-text-primary)' }}>
                  Backtracking Recovery
                </span>
              </label>

              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={!cfg.freezeCostsAtDecisionTime}
                  onChange={(e) => void updateConfig({ freezeCostsAtDecisionTime: !e.target.checked })}
                />
                <span style={{ color: 'var(--gp-text-primary)' }}>FIFO Time-Dependent</span>
              </label>
            </div>

            <div>
              <div className="flex items-center justify-between text-[11px] mb-1">
                <span style={{ color: 'var(--gp-text-muted)' }}>Adaptive Hysteresis Margin (max(C, α·ETA))</span>
                <span className="font-semibold gp-tabular" style={{ color: 'var(--gp-text-primary)' }}>
                  {cfg.backtrackHysteresisPct ?? 8}%
                </span>
              </div>
              <input
                type="range"
                min={4}
                max={20}
                step={1}
                value={cfg.backtrackHysteresisPct ?? 8}
                onChange={(e) => void updateConfig({ backtrackHysteresisPct: Number(e.target.value) })}
                className="w-full"
              />
            </div>
          </div>
        )}
      </div>

      {/* Selected Road / Junction Quick Action Strip */}
      {(selectedRoad || selectedJunction) && (
        <div
          className="px-4 py-2.5 border-b gp-divider shrink-0 space-y-2"
          style={{ backgroundColor: 'var(--gp-bg-elevated)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] uppercase tracking-wide font-semibold" style={{ color: 'var(--gp-accent)' }}>
                {selectedRoad ? `Selected ${selectedRoad.roadClass} Road` : 'Selected Junction'}
              </p>
              <p className="text-xs font-semibold truncate" style={{ color: 'var(--gp-text-primary)' }}>
                {selectedRoad ? `${selectedRoad.name} (${selectedRoad.lengthMeters}m)` : `${selectedJunction?.name} (${selectedJunction?.district})`}
              </p>
            </div>
            <button
              type="button"
              onClick={onClearSelection}
              className="text-[11px] cursor-pointer hover:underline"
              style={{ color: 'var(--gp-text-muted)' }}
            >
              Clear
            </button>
          </div>

          {selectedRoad && (
            <>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] gp-tabular" style={{ color: 'var(--gp-text-secondary)' }}>
                <span>Live: {selectedRoad.currentCostSec}s</span>
                <span>·</span>
                <span>ML: {selectedRoad.mlPredictedSec}s</span>
                <span>·</span>
                <span>Age: {selectedRoad.edgeServerAgeSec}s {selectedRoad.edgeServerStale ? '(Stale)' : '(Fresh)'}</span>
                {selectedRoad.closed && (
                  <>
                    <span>·</span>
                    <span className="font-semibold" style={{ color: 'var(--gp-danger)' }}>CLOSED</span>
                  </>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void injectRoadSpike(selectedRoad.id, 180, 24)}
                  className="gp-btn-secondary px-2 py-1 rounded text-[11px] font-medium inline-flex items-center gap-1"
                >
                  <Flame className="w-3 h-3" style={{ color: 'var(--gp-warning)' }} />
                  Spike +180s
                </button>
                <button
                  type="button"
                  onClick={() => void toggleRoadStale(selectedRoad.id)}
                  className="gp-btn-secondary px-2 py-1 rounded text-[11px] font-medium inline-flex items-center gap-1"
                >
                  <WifiOff className="w-3 h-3" style={{ color: 'var(--gp-warning)' }} />
                  {selectedRoad.edgeServerStale ? 'Make Fresh' : 'Mark Stale'}
                </button>
                {selectedRoad.closed ? (
                  <button
                    type="button"
                    onClick={() => void restoreRoad(selectedRoad.id)}
                    className="gp-btn-secondary px-2 py-1 rounded text-[11px] font-medium inline-flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" style={{ color: 'var(--gp-success)' }} />
                    Restore
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void closeRoad(selectedRoad.id, 'Operator simulated closure')}
                    className="gp-btn-secondary px-2 py-1 rounded text-[11px] font-medium inline-flex items-center gap-1"
                  >
                    <Ban className="w-3 h-3" style={{ color: 'var(--gp-danger)' }} />
                    Close Road
                  </button>
                )}
              </div>
            </>
          )}

          {selectedJunction && !selectedRoad && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] gp-tabular" style={{ color: 'var(--gp-text-secondary)' }}>
              <span>Phase: {selectedJunction.phase} ({selectedJunction.phaseRemainingSec}s)</span>
              <span>·</span>
              <span>Queue NS/EW: {selectedJunction.queueNS}/{selectedJunction.queueEW}</span>
              <span>·</span>
              <span>Turnaround: {selectedJunction.turnaroundPermitted ? 'Permitted' : 'Prohibited'}</span>
            </div>
          )}
        </div>
      )}

      {/* Inspector Section Tabs */}
      <div
        role="tablist"
        aria-label="Algorithm inspection tabs"
        className="grid grid-cols-3 border-b gp-divider shrink-0 text-xs font-semibold"
        style={{ backgroundColor: 'var(--gp-bg-canvas)' }}
      >
        {(
          [
            { id: 'pipeline', label: 'Decision Pipeline' },
            { id: 'dijkstra', label: 'Dijkstra & Weights' },
            { id: 'events', label: 'Inject & Log' },
          ] as { id: InspectorTab; label: string }[]
        ).map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(item.id)}
              className="py-2.5 px-2 text-center transition-colors cursor-pointer border-b-2"
              style={{
                borderBottomColor: active ? 'var(--gp-accent)' : 'transparent',
                color: active ? 'var(--gp-text-primary)' : 'var(--gp-text-muted)',
                backgroundColor: active ? 'var(--gp-bg-surface)' : 'transparent',
              }}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Scrollable Inspector Body */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
        {tab === 'pipeline' && decision && (
          <>
            {/* One-Line Decision Summary + Direct Full Dissection Trigger */}
            <div
              className="p-3 rounded-lg text-xs leading-relaxed space-y-2"
              style={{
                backgroundColor: 'var(--gp-bg-elevated)',
                border: '1px solid var(--gp-border-default)',
                color: 'var(--gp-text-primary)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold uppercase tracking-wide" style={{ color: 'var(--gp-accent)' }}>
                  Step #{decision.stepNumber} · {decision.decisionTag.replace(/_/g, ' ')}
                </span>
                <span className="text-[11px] gp-tabular" style={{ color: 'var(--gp-text-muted)' }}>
                  t={decision.tick}s · {decision.dijkstraExpandedStates} states
                </span>
              </div>
              <p>{decision.summaryOneLine}</p>
              <button
                type="button"
                onClick={() => onOpenDissection(decision.stepNumber)}
                className="w-full gp-btn-secondary py-1.5 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                style={{ borderColor: 'var(--gp-accent)', color: 'var(--gp-accent)' }}
              >
                <Microscope className="w-3.5 h-3.5" />
                <span>Dissect All {snapshot.decisionHistory.length} Node Decision(s) in Detail</span>
              </button>
            </div>

            {/* Stage 1: Routing State (u, incoming) + Anti-Oscillation Suppressions */}
            <section className="space-y-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--gp-text-muted)' }}>
                1. Movement-Aware Routing State
              </h3>
              <div
                className="p-3 rounded-lg space-y-1.5 text-xs gp-tabular"
                style={{
                  backgroundColor: 'var(--gp-bg-canvas)',
                  border: '1px solid var(--gp-border-subtle)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span style={{ color: 'var(--gp-text-muted)' }}>Current Junction (u)</span>
                  <span className="font-semibold" style={{ color: 'var(--gp-text-primary)' }}>
                    {decision.atJunctionName}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span style={{ color: 'var(--gp-text-muted)' }}>Incoming Approach</span>
                  <span className="font-medium truncate max-w-[60%] text-right" style={{ color: 'var(--gp-text-secondary)' }}>
                    {decision.incomingRoadName ?? 'Trip Origin (S)'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span style={{ color: 'var(--gp-text-muted)' }}>Target Destination (T)</span>
                  <span className="font-semibold" style={{ color: 'var(--gp-success)' }}>
                    {decision.destinationLabel}
                  </span>
                </div>
                {snapshot.suppressedEdges.length > 0 && (
                  <div className="pt-2 mt-1.5 border-t gp-divider space-y-1">
                    <p className="text-[11px] font-semibold flex items-center gap-1" style={{ color: 'var(--gp-danger)' }}>
                      <ShieldAlert className="w-3.5 h-3.5" />
                      Suppression Memory (Anti-Oscillation)
                    </p>
                    {snapshot.suppressedEdges.map((sup) => (
                      <p key={sup.roadId} className="text-[11px]" style={{ color: 'var(--gp-text-secondary)' }}>
                        {sup.roadName} ({sup.roadId}) — {sup.reason}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* Stage 2: Frozen Two-Hop Live Observation Window */}
            <section className="space-y-1.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--gp-text-muted)' }}>
                  2. Frozen Live 2-Hop Window
                </h3>
                <span className="text-[11px] gp-tabular" style={{ color: 'var(--gp-text-muted)' }}>
                  Reach ~{(decision.twoHopWindow.maxLookaheadMeters / 1000).toFixed(2)} km
                </span>
              </div>
              <div
                className="p-3 rounded-lg space-y-2 text-xs"
                style={{
                  backgroundColor: 'var(--gp-bg-canvas)',
                  border: '1px solid var(--gp-border-subtle)',
                }}
              >
                <div className="grid grid-cols-4 gap-2 text-center gp-tabular">
                  <div>
                    <p className="text-[10px]" style={{ color: 'var(--gp-text-muted)' }}>Hop 1</p>
                    <p className="text-sm font-bold" style={{ color: 'var(--gp-success)' }}>
                      {decision.twoHopWindow.hop1RoadIds.length}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px]" style={{ color: 'var(--gp-text-muted)' }}>Hop 2</p>
                    <p className="text-sm font-bold" style={{ color: 'var(--gp-accent)' }}>
                      {decision.twoHopWindow.hop2RoadIds.length}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px]" style={{ color: 'var(--gp-text-muted)' }}>Stale → ML</p>
                    <p className="text-sm font-bold" style={{ color: 'var(--gp-warning)' }}>
                      {decision.twoHopWindow.staleFallbackCount}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px]" style={{ color: 'var(--gp-text-muted)' }}>Bridged St</p>
                    <p className="text-sm font-bold" style={{ color: 'var(--gp-text-primary)' }}>
                      {decision.twoHopWindow.bridgedLocalMicroHops}
                    </p>
                  </div>
                </div>
                <p className="text-[11px] leading-relaxed" style={{ color: 'var(--gp-text-secondary)' }}>
                  {decision.twoHopWindow.horizonMode === 'distance_macro_2hop'
                    ? `Distance-bounded macro 2-hop (≥${decision.twoHopWindow.minHopMeters}m/hop) bridges ${decision.twoHopWindow.bridgedLocalMicroHops} short local side-street junction(s) so tiny blocks don't shrink live visibility.`
                    : `Strict topological 2-hop covers exactly 2 directed graph edges ahead across all branches.`}{' '}
                  Beyond 2 hops, {decision.mlSegmentCountOnRoute} route edge(s) use seasonal ML at projected arrival time.
                </p>
              </div>
            </section>

            {/* Stage 3: Candidate Outgoing Edges Comparison */}
            <section className="space-y-1.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--gp-text-muted)' }}>
                  3. Outgoing Edge Cost & Selection
                </h3>
                <span className="text-[11px]" style={{ color: 'var(--gp-text-muted)' }}>
                  Wait + Road + Tail
                </span>
              </div>

              <div className="space-y-1.5">
                {decision.candidateBranches.map((br) => {
                  const srcMeta = formatCostSourceLabel(br.roadSource);
                  const rClass = roadMap.get(br.roadId)?.roadClass ?? 'arterial';
                  return (
                    <button
                      key={br.roadId}
                      type="button"
                      onClick={() => onSelectRoadById(br.roadId)}
                      className="w-full text-left p-2.5 rounded-lg transition-colors cursor-pointer"
                      style={{
                        backgroundColor: br.selected ? 'var(--gp-accent-soft)' : 'var(--gp-bg-canvas)',
                        border: br.selected
                          ? '1px solid var(--gp-accent)'
                          : '1px solid var(--gp-border-subtle)',
                        opacity: br.excluded ? 0.72 : 1,
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {br.selected ? (
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--gp-success)' }} />
                          ) : br.excluded ? (
                            <Ban className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--gp-danger)' }} />
                          ) : (
                            <ArrowRight className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--gp-text-muted)' }} />
                          )}
                          <span className="text-xs font-semibold truncate" style={{ color: 'var(--gp-text-primary)' }}>
                            {br.toJunctionName}
                          </span>
                          <span
                            className="text-[10px] uppercase shrink-0"
                            style={{ color: rClass === 'local' ? 'var(--gp-accent)' : 'var(--gp-text-muted)' }}
                          >
                            {rClass === 'local' ? 'Local St' : br.maneuver}
                          </span>
                        </div>
                        <span
                          className="text-xs font-bold gp-tabular shrink-0"
                          style={{
                            color: br.excluded
                              ? 'var(--gp-danger)'
                              : br.selected
                              ? 'var(--gp-success)'
                              : 'var(--gp-text-primary)',
                          }}
                        >
                          {br.excluded ? 'EXCLUDED' : `${br.totalEtaSec}s ETA`}
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] gp-tabular">
                        <span style={{ color: 'var(--gp-text-secondary)' }}>
                          {br.excluded
                            ? br.excludedReason
                            : `Wait ${br.junctionWaitSec}s + Road ${br.roadCostSec}s + Rest ${br.downstreamEtaSec}s`}
                        </span>
                        <span className="font-medium" style={{ color: srcMeta.color }}>
                          {srcMeta.text}
                        </span>
                      </div>

                      {!br.excluded && !br.selected && br.rejectedReason && (
                        <p className="mt-1 text-[11px]" style={{ color: 'var(--gp-text-muted)' }}>
                          {br.rejectedReason}
                        </p>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Stage 4: Backtracking Recovery Policy Evaluation */}
            <section className="space-y-1.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--gp-text-muted)' }}>
                  4. Backtracking Recovery Policy
                </h3>
                {backtrack && (
                  <span className="text-[11px] gp-tabular" style={{ color: 'var(--gp-text-muted)' }}>
                    At {backtrack.atJunctionName}
                  </span>
                )}
              </div>

              {backtrack ? (
                <div
                  className="p-3 rounded-lg space-y-2.5 text-xs"
                  style={{
                    backgroundColor:
                      backtrack.decision === 'RETURN_TO_PREVIOUS'
                        ? 'var(--gp-warning-soft)'
                        : backtrack.decision === 'NO_FEASIBLE_ROUTE'
                        ? 'var(--gp-danger-soft)'
                        : 'var(--gp-bg-canvas)',
                    border:
                      backtrack.decision === 'RETURN_TO_PREVIOUS'
                        ? '1px solid var(--gp-warning)'
                        : backtrack.decision === 'NO_FEASIBLE_ROUTE'
                        ? '1px solid var(--gp-danger)'
                        : '1px solid var(--gp-border-subtle)',
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 font-semibold" style={{ color: 'var(--gp-text-primary)' }}>
                      {backtrack.decision === 'RETURN_TO_PREVIOUS' ? (
                        <CornerUpLeft className="w-4 h-4 shrink-0" style={{ color: 'var(--gp-warning)' }} />
                      ) : backtrack.decision === 'NO_FEASIBLE_ROUTE' ? (
                        <AlertTriangle className="w-4 h-4 shrink-0" style={{ color: 'var(--gp-danger)' }} />
                      ) : (
                        <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: 'var(--gp-success)' }} />
                      )}
                      <span>
                        {backtrack.decision === 'RETURN_TO_PREVIOUS'
                          ? `Decision: Return ${backtrack.atJunctionName} → ${backtrack.previousJunctionName}`
                          : backtrack.decision === 'NO_FEASIBLE_ROUTE'
                          ? 'Decision: Stopped — No Feasible Route'
                          : 'Decision: Continue Forward from B'}
                      </span>
                    </div>
                  </div>

                  <p className="text-[11px]" style={{ color: 'var(--gp-text-secondary)' }}>
                    Trigger: {backtrack.triggerReason}
                  </p>

                  {/* Continue vs Return Math Table */}
                  <div
                    className="rounded-md overflow-hidden border gp-tabular"
                    style={{
                      backgroundColor: 'var(--gp-bg-surface)',
                      borderColor: 'var(--gp-border-subtle)',
                    }}
                  >
                    <table className="w-full text-[11px]">
                      <thead>
                        <tr className="border-b gp-divider" style={{ color: 'var(--gp-text-muted)' }}>
                          <th className="text-left px-2.5 py-1.5 font-medium">Option from B</th>
                          <th className="text-right px-2.5 py-1.5 font-medium">Breakdown</th>
                          <th className="text-right px-2.5 py-1.5 font-medium">Remaining</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr className="border-b gp-divider">
                          <td className="px-2.5 py-1.5 font-medium" style={{ color: 'var(--gp-text-primary)' }}>
                            Continue onward
                          </td>
                          <td className="px-2.5 py-1.5 text-right" style={{ color: 'var(--gp-text-secondary)' }}>
                            {backtrack.continueOption.feasible ? 'Best forward detour' : 'Blocked / infeasible'}
                          </td>
                          <td className="px-2.5 py-1.5 text-right font-bold" style={{ color: 'var(--gp-text-primary)' }}>
                            {backtrack.continueOption.feasible
                              ? `${backtrack.continueOption.totalRemainingEtaSec}s`
                              : '∞'}
                          </td>
                        </tr>
                        <tr>
                          <td className="px-2.5 py-1.5 font-medium" style={{ color: 'var(--gp-text-primary)' }}>
                            Return B → A + bypass
                          </td>
                          <td className="px-2.5 py-1.5 text-right" style={{ color: 'var(--gp-text-secondary)' }}>
                            {backtrack.returnOption.feasible
                              ? `${backtrack.returnOption.junctionWaitSec}w + ${backtrack.returnOption.returnRoadCostSec}r + ${backtrack.returnOption.downstreamRouteCostSec}b`
                              : 'Not permitted'}
                          </td>
                          <td
                            className="px-2.5 py-1.5 text-right font-bold"
                            style={{
                              color:
                                backtrack.decision === 'RETURN_TO_PREVIOUS'
                                  ? 'var(--gp-success)'
                                  : 'var(--gp-text-primary)',
                            }}
                          >
                            {backtrack.returnOption.feasible
                              ? `${backtrack.returnOption.totalRemainingEtaSec}s`
                              : '∞'}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  <div className="flex items-center justify-between text-[11px] gp-tabular">
                    <span style={{ color: 'var(--gp-text-secondary)' }}>
                      Net Saving:{' '}
                      <strong style={{ color: backtrack.netSavingSec > 0 ? 'var(--gp-success)' : 'var(--gp-text-primary)' }}>
                        {backtrack.netSavingSec >= 0 ? `+${backtrack.netSavingSec}s` : `${backtrack.netSavingSec}s`}
                      </strong>
                    </span>
                    <span style={{ color: 'var(--gp-text-muted)' }}>
                      Min Threshold: {backtrack.minSavingThresholdSec}s
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed" style={{ color: 'var(--gp-text-secondary)' }}>
                    {backtrack.decisionSummary}
                  </p>
                </div>
              ) : (
                <div
                  className="p-3 rounded-lg text-xs"
                  style={{
                    backgroundColor: 'var(--gp-bg-canvas)',
                    border: '1px solid var(--gp-border-subtle)',
                    color: 'var(--gp-text-secondary)',
                  }}
                >
                  No recovery check triggered yet. Click <strong>Step to Next Junction</strong> to advance and watch each node’s live calculation.
                </div>
              )}
            </section>
          </>
        )}

        {tab === 'dijkstra' && decision && (
          <>
            <div
              className="p-2.5 rounded-lg text-[11px] flex items-center justify-between gap-2"
              style={{
                backgroundColor: 'var(--gp-bg-canvas)',
                border: '1px solid var(--gp-border-subtle)',
                color: 'var(--gp-text-secondary)',
              }}
            >
              <span>
                <strong style={{ color: 'var(--gp-text-primary)' }}>Arrival(v)</strong> = Arrival(u) + Wait + Road(t_entry)
              </span>
              <span className="gp-tabular" style={{ color: 'var(--gp-accent)' }}>
                {cfg.freezeCostsAtDecisionTime ? 'Frozen Costs' : 'FIFO Projected'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'route', label: `Active Route (${decision.edgeEvaluations.filter((e) => e.onSelectedRoute).length})` },
                  { id: 'hop1', label: `Hop 1 (${decision.twoHopWindow.hop1RoadIds.length})` },
                  { id: 'hop2', label: `Hop 2 (${decision.twoHopWindow.hop2RoadIds.length})` },
                  { id: 'ml', label: 'ML >2 Hops' },
                  { id: 'local', label: 'Local Streets' },
                  { id: 'stale', label: 'Stale / Closed' },
                ] as { id: EdgeFilter; label: string }[]
              ).map((f) => {
                const active = edgeFilter === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setEdgeFilter(f.id)}
                    className="px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer"
                    style={{
                      backgroundColor: active ? 'var(--gp-accent)' : 'var(--gp-bg-canvas)',
                      color: active ? 'var(--gp-text-inverse)' : 'var(--gp-text-secondary)',
                      border: '1px solid var(--gp-border-default)',
                    }}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>

            <div
              className="rounded-lg border overflow-x-auto"
              style={{ borderColor: 'var(--gp-border-subtle)', backgroundColor: 'var(--gp-bg-canvas)' }}
            >
              <table className="w-full text-[11px] gp-tabular">
                <thead>
                  <tr className="border-b gp-divider" style={{ color: 'var(--gp-text-muted)' }}>
                    <th className="text-left px-2.5 py-2 font-medium">Segment</th>
                    <th className="text-left px-2 py-2 font-medium">Source</th>
                    <th className="text-right px-2 py-2 font-medium">Wait</th>
                    <th className="text-right px-2 py-2 font-medium">Road</th>
                    <th className="text-right px-2 py-2 font-medium">Δ ML</th>
                    <th className="text-right px-2.5 py-2 font-medium">Entry</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredEdges.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-4 text-center" style={{ color: 'var(--gp-text-muted)' }}>
                        No segments in this filter.
                      </td>
                    </tr>
                  ) : (
                    filteredEdges.slice(0, 45).map((ev) => {
                      const srcMeta = formatCostSourceLabel(ev.roadCostSource);
                      const rClass = roadMap.get(ev.roadId)?.roadClass;
                      return (
                        <tr
                          key={ev.roadId}
                          onClick={() => onSelectRoadById(ev.roadId)}
                          className="border-b gp-divider cursor-pointer hover:opacity-90"
                          style={{
                            backgroundColor: ev.onSelectedRoute ? 'var(--gp-accent-soft)' : 'transparent',
                          }}
                        >
                          <td className="px-2.5 py-2">
                            <p className="font-semibold truncate max-w-[130px]" style={{ color: 'var(--gp-text-primary)' }}>
                              {ev.fromJunctionName.split(' ')[0]} → {ev.toJunctionName.split(' ')[0]}
                            </p>
                            <p className="text-[10px]" style={{ color: 'var(--gp-text-muted)' }}>
                              H{ev.hopDistance === 3 ? '>2' : ev.hopDistance} · {rClass === 'local' ? 'Local' : ev.roadName.slice(0, 14)}
                            </p>
                          </td>
                          <td className="px-2 py-2 font-medium whitespace-nowrap" style={{ color: srcMeta.color }}>
                            {srcMeta.text}
                          </td>
                          <td className="px-2 py-2 text-right" style={{ color: 'var(--gp-text-secondary)' }}>
                            {ev.closed ? '—' : `${ev.effectiveWaitSec}s`}
                          </td>
                          <td className="px-2 py-2 text-right font-semibold" style={{ color: 'var(--gp-text-primary)' }}>
                            {ev.closed ? '∞' : `${ev.effectiveRoadCostSec}s`}
                          </td>
                          <td
                            className="px-2 py-2 text-right"
                            style={{
                              color:
                                ev.deltaVsMlSec >= 30
                                  ? 'var(--gp-danger)'
                                  : ev.deltaVsMlSec > 5
                                  ? 'var(--gp-warning)'
                                  : 'var(--gp-text-muted)',
                            }}
                          >
                            {ev.closed ? '—' : `${ev.deltaVsMlSec >= 0 ? '+' : ''}${ev.deltaVsMlSec}s`}
                          </td>
                          <td className="px-2.5 py-2 text-right" style={{ color: 'var(--gp-text-muted)' }}>
                            {ev.projectedEntryClock.slice(0, 5)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <section className="space-y-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--gp-text-muted)' }}>
                Winning Path Arrival Accumulation
              </h3>
              <div className="space-y-1">
                {decision.dijkstraSteps
                  .filter((st) => st.onWinningPath)
                  .map((st, idx) => {
                    const srcMeta = formatCostSourceLabel(st.roadSource);
                    const rClass = roadMap.get(st.chosenEdgeId)?.roadClass;
                    return (
                      <div
                        key={`${st.chosenEdgeId}-${idx}`}
                        className="px-2.5 py-2 rounded-lg text-[11px] gp-tabular flex items-center justify-between gap-2"
                        style={{
                          backgroundColor: 'var(--gp-bg-canvas)',
                          border: '1px solid var(--gp-border-subtle)',
                        }}
                      >
                        <div className="min-w-0">
                          <p className="font-semibold truncate" style={{ color: 'var(--gp-text-primary)' }}>
                            {idx + 1}. {st.fromJunctionName} → {st.toJunctionName}
                            {rClass === 'local' ? ' (Local St)' : ''}
                          </p>
                          <p style={{ color: 'var(--gp-text-muted)' }}>
                            <span style={{ color: srcMeta.color }}>{srcMeta.text}</span> · {st.maneuver} · Wait {st.junctionWaitSec}s + Road {st.roadCostSec}s
                          </p>
                        </div>
                        <span className="font-bold shrink-0" style={{ color: 'var(--gp-success)' }}>
                          t+{st.arrivalAtNextSec}s
                        </span>
                      </div>
                    );
                  })}
              </div>
            </section>
          </>
        )}

        {tab === 'events' && (
          <>
            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--gp-text-muted)' }}>
                Live Traffic & Edge-Server Fault Presets
              </h3>
              <p className="text-[11px]" style={{ color: 'var(--gp-text-secondary)' }}>
                Inject faults ahead of the AV or click any major road / local street on the 3D map to test replanning and backtracking live.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void applyFaultPreset('SPIKE_AHEAD')}
                  className="gp-btn-secondary px-2.5 py-2 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5"
                >
                  <Flame className="w-3.5 h-3.5" style={{ color: 'var(--gp-danger)' }} />
                  Spike Queue Ahead
                </button>
                <button
                  type="button"
                  onClick={() => void applyFaultPreset('BRIEF_RED_LIGHT')}
                  className="gp-btn-secondary px-2.5 py-2 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5"
                >
                  <Clock className="w-3.5 h-3.5" style={{ color: 'var(--gp-warning)' }} />
                  Brief Red Light
                </button>
                <button
                  type="button"
                  onClick={() => void applyFaultPreset('STALE_HOP1')}
                  className="gp-btn-secondary px-2.5 py-2 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5"
                >
                  <Radio className="w-3.5 h-3.5" style={{ color: 'var(--gp-warning)' }} />
                  Make Hop-1 Stale
                </button>
                <button
                  type="button"
                  onClick={() => void applyFaultPreset('BLOCK_ONWARD')}
                  className="gp-btn-secondary px-2.5 py-2 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5"
                >
                  <Ban className="w-3.5 h-3.5" style={{ color: 'var(--gp-danger)' }} />
                  Close Onward Exits
                </button>
              </div>
              <button
                type="button"
                onClick={() => void applyFaultPreset('CLEAR_ALL')}
                className="w-full gp-btn-secondary px-2.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" style={{ color: 'var(--gp-success)' }} />
                Clear Congestion & Re-Evaluate Memory
              </button>

              {/* Live TomTom 2-Hop Real-World Traffic Sync */}
              <div
                className="pt-2 mt-2 border-t gp-divider space-y-1.5"
              >
                <button
                  type="button"
                  disabled={tomtomSyncing}
                  onClick={async () => {
                    setTomtomSyncing(true);
                    setTomtomMsg(null);
                    try {
                      const res = await syncTomTomLive();
                      setTomtomMsg(`Synced ${res.applied} Jaipur roads (${res.fromApi} live TomTom API, ${res.fromCache} cached).`);
                    } catch (err) {
                      setTomtomMsg(err instanceof Error ? err.message : 'TomTom sync failed');
                    } finally {
                      setTomtomSyncing(false);
                    }
                  }}
                  className="w-full gp-btn-primary px-2.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Radio className="w-3.5 h-3.5" />
                  <span>{tomtomSyncing ? 'Syncing Live TomTom…' : 'Sync Live TomTom 2-Hop Traffic'}</span>
                </button>
                {tomtomMsg && (
                  <p className="text-[11px] leading-snug" style={{ color: 'var(--gp-text-secondary)' }}>
                    {tomtomMsg}
                  </p>
                )}
              </div>
            </section>

            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--gp-text-muted)' }}>
                  Execution Trace ({events.length})
                </h3>
                <Cpu className="w-3.5 h-3.5" style={{ color: 'var(--gp-text-muted)' }} />
              </div>
              <div className="space-y-1.5">
                {[...events].reverse().slice(0, 45).map((ev) => {
                  const color =
                    ev.severity === 'critical'
                      ? 'var(--gp-danger)'
                      : ev.severity === 'warning'
                      ? 'var(--gp-warning)'
                      : ev.severity === 'success'
                      ? 'var(--gp-success)'
                      : 'var(--gp-accent)';
                  return (
                    <div
                      key={ev.seq}
                      className="p-2.5 rounded-lg text-[11px] space-y-0.5"
                      style={{
                        backgroundColor: 'var(--gp-bg-canvas)',
                        border: '1px solid var(--gp-border-subtle)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2 gp-tabular">
                        <span className="font-semibold" style={{ color }}>
                          {ev.type.replace(/_/g, ' ')}
                        </span>
                        <span style={{ color: 'var(--gp-text-muted)' }}>
                          t={ev.tick}s · {ev.clockStr}
                        </span>
                      </div>
                      <p style={{ color: 'var(--gp-text-secondary)' }}>{ev.summary}</p>
                    </div>
                  );
                })}
              </div>
            </section>
          </>
        )}
      </div>
    </aside>
  );
};
