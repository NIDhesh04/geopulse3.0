import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Ban,
  CheckCircle2,
  CornerUpLeft,
  Microscope,
  ShieldAlert,
  X,
} from 'lucide-react';
import { formatCostSourceLabel } from '../ui/Primitives';
import type { AvRunSnapshot, DecisionTag, RoutingDecisionTrace } from '../../types/domain';

interface DecisionDissectionDrawerProps {
  snapshot: AvRunSnapshot;
  open: boolean;
  onClose: () => void;
  initialStepNumber?: number;
}

function decisionTagColor(tag: DecisionTag): string {
  switch (tag) {
    case 'BACKTRACK':
      return 'var(--gp-warning)';
    case 'NO_ROUTE':
      return 'var(--gp-danger)';
    case 'SWITCH_BRANCH':
    case 'REROUTE':
      return 'var(--gp-accent)';
    case 'PREDICTIVE_REROUTE':
      return '#a78bfa';
    case 'MEMORY_REEVALUATION':
      return 'var(--gp-success)';
    case 'STAY':
    default:
      return 'var(--gp-success)';
  }
}

function metricToneColor(tone?: 'neutral' | 'live' | 'ml' | 'warning' | 'danger' | 'success'): string {
  switch (tone) {
    case 'live':
    case 'success':
      return 'var(--gp-success)';
    case 'ml':
      return 'var(--gp-accent)';
    case 'warning':
      return 'var(--gp-warning)';
    case 'danger':
      return 'var(--gp-danger)';
    default:
      return 'var(--gp-text-primary)';
  }
}

