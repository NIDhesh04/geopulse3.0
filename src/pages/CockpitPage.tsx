import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Compass,
  CornerUpLeft,
  Crosshair,
  Map as MapIcon,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { GeoPulseMap } from '../components/map/GeoPulseMap';
import { AvNavigationHud } from '../components/vehicle/AvNavigationHud';
import { formatCostSourceLabel } from '../components/ui/Primitives';

export const CockpitPage: React.FC = () => {
  const {
    snapshot,
    theme,
    navigate,
    isPlaying,
    togglePlay,
    stepToNextJunction,
    resetScenario,
  } = useApp();

  const [headingUp, setHeadingUp] = useState(true);
  const [overviewMode, setOverviewMode] = useState(false);
  const [hudMinimal, setHudMinimal] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [recenterTrigger, setRecenterTrigger] = useState(0);
  const lastSpokenCueRef = useRef<string>('');

  // Speak live navigation maneuvers, backtracking alerts, and status changes via Web Speech API
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (!voiceEnabled) {
      window.speechSynthesis.cancel();
      return;
    }
    if (!snapshot) return;

    const veh = snapshot.vehicle;
    const dec = snapshot.latestDecision;
    let cue = '';
    if (snapshot.status === 'COMPLETED') {
      cue = `Arrived at ${snapshot.destinationLabel}.`;
    } else if (snapshot.status === 'STOPPED_BLOCKED') {
      cue = `Vehicle halted. No legal route available ahead.`;
    } else if (dec?.backtrackCheck?.decision === 'RETURN_TO_PREVIOUS') {
      cue = `Backtracking initiated. Returning to ${dec.backtrackCheck.previousJunctionName} to bypass congestion.`;
    } else if (veh.nextManeuver?.streetName) {
      const action =
        veh.nextManeuver.type === 'LEFT'
          ? 'Turn left onto'
          : veh.nextManeuver.type === 'RIGHT'
          ? 'Turn right onto'
          : veh.nextManeuver.type === 'U_TURN'
          ? 'Make a legal U-turn onto'
          : 'Continue straight on';
      cue = `In ${veh.nextManeuver.distanceMeters} meters, ${action} ${veh.nextManeuver.streetName}.`;
    }

    if (cue && cue !== lastSpokenCueRef.current) {
      lastSpokenCueRef.current = cue;
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(cue);
      utter.rate = 1.05;
      utter.lang = 'en-IN';
      window.speechSynthesis.speak(utter);
    }
  }, [
    voiceEnabled,
    snapshot?.status,
    snapshot?.latestDecision?.stepNumber,
    snapshot?.vehicle.nextManeuver.type,
    snapshot?.vehicle.nextManeuver.streetName,
    snapshot?.destinationLabel,
  ]);

  const routeSteps = useMemo(() => {
    if (!snapshot?.latestDecision) return [];
    return snapshot.latestDecision.dijkstraSteps.filter((st) => st.onWinningPath);
  }, [snapshot?.latestDecision]);

  if (!snapshot) {
    return (
      <div
        className="h-screen flex items-center justify-center"
        style={{ backgroundColor: 'var(--gp-bg-canvas)', color: 'var(--gp-text-secondary)' }}
      >
        Loading 3D Autonomous Vehicle Cockpit…
      </div>
    );
  }

  const dec = snapshot.latestDecision;
  const bt = dec?.backtrackCheck ?? null;

  return (
    <div className="relative h-screen w-screen overflow-hidden" style={{ backgroundColor: 'var(--gp-bg-canvas)' }}>
      {/* Full-Bleed 3D Heading-Up Navigation Map */}
      <GeoPulseMap
        snapshot={snapshot}
        theme={theme}
        cockpitMode
        followVehicle={!overviewMode}
        headingUp={headingUp}
        overviewMode={overviewMode}
        recenterTrigger={recenterTrigger}
        hideControls
        className="w-full h-full"
      />

      {/* Top Navigation HUD + Compact Back Button */}
      <div className="pointer-events-none absolute top-4 left-4 right-4 z-20 flex flex-col items-center gap-2.5">
        <div className="w-full max-w-2xl flex items-center justify-between gap-2 pointer-events-auto">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 shadow-lg cursor-pointer"
            style={{
              backgroundColor: 'rgba(9, 13, 20, 0.88)',
              border: '1px solid rgba(148, 163, 184, 0.25)',
              color: '#f8fafc',
              backdropFilter: 'blur(10px)',
            }}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Inspector View</span>
          </button>

          <div
            className="px-3 py-1.5 rounded-lg text-xs font-medium gp-tabular shadow-lg"
            style={{
              backgroundColor: 'rgba(9, 13, 20, 0.88)',
              border: '1px solid rgba(148, 163, 184, 0.25)',
              color: '#e2e8f0',
              backdropFilter: 'blur(10px)',
            }}
          >
            {snapshot.vehicle.callsign} · {snapshot.clockStr} · {snapshot.config.season}
          </div>
        </div>

        <AvNavigationHud
          snapshot={snapshot}
          hudMinimal={hudMinimal}
          onToggleHudMinimal={() => setHudMinimal((v) => !v)}
        />

        {/* Compact Algorithm Decision Callout when Backtracking or Replanning */}
        {!hudMinimal && dec && (
          <div
            className="pointer-events-auto w-full max-w-2xl px-4 py-2 rounded-xl shadow-lg text-xs flex items-center justify-between gap-3"
            style={{
              backgroundColor:
                bt?.decision === 'RETURN_TO_PREVIOUS'
                  ? 'rgba(120, 53, 15, 0.92)'
                  : 'rgba(9, 13, 20, 0.86)',
              border:
                bt?.decision === 'RETURN_TO_PREVIOUS'
                  ? '1px solid rgba(251, 191, 36, 0.55)'
                  : '1px solid rgba(148, 163, 184, 0.22)',
              color: '#f1f5f9',
              backdropFilter: 'blur(10px)',
            }}
          >
            <div className="flex items-center gap-2 min-w-0">
              {bt?.decision === 'RETURN_TO_PREVIOUS' && (
                <CornerUpLeft className="w-4 h-4 shrink-0 text-amber-300" />
              )}
              <p className="truncate">{dec.summaryOneLine}</p>
            </div>
            <span className="text-[11px] gp-tabular whitespace-nowrap shrink-0 text-sky-300">
              {dec.twoHopWindow.liveFreshCount} live · {dec.mlSegmentCountOnRoute} ML
            </span>
          </div>
        )}
      </div>

      {/* Right-Edge Cockpit Action Rail */}
      {!hudMinimal && (
        <div className="absolute right-4 top-1/2 -translate-y-1/2 z-20 flex flex-col gap-2">
          <button
            type="button"
            onClick={togglePlay}
            disabled={snapshot.status === 'COMPLETED' || snapshot.status === 'STOPPED_BLOCKED'}
            className="w-11 h-11 rounded-xl flex items-center justify-center shadow-lg cursor-pointer disabled:opacity-50"
            style={{
              backgroundColor: isPlaying ? '#0284c7' : 'rgba(9, 13, 20, 0.9)',
              border: '1px solid rgba(148, 163, 184, 0.28)',
              color: '#ffffff',
            }}
            title={isPlaying ? 'Pause' : 'Play'}
            aria-label={isPlaying ? 'Pause simulation' : 'Play simulation'}
          >
            {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5" />}
          </button>

          <button
            type="button"
            onClick={() => void stepToNextJunction()}
            disabled={snapshot.status === 'COMPLETED' || snapshot.status === 'STOPPED_BLOCKED'}
            className="w-11 h-11 rounded-xl flex items-center justify-center shadow-lg cursor-pointer disabled:opacity-50"
            style={{
              backgroundColor: 'rgba(9, 13, 20, 0.9)',
              border: '1px solid rgba(56, 189, 248, 0.5)',
              color: '#38bdf8',
            }}
            title="Step to Next Junction"
            aria-label="Step to next junction"
          >
            <SkipForward className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => {
              setOverviewMode(false);
              setRecenterTrigger((c) => c + 1);
            }}
            className="w-11 h-11 rounded-xl flex items-center justify-center shadow-lg cursor-pointer"
            style={{
              backgroundColor: 'rgba(9, 13, 20, 0.9)',
              border: '1px solid rgba(148, 163, 184, 0.28)',
              color: '#f8fafc',
            }}
            title="Recenter on AV"
            aria-label="Recenter on AV"
          >
            <Crosshair className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => setHeadingUp((v) => !v)}
            className="w-11 h-11 rounded-xl flex items-center justify-center shadow-lg cursor-pointer"
            style={{
              backgroundColor: headingUp ? '#0284c7' : 'rgba(9, 13, 20, 0.9)',
              border: '1px solid rgba(148, 163, 184, 0.28)',
              color: '#ffffff',
            }}
            title={headingUp ? 'Heading-Up Chase' : 'North-Up'}
            aria-label="Toggle heading up"
          >
            <Compass className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => setOverviewMode((v) => !v)}
            className="w-11 h-11 rounded-xl flex items-center justify-center shadow-lg cursor-pointer"
            style={{
              backgroundColor: overviewMode ? '#0284c7' : 'rgba(9, 13, 20, 0.9)',
              border: '1px solid rgba(148, 163, 184, 0.28)',
              color: '#ffffff',
            }}
            title="Route Overview"
            aria-label="Toggle route overview"
          >
            <MapIcon className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => setVoiceEnabled((v) => !v)}
            className="w-11 h-11 rounded-xl flex items-center justify-center shadow-lg cursor-pointer"
            style={{
              backgroundColor: 'rgba(9, 13, 20, 0.9)',
              border: '1px solid rgba(148, 163, 184, 0.28)',
              color: voiceEnabled ? '#34d399' : '#94a3b8',
            }}
            title="Toggle Audio Cues"
            aria-label="Toggle audio cues"
          >
            {voiceEnabled ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
          </button>

          <button
            type="button"
            onClick={() => void resetScenario()}
            className="w-11 h-11 rounded-xl flex items-center justify-center shadow-lg cursor-pointer"
            style={{
              backgroundColor: 'rgba(9, 13, 20, 0.9)',
              border: '1px solid rgba(148, 163, 184, 0.28)',
              color: '#f8fafc',
            }}
            title="Reset Scenario"
            aria-label="Reset scenario"
          >
            <RotateCcw className="w-5 h-5" />
          </button>
        </div>
      )}

      {/* Bottom Collapsible Route Steps & Live/ML Cost Drawer */}
      <div className="pointer-events-none absolute bottom-4 left-4 right-4 z-20 flex justify-center">
        <div
          className="pointer-events-auto w-full max-w-2xl rounded-xl overflow-hidden shadow-2xl"
          style={{
            backgroundColor: 'rgba(9, 13, 20, 0.92)',
            border: '1px solid rgba(148, 163, 184, 0.24)',
            color: '#f8fafc',
            backdropFilter: 'blur(12px)',
          }}
        >
          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            className="w-full px-4 py-3 flex items-center justify-between gap-4 cursor-pointer"
          >
            <div className="flex items-center gap-4 gp-tabular text-left">
              <div>
                <p className="text-[11px] text-slate-400">Target T</p>
                <p className="text-sm font-semibold">{snapshot.destinationLabel}</p>
              </div>
              <div className="border-l border-slate-700 pl-4">
                <p className="text-[11px] text-slate-400">Elapsed / Remaining</p>
                <p className="text-sm font-bold text-emerald-400">
                  {snapshot.summary.actualElapsedSec}s · {snapshot.vehicle.etaSec}s ETA
                </p>
              </div>
              <div className="hidden sm:block border-l border-slate-700 pl-4">
                <p className="text-[11px] text-slate-400">Replans / Reversals</p>
                <p className="text-sm font-semibold">
                  {snapshot.summary.replanCount} · {snapshot.summary.reversalCount}
                </p>
              </div>
            </div>

            <div className="inline-flex items-center gap-1 text-xs text-slate-300 shrink-0">
              <span>{drawerOpen ? 'Hide Hops' : `Upcoming Hops (${routeSteps.length})`}</span>
              {drawerOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
            </div>
          </button>

          {drawerOpen && (
            <div className="max-h-56 overflow-y-auto border-t border-slate-800 px-4 py-2.5 space-y-1.5">
              {routeSteps.length === 0 ? (
                <p className="text-xs text-slate-400 py-2">No active forward hops remaining.</p>
              ) : (
                routeSteps.map((st, idx) => {
                  const src = formatCostSourceLabel(st.roadSource);
                  return (
                    <div
                      key={`${st.chosenEdgeId}-${idx}`}
                      className="flex items-center justify-between gap-2 text-xs py-1.5 border-b border-slate-800/70 last:border-b-0 gp-tabular"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold truncate text-white">
                          {idx + 1}. {st.fromJunctionName} → {st.toJunctionName}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          <span style={{ color: src.color }}>{src.text}</span> · Wait {st.junctionWaitSec}s + Road {st.roadCostSec}s
                        </p>
                      </div>
                      <span className="font-bold text-emerald-400 shrink-0">t+{st.arrivalAtNextSec}s</span>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
