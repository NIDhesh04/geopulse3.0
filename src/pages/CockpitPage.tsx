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
    playSpeed,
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

  const lastSpokenKeyRef = useRef<string>('');
  const lastSpokenAtRef = useRef<number>(0);

  const routeSteps = useMemo(() => {
    if (!snapshot?.latestDecision) return [];
    return snapshot.latestDecision.dijkstraSteps.filter((st) => st.onWinningPath);
  }, [snapshot?.latestDecision]);

  // Smart Web Speech API guidance:
  // 1. Priority-based (urgent events interrupt; normal turns never cut off active speech + 4.5s cooldown)
  // 2. Suppresses routine "continue straight" spam on dense OSM blocks
  // 3. Lookahead aggregation: announces the next REAL turn (LEFT/RIGHT/U_TURN) with summed distance
  // 4. Short phrasing + events-only mode at 4x playback speed
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (!voiceEnabled) {
      window.speechSynthesis.cancel();
      lastSpokenKeyRef.current = '';
      return;
    }
    if (!snapshot) return;

    const dec = snapshot.latestDecision;
    let cue = '';
    let cueKey = '';
    let isUrgent = false;

    // 1. High-priority status & algorithm events (allowed to interrupt)
    if (snapshot.status === 'COMPLETED') {
      cue = `Arrived at ${snapshot.destinationLabel}.`;
      cueKey = `COMPLETED|${snapshot.runId}`;
      isUrgent = true;
    } else if (snapshot.status === 'STOPPED_BLOCKED') {
      cue = 'Vehicle halted. No legal route ahead.';
      cueKey = `BLOCKED|${snapshot.runId}|${dec?.stepNumber ?? 0}`;
      isUrgent = true;
    } else if (dec?.backtrackCheck?.decision === 'RETURN_TO_PREVIOUS') {
      cue = `Backtracking to ${dec.backtrackCheck.previousJunctionName} to bypass congestion.`;
      cueKey = `BACKTRACK|${dec.stepNumber}`;
      isUrgent = true;
    } else if (
      dec &&
      (dec.decisionTag === 'SWITCH_BRANCH' ||
        dec.decisionTag === 'PREDICTIVE_REROUTE' ||
        dec.decisionTag === 'REROUTE') &&
      dec.selectedRoadName
    ) {
      cue = `Rerouting via ${dec.selectedRoadName}.`;
      cueKey = `REROUTE|${dec.stepNumber}|${dec.selectedRoadId}`;
      isUrgent = true;
    } else if (playSpeed < 4 && routeSteps.length > 0) {
      // 2. Normal-priority lookahead: find the NEXT actual turn (skip routine STRAIGHT segments)
      const roadLenMap = new Map(snapshot.roads.map((r) => [r.id, r.lengthMeters]));
      let distAhead = 0;
      let nextTurnStep: (typeof routeSteps)[number] | null = null;

      for (const st of routeSteps) {
        if (st.maneuver === 'LEFT' || st.maneuver === 'RIGHT' || st.maneuver === 'U_TURN') {
          nextTurnStep = st;
          break;
        }
        distAhead += roadLenMap.get(st.chosenEdgeId) ?? 0;
      }

      if (nextTurnStep) {
        const roundedDist = Math.round(distAhead / 10) * 10;
        const turnVerb =
          nextTurnStep.maneuver === 'LEFT'
            ? 'Turn left'
            : nextTurnStep.maneuver === 'RIGHT'
            ? 'Turn right'
            : 'Make a U-turn';
        const roadName = nextTurnStep.chosenRoadName;
        cue =
          roundedDist < 60
            ? `${turnVerb} onto ${roadName}.`
            : `In ${roundedDist} meters, ${turnVerb.toLowerCase()} onto ${roadName}.`;
        cueKey = `TURN|${nextTurnStep.chosenEdgeId}|${nextTurnStep.maneuver}`;
      }
    }

    if (!cue || cueKey === lastSpokenKeyRef.current) return;

    const now = Date.now();
    const synth = window.speechSynthesis;

    // Never cut off ongoing speech for normal turns; enforce 4.5s cooldown
    if (!isUrgent) {
      if (synth.speaking || now - lastSpokenAtRef.current < 4500) {
        return;
      }
    } else {
      synth.cancel();
    }

    lastSpokenKeyRef.current = cueKey;
    lastSpokenAtRef.current = now;
    const utter = new SpeechSynthesisUtterance(cue);
    utter.rate = 1.08;
    utter.lang = 'en-IN';
    synth.speak(utter);
  }, [
    voiceEnabled,
    playSpeed,
    snapshot?.runId,
    snapshot?.status,
    snapshot?.destinationLabel,
    snapshot?.latestDecision?.stepNumber,
    snapshot?.latestDecision?.decisionTag,
    routeSteps,
  ]);

  if (!snapshot) {
    return (
      <div
        className="h-[100dvh] flex items-center justify-center"
        style={{ backgroundColor: 'var(--gp-bg-canvas)', color: 'var(--gp-text-secondary)' }}
      >
        Loading 3D Autonomous Vehicle Cockpit…
      </div>
    );
  }

  const dec = snapshot.latestDecision;
  const bt = dec?.backtrackCheck ?? null;

  return (
    <div className="relative h-[100dvh] w-screen overflow-hidden" style={{ backgroundColor: 'var(--gp-bg-canvas)' }}>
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
      <div className="pointer-events-none absolute top-2.5 left-2.5 right-2.5 sm:top-4 sm:left-4 sm:right-4 z-20 flex flex-col items-center gap-1.5 sm:gap-2.5">
        <div className="w-full max-w-2xl flex items-center justify-between gap-2 pointer-events-auto">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 shadow-lg cursor-pointer shrink-0"
            style={{
              backgroundColor: 'rgba(9, 13, 20, 0.88)',
              border: '1px solid rgba(148, 163, 184, 0.25)',
              color: '#f8fafc',
              backdropFilter: 'blur(10px)',
            }}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Inspector</span>
          </button>

          <div
            className="px-2.5 sm:px-3 py-1.5 rounded-lg text-[11px] sm:text-xs font-medium gp-tabular shadow-lg truncate min-w-0"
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
            className="pointer-events-auto w-full max-w-2xl px-3 sm:px-4 py-1.5 sm:py-2 rounded-xl shadow-lg text-[11px] sm:text-xs flex items-center justify-between gap-2 sm:gap-3"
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
            <span className="text-[10px] sm:text-[11px] gp-tabular whitespace-nowrap shrink-0 text-sky-300">
              {dec.twoHopWindow.liveFreshCount} live · {dec.mlSegmentCountOnRoute} ML
            </span>
          </div>
        )}
      </div>

      {/* Right-Edge Cockpit Action Rail (Desktop / Tablet) */}
      {!hudMinimal && (
        <div className="hidden sm:flex absolute right-4 top-1/2 -translate-y-1/2 z-20 flex-col gap-2">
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

      {/* Bottom Mobile Action Bar + Collapsible Route Steps & Live/ML Cost Drawer */}
      <div className="pointer-events-none absolute bottom-2.5 left-2.5 right-2.5 sm:bottom-4 sm:left-4 sm:right-4 z-20 flex flex-col items-center gap-2">
        {/* Compact Horizontal Action Bar for Mobile (< sm) */}
        {!hudMinimal && (
          <div
            className="sm:hidden pointer-events-auto w-full max-w-2xl px-2 py-1.5 rounded-xl shadow-xl flex items-center justify-between gap-1"
            style={{
              backgroundColor: 'rgba(9, 13, 20, 0.9)',
              border: '1px solid rgba(148, 163, 184, 0.24)',
              backdropFilter: 'blur(10px)',
            }}
          >
            <button
              type="button"
              onClick={togglePlay}
              disabled={snapshot.status === 'COMPLETED' || snapshot.status === 'STOPPED_BLOCKED'}
              className="w-9 h-9 rounded-lg flex items-center justify-center cursor-pointer disabled:opacity-50"
              style={{
                backgroundColor: isPlaying ? '#0284c7' : 'rgba(255, 255, 255, 0.06)',
                color: '#ffffff',
              }}
              aria-label={isPlaying ? 'Pause simulation' : 'Play simulation'}
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => void stepToNextJunction()}
              disabled={snapshot.status === 'COMPLETED' || snapshot.status === 'STOPPED_BLOCKED'}
              className="w-9 h-9 rounded-lg flex items-center justify-center cursor-pointer disabled:opacity-50"
              style={{
                backgroundColor: 'rgba(56, 189, 248, 0.14)',
                color: '#38bdf8',
              }}
              aria-label="Step to next junction"
            >
              <SkipForward className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                setOverviewMode(false);
                setRecenterTrigger((c) => c + 1);
              }}
              className="w-9 h-9 rounded-lg flex items-center justify-center cursor-pointer"
              style={{ backgroundColor: 'rgba(255, 255, 255, 0.06)', color: '#f8fafc' }}
              aria-label="Recenter on AV"
            >
              <Crosshair className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setHeadingUp((v) => !v)}
              className="w-9 h-9 rounded-lg flex items-center justify-center cursor-pointer"
              style={{
                backgroundColor: headingUp ? '#0284c7' : 'rgba(255, 255, 255, 0.06)',
                color: '#ffffff',
              }}
              aria-label="Toggle heading up"
            >
              <Compass className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setOverviewMode((v) => !v)}
              className="w-9 h-9 rounded-lg flex items-center justify-center cursor-pointer"
              style={{
                backgroundColor: overviewMode ? '#0284c7' : 'rgba(255, 255, 255, 0.06)',
                color: '#ffffff',
              }}
              aria-label="Toggle route overview"
            >
              <MapIcon className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setVoiceEnabled((v) => !v)}
              className="w-9 h-9 rounded-lg flex items-center justify-center cursor-pointer"
              style={{
                backgroundColor: 'rgba(255, 255, 255, 0.06)',
                color: voiceEnabled ? '#34d399' : '#94a3b8',
              }}
              aria-label="Toggle audio cues"
            >
              {voiceEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => void resetScenario()}
              className="w-9 h-9 rounded-lg flex items-center justify-center cursor-pointer"
              style={{ backgroundColor: 'rgba(255, 255, 255, 0.06)', color: '#f8fafc' }}
              aria-label="Reset scenario"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
        )}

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
            className="w-full px-3 sm:px-4 py-2.5 sm:py-3 flex items-center justify-between gap-2 sm:gap-4 cursor-pointer"
          >
            <div className="flex items-center gap-3 sm:gap-4 gp-tabular text-left min-w-0 flex-1">
              <div className="min-w-0">
                <p className="text-[10px] sm:text-[11px] text-slate-400">Target T</p>
                <p className="text-xs sm:text-sm font-semibold truncate">{snapshot.destinationLabel}</p>
              </div>
              <div className="border-l border-slate-700 pl-3 sm:pl-4 shrink-0">
                <p className="text-[10px] sm:text-[11px] text-slate-400">Elapsed / ETA</p>
                <p className="text-xs sm:text-sm font-bold text-emerald-400 whitespace-nowrap">
                  {snapshot.summary.actualElapsedSec}s · {snapshot.vehicle.etaSec}s
                </p>
              </div>
              <div className="hidden sm:block border-l border-slate-700 pl-4 shrink-0">
                <p className="text-[11px] text-slate-400">Replans / Reversals</p>
                <p className="text-sm font-semibold">
                  {snapshot.summary.replanCount} · {snapshot.summary.reversalCount}
                </p>
              </div>
            </div>

            <div className="inline-flex items-center gap-1 text-[11px] sm:text-xs text-slate-300 shrink-0">
              <span className="hidden sm:inline">{drawerOpen ? 'Hide Hops' : `Upcoming Hops (${routeSteps.length})`}</span>
              <span className="sm:hidden">{drawerOpen ? 'Hide' : `Hops (${routeSteps.length})`}</span>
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