export const DecisionDissectionDrawer: React.FC<DecisionDissectionDrawerProps> = ({
  snapshot,
  open,
  onClose,
  initialStepNumber,
}) => {
  const history = snapshot.decisionHistory ?? [];
  const [selectedStep, setSelectedStep] = useState<number>(() => {
    if (initialStepNumber) return initialStepNumber;
    return history[history.length - 1]?.stepNumber ?? 1;
  });

  useEffect(() => {
    if (!open) return;
    if (initialStepNumber) {
      setSelectedStep(initialStepNumber);
    } else if (history.length > 0) {
      setSelectedStep(history[history.length - 1].stepNumber);
    }
  }, [open, initialStepNumber, history.length]);

  if (!open) return null;

  const activeTrace: RoutingDecisionTrace | null =
    history.find((d) => d.stepNumber === selectedStep) ??
    history[history.length - 1] ??
    snapshot.latestDecision;

  if (!activeTrace) return null;

  const roadMap = new Map(snapshot.roads.map((r) => [r.id, r]));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Detailed Per-Node Decision Dissection"
      className="fixed inset-0 z-50 flex flex-col"
      style={{ backgroundColor: 'rgba(6, 10, 17, 0.78)', backdropFilter: 'blur(6px)' }}
    >
      <div
        className="m-3 sm:m-5 flex-1 flex flex-col rounded-2xl border overflow-hidden shadow-2xl"
        style={{
          backgroundColor: 'var(--gp-bg-surface)',
          borderColor: 'var(--gp-border-default)',
        }}
      >
        {/* Header */}
        <header className="px-5 py-3.5 border-b gp-divider flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <Microscope className="w-5 h-5" style={{ color: 'var(--gp-accent)' }} />
            <div>
              <h2 className="text-base font-bold leading-tight" style={{ color: 'var(--gp-text-primary)' }}>
                Detailed Node-by-Node Decision Dissection
              </h2>
              <p className="text-xs" style={{ color: 'var(--gp-text-secondary)' }}>
                Inspect every calculation, 2-hop edge snapshot, ML projection, candidate branch equation, and backtracking comparison at each visited node.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="gp-btn-secondary px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <X className="w-4 h-4" />
            <span>Close Dissection</span>
          </button>
        </header>

        {/* Clickable Trip Node Decision Timeline */}
        <div
          className="px-5 py-3 border-b gp-divider overflow-x-auto shrink-0"
          style={{ backgroundColor: 'var(--gp-bg-canvas)' }}
        >
          <div className="flex items-center gap-2 min-w-max">
            {history.map((tr, idx) => {
              const active = tr.stepNumber === activeTrace.stepNumber;
              const tagCol = decisionTagColor(tr.decisionTag);
              return (
                <React.Fragment key={`${tr.stepNumber}-${tr.tick}`}>
                  <button
                    type="button"
                    onClick={() => setSelectedStep(tr.stepNumber)}
                    className="px-3 py-2 rounded-lg text-left transition-colors cursor-pointer gp-tabular"
                    style={{
                      backgroundColor: active ? 'var(--gp-bg-surface)' : 'transparent',
                      border: active ? `1.5px solid ${tagCol}` : '1px solid var(--gp-border-subtle)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wide">
                      <span style={{ color: tagCol }}>
                        #{tr.stepNumber} · {tr.decisionTag.replace(/_/g, ' ')}
                      </span>
                      <span style={{ color: 'var(--gp-text-muted)' }}>t={tr.tick}s</span>
                    </div>
                    <p
                      className="text-xs font-semibold mt-0.5 whitespace-nowrap"
                      style={{ color: 'var(--gp-text-primary)' }}
                    >
                      {tr.atJunctionName}
                    </p>
                  </button>
                  {idx < history.length - 1 && (
                    <ArrowRight className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--gp-text-muted)' }} />
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>

        {/* Scrollable Complete Mathematical Dissection Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* Active Decision Headline Banner */}
          <div
            className="p-4 rounded-xl border flex flex-wrap items-center justify-between gap-4"
            style={{
              backgroundColor: 'var(--gp-bg-canvas)',
              borderColor: decisionTagColor(activeTrace.decisionTag),
            }}
          >
            <div className="space-y-1">
              <p
                className="text-xs font-bold uppercase tracking-wide"
                style={{ color: decisionTagColor(activeTrace.decisionTag) }}
              >
                Step #{activeTrace.stepNumber} · {activeTrace.decisionTag.replace(/_/g, ' ')} · {activeTrace.clockStr} (t={activeTrace.tick}s)
              </p>
              <h3 className="text-lg font-bold" style={{ color: 'var(--gp-text-primary)' }}>
                {activeTrace.decisionTitle}
              </h3>
              <p className="text-xs" style={{ color: 'var(--gp-text-secondary)' }}>
                {activeTrace.summaryOneLine}
              </p>
            </div>

            <div className="flex items-center gap-5 gp-tabular text-right">
              <div>
                <p className="text-[11px]" style={{ color: 'var(--gp-text-muted)' }}>Total ETA to T</p>
                <p className="text-xl font-bold" style={{ color: 'var(--gp-success)' }}>
                  {Number.isFinite(activeTrace.totalEtaSec) ? `${activeTrace.totalEtaSec}s` : 'HALT'}
                </p>
              </div>
              <div className="border-l gp-divider pl-5">
                <p className="text-[11px]" style={{ color: 'var(--gp-text-muted)' }}>2-Hop Lookahead</p>
                <p className="text-base font-bold" style={{ color: 'var(--gp-text-primary)' }}>
                  {(activeTrace.twoHopWindow.maxLookaheadMeters / 1000).toFixed(2)} km
                </p>
                <p className="text-[10px]" style={{ color: 'var(--gp-text-muted)' }}>
                  {activeTrace.twoHopWindow.horizonMode === 'distance_macro_2hop'
                    ? `Macro ≥${activeTrace.twoHopWindow.minHopMeters}m/hop`
                    : 'Strict 2 graph edges'}
                </p>
              </div>
            </div>
          </div>

          {/* 6 Ordered Reasoning Stages Grid */}
          <section className="space-y-2.5">
            <h4 className="text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--gp-text-muted)' }}>
              Complete 6-Stage Decision Reasoning at {activeTrace.atJunctionName}
            </h4>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
              {activeTrace.dissectionSteps.map((step) => (
                <article
                  key={step.stage}
                  className="p-4 rounded-xl border space-y-2"
                  style={{
                    backgroundColor: 'var(--gp-bg-canvas)',
                    borderColor: 'var(--gp-border-subtle)',
                  }}
                >
                  <p className="text-[11px] font-bold uppercase tracking-wide" style={{ color: 'var(--gp-accent)' }}>
                    {step.stage}
                  </p>
                  <h5 className="text-sm font-bold" style={{ color: 'var(--gp-text-primary)' }}>
                    {step.headline}
                  </h5>
                  <p className="text-xs leading-relaxed" style={{ color: 'var(--gp-text-secondary)' }}>
                    {step.explanation}
                  </p>
                  {step.formula && (
                    <div
                      className="px-3 py-2 rounded-lg text-[11px] font-mono gp-tabular overflow-x-auto"
                      style={{
                        backgroundColor: 'var(--gp-bg-surface)',
                        border: '1px solid var(--gp-border-subtle)',
                        color: 'var(--gp-text-primary)',
                      }}
                    >
                      {step.formula}
                    </div>
                  )}
                  {step.metrics && step.metrics.length > 0 && (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-[11px] gp-tabular">
                      {step.metrics.map((m) => (
                        <span key={m.label} style={{ color: 'var(--gp-text-muted)' }}>
                          {m.label}:{' '}
                          <strong style={{ color: metricToneColor(m.tone) }}>{m.value}</strong>
                        </span>
                      ))}
                    </div>
                  )}
                </article>
              ))}
            </div>
          </section>

          {/* Backtracking Deep Equation Box (if evaluated at this node) */}
          {activeTrace.backtrackCheck && (
            <section
              className="p-4 rounded-xl border space-y-3"
              style={{
                backgroundColor:
                  activeTrace.backtrackCheck.decision === 'RETURN_TO_PREVIOUS'
                    ? 'var(--gp-warning-soft)'
                    : 'var(--gp-bg-canvas)',
                borderColor:
                  activeTrace.backtrackCheck.decision === 'RETURN_TO_PREVIOUS'
                    ? 'var(--gp-warning)'
                    : 'var(--gp-border-default)',
              }}
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <CornerUpLeft className="w-4 h-4" style={{ color: 'var(--gp-warning)' }} />
                  <h4 className="text-sm font-bold" style={{ color: 'var(--gp-text-primary)' }}>
                    Backtracking Equation at {activeTrace.backtrackCheck.atJunctionName} (Same Frozen Snapshot)
                  </h4>
                </div>
                <span className="text-xs font-bold gp-tabular" style={{ color: 'var(--gp-warning)' }}>
                  Threshold ≥ {activeTrace.backtrackCheck.minSavingThresholdSec}s · Net Saving:{' '}
                  {activeTrace.backtrackCheck.netSavingSec >= 0
                    ? `+${activeTrace.backtrackCheck.netSavingSec}s`
                    : `${activeTrace.backtrackCheck.netSavingSec}s`}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs gp-tabular">
                <div
                  className="p-3.5 rounded-lg border space-y-1.5"
                  style={{ backgroundColor: 'var(--gp-bg-surface)', borderColor: 'var(--gp-border-subtle)' }}
                >
                  <p className="font-bold" style={{ color: 'var(--gp-text-primary)' }}>
                    Option A · Continue Forward from {activeTrace.backtrackCheck.atJunctionName}
                  </p>
                  <p className="text-lg font-bold" style={{ color: activeTrace.backtrackCheck.continueOption.feasible ? 'var(--gp-text-primary)' : 'var(--gp-danger)' }}>
                    {activeTrace.backtrackCheck.continueOption.feasible
                      ? `${activeTrace.backtrackCheck.continueOption.totalRemainingEtaSec}s remaining`
                      : '∞ (All onward routes blocked)'}
                  </p>
                  <p className="text-[11px]" style={{ color: 'var(--gp-text-secondary)' }}>
                    Path: {activeTrace.backtrackCheck.continueOption.routeJunctionNames.join(' → ') || 'None'}
                  </p>
                </div>

                <div
                  className="p-3.5 rounded-lg border space-y-1.5"
                  style={{ backgroundColor: 'var(--gp-bg-surface)', borderColor: 'var(--gp-border-subtle)' }}
                >
                  <p className="font-bold" style={{ color: 'var(--gp-text-primary)' }}>
                    Option B · Return {activeTrace.backtrackCheck.atJunctionName} → {activeTrace.backtrackCheck.previousJunctionName} + Bypass
                  </p>
                  <p className="text-lg font-bold" style={{ color: activeTrace.backtrackCheck.decision === 'RETURN_TO_PREVIOUS' ? 'var(--gp-success)' : 'var(--gp-text-primary)' }}>
                    {activeTrace.backtrackCheck.returnOption.feasible
                      ? `${activeTrace.backtrackCheck.returnOption.junctionWaitSec}s wait + ${activeTrace.backtrackCheck.returnOption.returnRoadCostSec}s return + ${activeTrace.backtrackCheck.returnOption.downstreamRouteCostSec}s bypass = ${activeTrace.backtrackCheck.returnOption.totalRemainingEtaSec}s`
                      : '∞ (Return not feasible)'}
                  </p>
                  <p className="text-[11px]" style={{ color: 'var(--gp-text-secondary)' }}>
                    Path: {activeTrace.backtrackCheck.returnOption.routeJunctionNames.join(' → ') || 'None'}
                  </p>
                </div>
              </div>

              {activeTrace.suppressedSnapshot.length > 0 && (
                <p className="text-xs flex items-center gap-1.5" style={{ color: 'var(--gp-danger)' }}>
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>
                    Anti-Oscillation Memory:{' '}
                    {activeTrace.suppressedSnapshot.map((s) => `${s.roadName} (${s.roadId})`).join(', ')}
                  </span>
                </p>
              )}
            </section>
          )}

          {/* Complete Outgoing Candidate Branch Comparison Table */}
          <section className="space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--gp-text-muted)' }}>
              All Outgoing Directed Roads Evaluated at {activeTrace.atJunctionName} (Including Smaller Local Streets)
            </h4>
            <div
              className="rounded-xl border overflow-x-auto"
              style={{ borderColor: 'var(--gp-border-subtle)', backgroundColor: 'var(--gp-bg-canvas)' }}
            >
              <table className="w-full text-xs gp-tabular">
                <thead>
                  <tr className="border-b gp-divider" style={{ color: 'var(--gp-text-muted)' }}>
                    <th className="text-left px-3 py-2.5 font-medium">Status</th>
                    <th className="text-left px-3 py-2.5 font-medium">Directed Road → Next Node</th>
                    <th className="text-left px-3 py-2.5 font-medium">Road Class</th>
                    <th className="text-left px-3 py-2.5 font-medium">Cost Source</th>
                    <th className="text-right px-3 py-2.5 font-medium">Wait</th>
                    <th className="text-right px-3 py-2.5 font-medium">Road</th>
                    <th className="text-right px-3 py-2.5 font-medium">Rest to T</th>
                    <th className="text-right px-3 py-2.5 font-medium">Total ETA</th>
                    <th className="text-left px-3 py-2.5 font-medium">Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {activeTrace.candidateBranches.map((br) => {
                    const src = formatCostSourceLabel(br.roadSource);
                    const rObj = roadMap.get(br.roadId);
                    return (
                      <tr
                        key={br.roadId}
                        className="border-b gp-divider"
                        style={{
                          backgroundColor: br.selected ? 'var(--gp-accent-soft)' : 'transparent',
                        }}
                      >
                        <td className="px-3 py-2.5 font-semibold whitespace-nowrap">
                          {br.selected ? (
                            <span className="inline-flex items-center gap-1" style={{ color: 'var(--gp-success)' }}>
                              <CheckCircle2 className="w-3.5 h-3.5" /> Selected
                            </span>
                          ) : br.excluded ? (
                            <span className="inline-flex items-center gap-1" style={{ color: 'var(--gp-danger)' }}>
                              <Ban className="w-3.5 h-3.5" /> Excluded
                            </span>
                          ) : (
                            <span style={{ color: 'var(--gp-text-muted)' }}>Rejected</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-semibold" style={{ color: 'var(--gp-text-primary)' }}>
                            {br.roadName} → {br.toJunctionName}
                          </p>
                          <p className="text-[10px]" style={{ color: 'var(--gp-text-muted)' }}>
                            {br.maneuver} · {rObj?.lengthMeters ?? 0} m
                          </p>
                        </td>
                        <td className="px-3 py-2.5 capitalize" style={{ color: rObj?.roadClass === 'local' ? 'var(--gp-accent)' : 'var(--gp-text-secondary)' }}>
                          {rObj?.roadClass ?? 'arterial'}
                        </td>
                        <td className="px-3 py-2.5 font-medium whitespace-nowrap" style={{ color: src.color }}>
                          {src.text}
                        </td>
                        <td className="px-3 py-2.5 text-right" style={{ color: 'var(--gp-text-secondary)' }}>
                          {br.excluded ? '—' : `${br.junctionWaitSec}s`}
                        </td>
                        <td className="px-3 py-2.5 text-right font-semibold" style={{ color: 'var(--gp-text-primary)' }}>
                          {br.excluded ? '∞' : `${br.roadCostSec}s`}
                        </td>
                        <td className="px-3 py-2.5 text-right" style={{ color: 'var(--gp-text-secondary)' }}>
                          {br.excluded || !Number.isFinite(br.downstreamEtaSec) ? '∞' : `${br.downstreamEtaSec}s`}
                        </td>
                        <td
                          className="px-3 py-2.5 text-right font-bold"
                          style={{ color: br.selected ? 'var(--gp-success)' : 'var(--gp-text-primary)' }}
                        >
                          {br.excluded || !Number.isFinite(br.totalEtaSec) ? '∞' : `${br.totalEtaSec}s`}
                        </td>
                        <td className="px-3 py-2.5 text-[11px]" style={{ color: 'var(--gp-text-secondary)' }}>
                          {br.selected ? 'Earliest legal arrival' : br.excludedReason ?? br.rejectedReason ?? '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Winning Route Full Hop-by-Hop Relaxation Sequence */}
          <section className="space-y-2">
            <h4 className="text-xs font-bold uppercase tracking-wide" style={{ color: 'var(--gp-text-muted)' }}>
              Complete Planned Route from {activeTrace.atJunctionName} to {activeTrace.destinationLabel}
            </h4>
            <div
              className="rounded-xl border overflow-x-auto"
              style={{ borderColor: 'var(--gp-border-subtle)', backgroundColor: 'var(--gp-bg-canvas)' }}
            >
              <table className="w-full text-xs gp-tabular">
                <thead>
                  <tr className="border-b gp-divider" style={{ color: 'var(--gp-text-muted)' }}>
                    <th className="text-left px-3 py-2 font-medium">Hop</th>
                    <th className="text-left px-3 py-2 font-medium">Segment</th>
                    <th className="text-left px-3 py-2 font-medium">Class</th>
                    <th className="text-left px-3 py-2 font-medium">Window / Source</th>
                    <th className="text-right px-3 py-2 font-medium">Entry Clock</th>
                    <th className="text-right px-3 py-2 font-medium">Wait + Road</th>
                    <th className="text-right px-3 py-2 font-medium">Cumulative ETA</th>
                  </tr>
                </thead>
                <tbody>
                  {activeTrace.dijkstraSteps
                    .filter((s) => s.onWinningPath)
                    .map((st, idx) => {
                      const src = formatCostSourceLabel(st.roadSource);
                      const rObj = roadMap.get(st.chosenEdgeId);
                      return (
                        <tr key={`${st.chosenEdgeId}-${idx}`} className="border-b gp-divider">
                          <td className="px-3 py-2 font-semibold" style={{ color: 'var(--gp-text-muted)' }}>
                            {idx + 1} (H{st.hopDistance === 3 ? '>2' : st.hopDistance})
                          </td>
                          <td className="px-3 py-2 font-semibold" style={{ color: 'var(--gp-text-primary)' }}>
                            {st.fromJunctionName} → {st.toJunctionName}
                            <span className="block text-[10px] font-normal" style={{ color: 'var(--gp-text-muted)' }}>
                              {st.chosenRoadName} ({st.maneuver})
                            </span>
                          </td>
                          <td className="px-3 py-2 capitalize" style={{ color: rObj?.roadClass === 'local' ? 'var(--gp-accent)' : 'var(--gp-text-secondary)' }}>
                            {rObj?.roadClass ?? 'arterial'}
                          </td>
                          <td className="px-3 py-2 font-medium" style={{ color: src.color }}>
                            {src.text}
                          </td>
                          <td className="px-3 py-2 text-right" style={{ color: 'var(--gp-text-secondary)' }}>
                            {st.projectedEntryClock}
                          </td>
                          <td className="px-3 py-2 text-right" style={{ color: 'var(--gp-text-primary)' }}>
                            {st.junctionWaitSec}s + {st.roadCostSec}s
                          </td>
                          <td className="px-3 py-2 text-right font-bold" style={{ color: 'var(--gp-success)' }}>
                            t+{st.arrivalAtNextSec}s
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
