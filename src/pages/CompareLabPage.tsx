import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, CheckCircle2, CornerUpLeft, Play, XCircle } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { TopNavBar } from '../components/layout/TopNavBar';
import { ThemeSegmentedControl } from '../components/ui/Primitives';
import type { AvScenarioId, ComparisonResult, Season } from '../types/domain';

export const CompareLabPage: React.FC = () => {
  const { scenarios, theme, setTheme, runComparison, createRun, navigate } = useApp();

  const [scenarioId, setScenarioId] = useState<AvScenarioId>('controlled_backtracking');
  const [season, setSeason] = useState<Season>('monsoon');
  const [hysteresisPct, setHysteresisPct] = useState<number>(8);
  const [loading, setLoading] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ComparisonResult | null>(null);

  const selectedScenario = useMemo(
    () => scenarios.find((s) => s.id === scenarioId) ?? scenarios[0],
    [scenarios, scenarioId]
  );

  const executeCompare = async (targetScenarioId: AvScenarioId, targetSeason: Season, pct: number) => {
    setLoading(true);
    setError(null);
    try {
      const res = await runComparison(targetScenarioId, {
        season: targetSeason,
        backtrackHysteresisPct: pct,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Comparison failed');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void executeCompare(scenarioId, season, hysteresisPct);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Build SVG dual-line ETA chart coordinates
  const chartData = useMemo(() => {
    if (!result) return null;
    const offPts = result.withoutBacktracking.etaTimeline;
    const onPts = result.withBacktracking.etaTimeline;
    const maxTick = Math.max(
      10,
      offPts[offPts.length - 1]?.tick ?? 10,
      onPts[onPts.length - 1]?.tick ?? 10
    );
    const maxEta = Math.max(
      60,
      ...offPts.map((p) => p.etaSec),
      ...onPts.map((p) => p.etaSec)
    );
    const w = 680;
    const h = 220;
    const padL = 46;
    const padR = 16;
    const padT = 16;
    const padB = 30;
    const innerW = w - padL - padR;
    const innerH = h - padT - padB;

    const toPath = (pts: { tick: number; etaSec: number }[]) =>
      pts
        .map((p, idx) => {
          const x = padL + (p.tick / maxTick) * innerW;
          const y = padT + innerH - (p.etaSec / maxEta) * innerH;
          return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
        })
        .join(' ');

    return {
      w,
      h,
      padL,
      padT,
      innerW,
      innerH,
      maxTick,
      maxEta,
      offPath: toPath(offPts),
      onPath: toPath(onPts),
    };
  }, [result]);

  return (
    <div className="min-h-screen flex flex-col" style={{ backgroundColor: 'var(--gp-bg-canvas)' }}>
      <TopNavBar />

      <main className="flex-1 w-full max-w-6xl mx-auto px-6 py-8 space-y-6">
        {/* Page Header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-2xl font-bold tracking-tight" style={{ color: 'var(--gp-text-primary)' }}>
              A/B Recovery Policy Comparison
            </h1>
            <p className="text-sm max-w-2xl" style={{ color: 'var(--gp-text-secondary)' }}>
              Runs the identical Jaipur trip and scripted live traffic anomalies twice — once with backtracking disabled and once with GeoPulse recovery enabled — measuring actual arrival time, completion, extra distance driven, and repeated reversals.
            </p>
          </div>
          <ThemeSegmentedControl value={theme} onChange={setTheme} compact />
        </div>

        {/* Experiment Control Bar */}
        <section
          className="p-4 rounded-xl border grid grid-cols-1 md:grid-cols-12 gap-4 items-end"
          style={{ backgroundColor: 'var(--gp-bg-surface)', borderColor: 'var(--gp-border-default)' }}
        >
          <div className="md:col-span-5">
            <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--gp-text-muted)' }}>
              Scenario
            </label>
            <select
              value={scenarioId}
              onChange={(e) => {
                const nextId = e.target.value as AvScenarioId;
                setScenarioId(nextId);
                const def = scenarios.find((s) => s.id === nextId);
                if (def) {
                  setSeason(def.season);
                }
              }}
              className="w-full px-3 py-2 rounded-lg text-xs font-semibold"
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
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--gp-text-muted)' }}>
              Season
            </label>
            <select
              value={season}
              onChange={(e) => setSeason(e.target.value as Season)}
              className="w-full px-3 py-2 rounded-lg text-xs font-semibold"
              style={{
                backgroundColor: 'var(--gp-bg-canvas)',
                border: '1px solid var(--gp-border-default)',
                color: 'var(--gp-text-primary)',
              }}
            >
              <option value="winter">Winter</option>
              <option value="summer">Summer</option>
              <option value="monsoon">Monsoon</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-medium mb-1.5 gp-tabular" style={{ color: 'var(--gp-text-muted)' }}>
              Hysteresis: {hysteresisPct}% (max C, α·ETA)
            </label>
            <input
              type="range"
              min={4}
              max={20}
              step={1}
              value={hysteresisPct}
              onChange={(e) => setHysteresisPct(Number(e.target.value))}
              className="w-full"
            />
          </div>

          <div className="md:col-span-3 flex items-center gap-2">
            <button
              type="button"
              disabled={loading || inspecting}
              onClick={() => void executeCompare(scenarioId, season, hysteresisPct)}
              className="gp-btn-primary flex-1 px-4 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 min-h-[38px] disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{loading ? 'Running…' : 'Run A/B Test'}</span>
            </button>
            <button
              type="button"
              disabled={loading || inspecting}
              onClick={async () => {
                setInspecting(true);
                setError(null);
                try {
                  await createRun({ scenarioId, season, backtrackHysteresisPct: hysteresisPct });
                  navigate('/');
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Unable to launch live simulator');
                } finally {
                  setInspecting(false);
                }
              }}
              className="gp-btn-secondary px-3 py-2 rounded-lg text-xs font-medium min-h-[38px] whitespace-nowrap disabled:opacity-50"
            >
              {inspecting ? 'Opening…' : 'Inspect Live'}
            </button>
          </div>
        </section>

        {error && (
          <div
            className="p-4 rounded-xl text-sm"
            style={{ backgroundColor: 'var(--gp-danger-soft)', color: 'var(--gp-danger)' }}
          >
            {error}
          </div>
        )}

        {result && (
          <>
            {/* Verdict Summary Banner */}
            <section
              className="p-5 rounded-xl border flex flex-wrap items-center justify-between gap-4"
              style={{
                backgroundColor: 'var(--gp-bg-surface)',
                borderColor: 'var(--gp-border-default)',
              }}
            >
              <div className="space-y-1 max-w-3xl">
                <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--gp-accent)' }}>
                  Outcome Verdict · {result.configSummary}
                </p>
                <p className="text-base font-semibold" style={{ color: 'var(--gp-text-primary)' }}>
                  {result.verdict}
                </p>
                {selectedScenario && (
                  <p className="text-xs" style={{ color: 'var(--gp-text-secondary)' }}>
                    Expected behavior: {selectedScenario.expectedOutcome}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-6 gp-tabular">
                <div className="text-right">
                  <p className="text-xs" style={{ color: 'var(--gp-text-muted)' }}>Actual Time Saved</p>
                  <p
                    className="text-2xl font-bold"
                    style={{ color: result.timeSavedSec > 0 ? 'var(--gp-success)' : 'var(--gp-text-primary)' }}
                  >
                    {!result.withoutBacktracking.completed && result.withBacktracking.completed
                      ? 'Trip Rescued'
                      : result.timeSavedSec > 0
                      ? `+${result.timeSavedSec}s`
                      : `${result.timeSavedSec}s`}
                  </p>
                </div>
                <div className="text-right border-l gp-divider pl-6">
                  <p className="text-xs" style={{ color: 'var(--gp-text-muted)' }}>Distance Delta</p>
                  <p className="text-2xl font-bold" style={{ color: 'var(--gp-text-primary)' }}>
                    {result.distanceDeltaMeters >= 0 ? '+' : ''}
                    {(result.distanceDeltaMeters / 1000).toFixed(2)} km
                  </p>
                </div>
              </div>
            </section>

            {/* Side-by-Side Run Comparison Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {[
                { title: 'Baseline: Backtracking OFF', accent: 'var(--gp-warning)', data: result.withoutBacktracking },
                { title: 'GeoPulse: Backtracking ON', accent: 'var(--gp-success)', data: result.withBacktracking },
              ].map(({ title, accent, data }) => (
                <section
                  key={title}
                  className="p-5 rounded-xl border space-y-4"
                  style={{ backgroundColor: 'var(--gp-bg-surface)', borderColor: 'var(--gp-border-default)' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-base font-bold" style={{ color: 'var(--gp-text-primary)' }}>
                      {title}
                    </h2>
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold" style={{ color: data.completed ? accent : 'var(--gp-danger)' }}>
                      {data.completed ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                      {data.completed ? 'Trip Completed' : data.finalStatus.replace('_', ' ')}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 gp-tabular">
                    <div className="p-3 rounded-lg" style={{ backgroundColor: 'var(--gp-bg-canvas)' }}>
                      <p className="text-[11px]" style={{ color: 'var(--gp-text-muted)' }}>Actual Arrival</p>
                      <p className="text-lg font-bold mt-0.5" style={{ color: 'var(--gp-text-primary)' }}>
                        {data.completed ? `${data.actualArrivalSec}s` : 'Blocked'}
                      </p>
                    </div>
                    <div className="p-3 rounded-lg" style={{ backgroundColor: 'var(--gp-bg-canvas)' }}>
                      <p className="text-[11px]" style={{ color: 'var(--gp-text-muted)' }}>Total Distance</p>
                      <p className="text-lg font-bold mt-0.5" style={{ color: 'var(--gp-text-primary)' }}>
                        {(data.totalDistanceMeters / 1000).toFixed(2)} km
                      </p>
                    </div>
                    <div className="p-3 rounded-lg" style={{ backgroundColor: 'var(--gp-bg-canvas)' }}>
                      <p className="text-[11px]" style={{ color: 'var(--gp-text-muted)' }}>Reversals</p>
                      <p className="text-lg font-bold mt-0.5" style={{ color: 'var(--gp-text-primary)' }}>
                        {data.reversalCount}
                      </p>
                    </div>
                    <div className="p-3 rounded-lg" style={{ backgroundColor: 'var(--gp-bg-canvas)' }}>
                      <p className="text-[11px]" style={{ color: 'var(--gp-text-muted)' }}>Repeated Rev.</p>
                      <p
                        className="text-lg font-bold mt-0.5"
                        style={{ color: data.repeatedReversalCount === 0 ? 'var(--gp-success)' : 'var(--gp-danger)' }}
                      >
                        {data.repeatedReversalCount}
                      </p>
                    </div>
                  </div>

                  {/* Junction Trajectory */}
                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold" style={{ color: 'var(--gp-text-muted)' }}>
                      Actual Driven Junction Sequence ({data.routeJunctionSequence.length} nodes)
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs" style={{ color: 'var(--gp-text-secondary)' }}>
                      {data.routeJunctionSequence.map((name, i) => (
                        <React.Fragment key={`${name}-${i}`}>
                          <span className="font-medium" style={{ color: 'var(--gp-text-primary)' }}>
                            {name}
                          </span>
                          {i < data.routeJunctionSequence.length - 1 && (
                            <ArrowRight className="w-3 h-3 shrink-0" style={{ color: 'var(--gp-text-muted)' }} />
                          )}
                        </React.Fragment>
                      ))}
                    </div>
                  </div>
                </section>
              ))}
            </div>

            {/* Dual-Line SVG Remaining ETA Timeline Chart */}
            {chartData && (
              <section
                className="p-5 rounded-xl border space-y-3"
                style={{ backgroundColor: 'var(--gp-bg-surface)', borderColor: 'var(--gp-border-default)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold" style={{ color: 'var(--gp-text-primary)' }}>
                      Remaining ETA Over Elapsed Time
                    </h2>
                    <p className="text-xs" style={{ color: 'var(--gp-text-secondary)' }}>
                      Shows the exact moment Node B discovers the live congestion spike and how backtracking drops remaining ETA onto the bypass.
                    </p>
                  </div>
                  <div className="flex items-center gap-4 text-xs">
                    <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--gp-text-secondary)' }}>
                      <span className="w-4 h-0.5" style={{ backgroundColor: '#f59e0b' }} />
                      Backtracking OFF
                    </span>
                    <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--gp-text-secondary)' }}>
                      <span className="w-4 h-0.5" style={{ backgroundColor: '#10b981' }} />
                      Backtracking ON
                    </span>
                  </div>
                </div>

                <svg
                  viewBox={`0 0 ${chartData.w} ${chartData.h}`}
                  className="w-full h-56 overflow-visible gp-tabular"
                  role="img"
                  aria-label="Remaining ETA comparison chart"
                >
                  {[0, 0.25, 0.5, 0.75, 1].map((f) => {
                    const y = chartData.padT + chartData.innerH * (1 - f);
                    const val = Math.round(chartData.maxEta * f);
                    return (
                      <g key={f}>
                        <line
                          x1={chartData.padL}
                          x2={chartData.padL + chartData.innerW}
                          y1={y}
                          y2={y}
                          stroke="var(--gp-border-subtle)"
                          strokeDasharray="3 3"
                        />
                        <text
                          x={chartData.padL - 8}
                          y={y + 4}
                          textAnchor="end"
                          fontSize="10"
                          fill="var(--gp-text-muted)"
                        >
                          {val}s
                        </text>
                      </g>
                    );
                  })}

                  <path
                    d={chartData.offPath}
                    fill="none"
                    stroke="#f59e0b"
                    strokeWidth="2.4"
                    strokeDasharray="6 4"
                  />
                  <path d={chartData.onPath} fill="none" stroke="#10b981" strokeWidth="2.8" />

                  <text
                    x={chartData.padL + chartData.innerW / 2}
                    y={chartData.h - 4}
                    textAnchor="middle"
                    fontSize="10"
                    fill="var(--gp-text-muted)"
                  >
                    Elapsed Simulation Time (0s → {chartData.maxTick}s)
                  </text>
                </svg>
              </section>
            )}

            {/* Key Backtracking Decision Math Breakdown */}
            {result.withBacktracking.keyBacktrackEvaluation && (
              <section
                className="p-5 rounded-xl border space-y-3"
                style={{ backgroundColor: 'var(--gp-bg-surface)', borderColor: 'var(--gp-border-default)' }}
              >
                <div className="flex items-center gap-2">
                  <CornerUpLeft className="w-4 h-4" style={{ color: 'var(--gp-accent)' }} />
                  <h2 className="text-base font-bold" style={{ color: 'var(--gp-text-primary)' }}>
                    Node B Recovery Check Breakdown ({result.withBacktracking.keyBacktrackEvaluation.atJunctionName})
                  </h2>
                </div>
                <p className="text-xs" style={{ color: 'var(--gp-text-secondary)' }}>
                  Both options evaluated on the exact same frozen edge-server snapshot at {result.withBacktracking.keyBacktrackEvaluation.evaluatedAtClock}. Trigger: {result.withBacktracking.keyBacktrackEvaluation.triggerReason}
                </p>

                <div className="overflow-x-auto rounded-lg border" style={{ borderColor: 'var(--gp-border-subtle)' }}>
                  <table className="w-full text-xs gp-tabular">
                    <thead>
                      <tr className="border-b gp-divider" style={{ backgroundColor: 'var(--gp-bg-canvas)', color: 'var(--gp-text-muted)' }}>
                        <th className="text-left px-4 py-2.5 font-medium">Option from {result.withBacktracking.keyBacktrackEvaluation.atJunctionName}</th>
                        <th className="text-left px-4 py-2.5 font-medium">Cost Formula</th>
                        <th className="text-right px-4 py-2.5 font-medium">Estimated Remaining Time</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-b gp-divider">
                        <td className="px-4 py-2.5 font-semibold" style={{ color: 'var(--gp-text-primary)' }}>
                          Continue onward (best detour from B)
                        </td>
                        <td className="px-4 py-2.5" style={{ color: 'var(--gp-text-secondary)' }}>
                          {result.withBacktracking.keyBacktrackEvaluation.continueOption.feasible
                            ? result.withBacktracking.keyBacktrackEvaluation.continueOption.routeJunctionNames.join(' → ')
                            : 'No feasible forward path'}
                        </td>
                        <td className="px-4 py-2.5 text-right font-bold" style={{ color: 'var(--gp-text-primary)' }}>
                          {result.withBacktracking.keyBacktrackEvaluation.continueOption.feasible
                            ? `${result.withBacktracking.keyBacktrackEvaluation.continueOption.totalRemainingEtaSec}s`
                            : 'Infeasible'}
                        </td>
                      </tr>
                      <tr>
                        <td className="px-4 py-2.5 font-semibold" style={{ color: 'var(--gp-text-primary)' }}>
                          Return to {result.withBacktracking.keyBacktrackEvaluation.previousJunctionName} + bypass
                        </td>
                        <td className="px-4 py-2.5" style={{ color: 'var(--gp-text-secondary)' }}>
                          {result.withBacktracking.keyBacktrackEvaluation.returnOption.junctionWaitSec}s junction wait +{' '}
                          {result.withBacktracking.keyBacktrackEvaluation.returnOption.returnRoadCostSec}s return road +{' '}
                          {result.withBacktracking.keyBacktrackEvaluation.returnOption.downstreamRouteCostSec}s bypass
                        </td>
                        <td className="px-4 py-2.5 text-right font-bold" style={{ color: 'var(--gp-success)' }}>
                          {result.withBacktracking.keyBacktrackEvaluation.returnOption.totalRemainingEtaSec}s
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <p className="text-xs font-medium" style={{ color: 'var(--gp-text-primary)' }}>
                  {result.withBacktracking.keyBacktrackEvaluation.decisionSummary}
                </p>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
};
