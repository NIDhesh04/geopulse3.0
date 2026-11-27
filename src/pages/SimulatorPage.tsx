import React, { useEffect, useMemo, useState } from 'react';
import {
  FastForward,
  Layers,
  Microscope,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  StepForward,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { TopNavBar } from '../components/layout/TopNavBar';
import { DEFAULT_AV_MAP_LAYERS, GeoPulseMap, type AvMapLayerOptions } from '../components/map/GeoPulseMap';
import { AvNavigationHud } from '../components/vehicle/AvNavigationHud';
import { AlgorithmInspector } from '../components/inspector/AlgorithmInspector';
import { DecisionDissectionDrawer } from '../components/inspector/DecisionDissectionDrawer';
import { ThemeSegmentedControl } from '../components/ui/Primitives';
import type { JunctionNode, RoadSegment } from '../types/domain';

export const SimulatorPage: React.FC = () => {
  const {
    snapshot,
    theme,
    setTheme,
    simLoading,
    simError,
    isPlaying,
    playSpeed,
    setPlaySpeed,
    togglePlay,
    step1s,
    stepToNextJunction,
    resetScenario,
    createRun,
  } = useApp();

  const [layers, setLayers] = useState<AvMapLayerOptions>(DEFAULT_AV_MAP_LAYERS);
  const [showLayerMenu, setShowLayerMenu] = useState(false);
  const [selectedRoadId, setSelectedRoadId] = useState<string | null>(null);
  const [selectedJunctionId, setSelectedJunctionId] = useState<string | null>(null);
  const [followVehicle, setFollowVehicle] = useState(false);

  // Detailed Per-Node Decision Dissection Mode
  const [dissectionOpen, setDissectionOpen] = useState(false);
  const [dissectionStep, setDissectionStep] = useState<number | undefined>(undefined);

  // Custom Source (S) & Target (T) Picker State (hydrated dynamically from active run)
  const [pickMode, setPickMode] = useState<'none' | 'origin' | 'destination'>('none');
  const [customOriginId, setCustomOriginId] = useState<string>('');
  const [customDestId, setCustomDestId] = useState<string>('');

  useEffect(() => {
    if (snapshot) {
      setCustomOriginId(snapshot.originJunctionId);
      setCustomDestId(snapshot.destinationJunctionId);
    }
  }, [snapshot?.runId, snapshot?.originJunctionId, snapshot?.destinationJunctionId]);

  const selectedRoad = useMemo<RoadSegment | null>(
    () => snapshot?.roads.find((r) => r.id === selectedRoadId) ?? null,
    [snapshot?.roads, selectedRoadId]
  );

  const selectedJunction = useMemo<JunctionNode | null>(
    () => snapshot?.junctions.find((j) => j.id === selectedJunctionId) ?? null,
    [snapshot?.junctions, selectedJunctionId]
  );

  const toggleLayer = (key: keyof AvMapLayerOptions) => {
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleMapSelectJunction = (j: JunctionNode) => {
    if (pickMode === 'origin') {
      setCustomOriginId(j.id);
      setPickMode('none');
      if (j.id !== customDestId) {
        void createRun({
          scenarioId: 'custom_route',
          customOriginJunctionId: j.id,
          customDestinationJunctionId: customDestId,
        });
      }
      return;
    }
    if (pickMode === 'destination') {
      setCustomDestId(j.id);
      setPickMode('none');
      if (j.id !== customOriginId) {
        void createRun({
          scenarioId: 'custom_route',
          customOriginJunctionId: customOriginId,
          customDestinationJunctionId: j.id,
        });
      }
      return;
    }
    setSelectedJunctionId(j.id);
    setSelectedRoadId(null);
  };

  const handleRunCustomRoute = () => {
    if (!customOriginId || !customDestId || customOriginId === customDestId) return;
    setPickMode('none');
    setSelectedRoadId(null);
    setSelectedJunctionId(null);
    void createRun({
      scenarioId: 'custom_route',
      customOriginJunctionId: customOriginId,
      customDestinationJunctionId: customDestId,
    });
  };

  return (
    <div className="h-screen flex flex-col overflow-hidden" style={{ backgroundColor: 'var(--gp-bg-canvas)' }}>
      <TopNavBar />

      {/* Compact Simulation Playback, Dissection Mode & Layer Control Bar */}
      <div
        className="px-4 py-2 border-b gp-divider flex flex-wrap items-center justify-between gap-3 shrink-0"
        style={{ backgroundColor: 'var(--gp-bg-surface)' }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={togglePlay}
            disabled={!snapshot || snapshot.status === 'COMPLETED' || snapshot.status === 'STOPPED_BLOCKED'}
            className="gp-btn-primary px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 min-h-[34px] disabled:opacity-50"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{isPlaying ? 'Pause' : 'Play'}</span>
          </button>

          <button
            type="button"
            onClick={() => void step1s()}
            disabled={!snapshot || snapshot.status === 'COMPLETED' || snapshot.status === 'STOPPED_BLOCKED'}
            className="gp-btn-secondary px-2.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 min-h-[34px] disabled:opacity-50"
            title="Advance simulation by 1 second (Shortcut: S)"
          >
            <StepForward className="w-3.5 h-3.5" />
            <span>Step 1s</span>
          </button>

          <button
            type="button"
            onClick={() => void stepToNextJunction()}
            disabled={!snapshot || snapshot.status === 'COMPLETED' || snapshot.status === 'STOPPED_BLOCKED'}
            className="gp-btn-secondary px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 min-h-[34px] disabled:opacity-50"
            style={{ borderColor: 'var(--gp-accent)', color: 'var(--gp-accent)' }}
            title="Jump directly to next junction arrival and replan (Shortcut: N)"
          >
            <SkipForward className="w-3.5 h-3.5" />
            <span>Step to Next Junction</span>
          </button>

          <button
            type="button"
            disabled={!snapshot || (snapshot.decisionHistory?.length ?? 0) === 0}
            onClick={() => {
              setDissectionStep(undefined);
              setDissectionOpen(true);
            }}
            className="gp-btn-secondary px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 min-h-[34px] disabled:opacity-50"
            title="Open complete mathematical dissection for every visited node"
          >
            <Microscope className="w-3.5 h-3.5" style={{ color: 'var(--gp-success)' }} />
            <span>Detailed Dissection ({snapshot?.decisionHistory?.length ?? 0})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setSelectedRoadId(null);
              setSelectedJunctionId(null);
              setPickMode('none');
              void resetScenario();
            }}
            className="gp-btn-secondary px-2.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 min-h-[34px]"
            title="Reset current scenario"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>

          <div
            className="inline-flex items-center rounded-lg p-0.5 ml-1"
            style={{ backgroundColor: 'var(--gp-bg-canvas)', border: '1px solid var(--gp-border-default)' }}
          >
            {[1, 2, 4].map((spd) => (
              <button
                key={spd}
                type="button"
                onClick={() => setPlaySpeed(spd)}
                className="px-2 py-1 rounded text-[11px] font-semibold gp-tabular cursor-pointer"
                style={
                  playSpeed === spd
                    ? { backgroundColor: 'var(--gp-accent)', color: 'var(--gp-text-inverse)' }
                    : { color: 'var(--gp-text-secondary)' }
                }
              >
                {spd}x
              </button>
            ))}
          </div>
        </div>

        {/* Live KPI Strip + Layer Menu + Theme */}
        <div className="flex flex-wrap items-center gap-3">
          {snapshot && (
            <div
              className="hidden 2xl:flex items-center gap-2 text-xs gp-tabular"
              style={{ color: 'var(--gp-text-secondary)' }}
            >
              <span>
                Elapsed <strong style={{ color: 'var(--gp-text-primary)' }}>{snapshot.summary.actualElapsedSec}s</strong>
              </span>
              <span aria-hidden="true" style={{ color: 'var(--gp-text-muted)' }}>·</span>
              <span>
                Decision{' '}
                <strong style={{ color: 'var(--gp-accent)' }}>
                  {snapshot.latestDecision?.decisionTag.replace(/_/g, ' ') ?? 'INIT'}
                </strong>
              </span>
              <span aria-hidden="true" style={{ color: 'var(--gp-text-muted)' }}>·</span>
              <span>
                Reversals{' '}
                <strong style={{ color: snapshot.summary.reversalCount > 0 ? 'var(--gp-warning)' : 'var(--gp-text-primary)' }}>
                  {snapshot.summary.reversalCount}
                </strong>
              </span>
            </div>
          )}

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowLayerMenu((v) => !v)}
              className="gp-btn-secondary px-2.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 min-h-[34px]"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Map Layers</span>
            </button>
            {showLayerMenu && (
              <div
                className="absolute right-0 mt-1.5 w-52 p-2.5 rounded-xl shadow-xl z-40 space-y-1.5 text-xs"
                style={{
                  backgroundColor: 'var(--gp-bg-surface)',
                  border: '1px solid var(--gp-border-default)',
                  color: 'var(--gp-text-primary)',
                }}
              >
                {(
                  [
                    { key: 'showTwoHopWindow', label: '2-Hop Live Window' },
                    { key: 'showCongestion', label: 'Road Congestion Tint' },
                    { key: 'showAltRoute', label: 'Alt / Bypass Comparison' },
                    { key: 'showFlowParticles', label: 'Live Traffic Particles' },
                    { key: 'showBuildings3D', label: '3D City Buildings' },
                  ] as { key: keyof AvMapLayerOptions; label: string }[]
                ).map((item) => (
                  <label key={item.key} className="flex items-center gap-2 py-1 px-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={layers[item.key]}
                      onChange={() => toggleLayer(item.key)}
                    />
                    <span>{item.label}</span>
                  </label>
                ))}
                <label className="flex items-center gap-2 py-1 px-1 pt-1.5 border-t gp-divider cursor-pointer">
                  <input
                    type="checkbox"
                    checked={followVehicle}
                    onChange={(e) => setFollowVehicle(e.target.checked)}
                  />
                  <span>Follow AV Camera</span>
                </label>
              </div>
            )}
          </div>

          <ThemeSegmentedControl value={theme} onChange={setTheme} compact />
        </div>
      </div>

      {/* Main Split Workspace: Dominant 3D Map (Left ~64%) + Step-by-Step Inspector (Right ~36%) */}
      <main className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        <div className="relative flex-1 lg:w-[64%] min-h-[360px] h-full">
          {simLoading && !snapshot ? (
            <div className="w-full h-full flex items-center justify-center">
              <div className="text-center space-y-2">
                <FastForward className="w-6 h-6 mx-auto animate-pulse" style={{ color: 'var(--gp-accent)' }} />
                <p className="text-sm font-medium" style={{ color: 'var(--gp-text-secondary)' }}>
                  Initializing Jaipur 3D AV Routing Simulator…
                </p>
              </div>
            </div>
          ) : simError && !snapshot ? (
            <div className="w-full h-full flex items-center justify-center p-6">
              <p className="text-sm" style={{ color: 'var(--gp-danger)' }}>
                {simError}
              </p>
            </div>
          ) : snapshot ? (
            <>
              <GeoPulseMap
                snapshot={snapshot}
                theme={theme}
                layers={layers}
                selectedRoadId={selectedRoadId}
                selectedJunctionId={selectedJunctionId}
                onSelectRoad={(r) => {
                  setSelectedRoadId(r.id);
                  setSelectedJunctionId(null);
                }}
                onSelectJunction={handleMapSelectJunction}
                followVehicle={followVehicle}
              />

              {/* Interactive Map-Pick Hint Banner */}
              {pickMode !== 'none' && (
                <div
                  className="absolute bottom-14 left-1/2 -translate-x-1/2 z-20 px-4 py-2 rounded-lg text-xs font-semibold shadow-xl"
                  style={{
                    backgroundColor: pickMode === 'origin' ? '#0284c7' : '#059669',
                    color: '#ffffff',
                  }}
                >
                  Click any junction circle on the Jaipur map to set {pickMode === 'origin' ? 'Origin Node (S)' : 'Target Node (T)'}
                </div>
              )}

              {/* Floating Driver/AV Navigation HUD at Top-Center of Map */}
              <div className="pointer-events-none absolute top-3 left-3 right-3 z-10">
                <AvNavigationHud snapshot={snapshot} compact />
              </div>
            </>
          ) : null}
        </div>

        <div className="w-full lg:w-[36%] lg:min-w-[380px] lg:max-w-[500px] h-[46vh] lg:h-full overflow-hidden">
          <AlgorithmInspector
            selectedRoad={selectedRoad}
            selectedJunction={selectedJunction}
            onClearSelection={() => {
              setSelectedRoadId(null);
              setSelectedJunctionId(null);
            }}
            onSelectRoadById={(rid) => {
              setSelectedRoadId(rid);
              setSelectedJunctionId(null);
            }}
            onOpenDissection={(stepNum) => {
              setDissectionStep(stepNum);
              setDissectionOpen(true);
            }}
            pickMode={pickMode}
            onSetPickMode={setPickMode}
            customOriginId={customOriginId}
            customDestId={customDestId}
            onCustomOriginChange={setCustomOriginId}
            onCustomDestChange={setCustomDestId}
            onRunCustomRoute={handleRunCustomRoute}
          />
        </div>
      </main>

      {/* Full Detailed Node-by-Node Dissection Mode Drawer */}
      {snapshot && (
        <DecisionDissectionDrawer
          snapshot={snapshot}
          open={dissectionOpen}
          initialStepNumber={dissectionStep}
          onClose={() => setDissectionOpen(false)}
        />
      )}
    </div>
  );
};
