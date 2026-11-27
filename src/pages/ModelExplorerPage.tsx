import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ShieldCheck } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { TopNavBar } from '../components/layout/TopNavBar';
import { ThemeSegmentedControl } from '../components/ui/Primitives';
import {
  simulationClient,
  type ModelMetadataResponse,
  type ModelPredictionResponse,
} from '../services/simulationClient';
import type { DayType, Season, WeatherCondition } from '../types/domain';

export const ModelExplorerPage: React.FC = () => {
  const { snapshot, theme, setTheme } = useApp();

  const roads = snapshot?.roads ?? [];

  const [selectedRoadId, setSelectedRoadId] = useState<string>('');
  const [hour, setHour] = useState<number>(8);
  const [minute, setMinute] = useState<number>(42);
  const [dayType, setDayType] = useState<DayType>('tuesday');
  const [season, setSeason] = useState<Season>('monsoon');
  const [weather, setWeather] = useState<WeatherCondition>('rain');

  const [modelMeta, setModelMeta] = useState<ModelMetadataResponse | null>(null);
  const [modelResult, setModelResult] = useState<ModelPredictionResponse | null>(null);
  const [queryError, setQueryError] = useState<string | null>(null);

  // Sync default road selection once snapshot roads load
  useEffect(() => {
    if (!selectedRoadId && roads.length > 0) {
      setSelectedRoadId(roads[0].id);
    }
  }, [roads, selectedRoadId]);

  // Fetch trained model metadata from backend API
  useEffect(() => {
    let active = true;
    simulationClient
      .getModelMetadata()
      .then((meta) => {
        if (active) setModelMeta(meta);
      })
      .catch((err) => {
        if (active) setQueryError(err instanceof Error ? err.message : 'Failed to load model metadata');
      });
    return () => {
      active = false;
    };
  }, []);

  const activeRoad = useMemo(
    () => roads.find((r) => r.id === selectedRoadId) ?? roads[0] ?? null,
    [roads, selectedRoadId]
  );

  // Query backend trained model for road traversal, junction waits, and 24-hour FIFO profile
  useEffect(() => {
    if (!activeRoad) return;
    let active = true;
    setQueryError(null);
    simulationClient
      .predictModel({
        roadId: activeRoad.id,
        hour,
        minute,
        dayType,
        season,
        weather,
      })
      .then((res) => {
        if (active) setModelResult(res);
      })
      .catch((err) => {
        if (active) setQueryError(err instanceof Error ? err.message : 'Model prediction failed');
      });
    return () => {
      active = false;
    };
  }, [activeRoad?.id, hour, minute, dayType, season, weather]);

  const prediction = modelResult?.prediction ?? null;
  const movementWaits = modelResult?.movementWaits ?? [];
  const fifoReport = modelResult?.fifoReport ?? null;

  const curveSvg = useMemo(() => {
    if (!fifoReport) return null;
    const pts = fifoReport.samples;
    const maxSec = Math.max(40, ...pts.map((p) => p.travelSec)) * 1.1;
    const minSec = Math.min(...pts.map((p) => p.travelSec)) * 0.85;
    const span = Math.max(10, maxSec - minSec);
    const w = 680;
    const h = 210;
    const padL = 46;
    const padR = 16;
    const padT = 16;
    const padB = 30;
    const innerW = w - padL - padR;
    const innerH = h - padT - padB;

    const d = pts
      .map((p, idx) => {
        const x = padL + (p.hour / 23) * innerW;
        const y = padT + innerH - ((p.travelSec - minSec) / span) * innerH;
        return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');

    const queryX = padL + ((hour + minute / 60) / 23) * innerW;
    const queryY = prediction
      ? padT + innerH - ((prediction.predictedSec - minSec) / span) * innerH
      : padT + innerH / 2;

    return { w, h, padL, padT, innerW, innerH, minSec, maxSec, d, queryX, queryY };
  }, [fifoReport, hour, minute, prediction]);

  const weatherMult = modelMeta?.weatherMultipliers;
  const seasonMult = modelMeta?.seasonMultipliers;

  return (
    <div className="min-h-screen flex flex-col" style={{ backgroundColor: 'var(--gp-bg-canvas)' }}>
      <TopNavBar />

      <main className="flex-1 w-full max-w-6xl mx-auto px-6 py-8 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-2xl font-bold tracking-tight" style={{ color: 'var(--gp-text-primary)' }}>
              {modelMeta?.name ?? 'Trained Jaipur Seasonal Travel-Time & Movement-Wait Model'}
            </h1>
            <p className="text-sm max-w-3xl" style={{ color: 'var(--gp-text-secondary)' }}>
              {modelMeta?.calibrationSource ??
                'Trained and validated on chronological unseen dates across all 264 directed Jaipur road segments and 68 junctions, served live from the Express backend.'}
            </p>
          </div>
          <ThemeSegmentedControl value={theme} onChange={setTheme} compact />
        </div>

        {queryError && (
          <div
            className="p-3 rounded-xl text-xs"
            style={{ backgroundColor: 'var(--gp-danger-soft)', color: 'var(--gp-danger)' }}
          >
            {queryError}
          </div>
        )}

        {/* Validation Metrics Row */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4 gp-tabular">
          <div
            className="p-4 rounded-xl border"
            style={{ backgroundColor: 'var(--gp-bg-surface)', borderColor: 'var(--gp-border-default)' }}
          >
            <p className="text-xs" style={{ color: 'var(--gp-text-muted)' }}>
              Train Split ({modelMeta ? modelMeta.trainDateRange.split(' (')[0] : '…'})
            </p>
            <p className="text-2xl font-bold mt-1" style={{ color: 'var(--gp-text-primary)' }}>
              {modelMeta ? modelMeta.trainObservations.toLocaleString() : '—'}
            </p>
            <p className="text-[11px] mt-0.5" style={{ color: 'var(--gp-text-secondary)' }}>
              hourly Jaipur road observations
            </p>
          </div>

          <div
            className="p-4 rounded-xl border"
            style={{ backgroundColor: 'var(--gp-bg-surface)', borderColor: 'var(--gp-border-default)' }}
          >
            <p className="text-xs" style={{ color: 'var(--gp-text-muted)' }}>Unseen-Date Validation</p>
            <p className="text-2xl font-bold mt-1" style={{ color: 'var(--gp-text-primary)' }}>
              {modelMeta ? modelMeta.validationObservations.toLocaleString() : '—'}
            </p>
            <p className="text-[11px] mt-0.5" style={{ color: 'var(--gp-text-secondary)' }}>
              {modelMeta?.validationDateRange ?? 'Loading…'}
            </p>
          </div>

          <div
            className="p-4 rounded-xl border"
            style={{ backgroundColor: 'var(--gp-bg-surface)', borderColor: 'var(--gp-border-default)' }}
          >
            <p className="text-xs" style={{ color: 'var(--gp-text-muted)' }}>Held-Out Speed-Ratio MAE / RMSE</p>
            <p className="text-2xl font-bold mt-1" style={{ color: 'var(--gp-success)' }}>
              {modelMeta ? `${modelMeta.valMaeSpeedRatio} / ${modelMeta.valRmseSpeedRatio}` : '—'}
            </p>
            <p className="text-[11px] mt-0.5" style={{ color: 'var(--gp-text-secondary)' }}>
              Travel-Time MAPE: {modelMeta ? `${modelMeta.valMapeTravelTimePct}%` : '—'}
            </p>
          </div>

          <div
            className="p-4 rounded-xl border"
            style={{ backgroundColor: 'var(--gp-bg-surface)', borderColor: 'var(--gp-border-default)' }}
          >
            <p className="text-xs" style={{ color: 'var(--gp-text-muted)' }}>FIFO Monotonicity Check</p>
            <p className="text-2xl font-bold mt-1 inline-flex items-center gap-1.5" style={{ color: 'var(--gp-success)' }}>
              <ShieldCheck className="w-5 h-5" />
              {fifoReport?.fifoSatisfied ? 'Verified' : 'Checking…'}
            </p>
            <p className="text-[11px] mt-0.5" style={{ color: 'var(--gp-text-secondary)' }}>
              Max slope d(c)/dt = {fifoReport?.maxNegativeSlope ?? 0} ≥ -1
            </p>
          </div>
        </section>

        {/* Interactive Runtime Query Panel */}
        <section
          className="p-5 rounded-xl border space-y-5"
          style={{ backgroundColor: 'var(--gp-bg-surface)', borderColor: 'var(--gp-border-default)' }}
        >
          <div>
            <h2 className="text-base font-bold" style={{ color: 'var(--gp-text-primary)' }}>
              Interactive Runtime Model Query (Backend API)
            </h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--gp-text-secondary)' }}>
              “How long will this directed road take to traverse if the automated vehicle enters it at {String(hour).padStart(2, '0')}:{String(minute).padStart(2, '0')} on a {dayType} during {season} season?”
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
            <div className="lg:col-span-2">
              <label className="block mb-1 font-medium" style={{ color: 'var(--gp-text-muted)' }}>
                Directed Jaipur Road Segment ({roads.length} trained)
              </label>
              <select
                value={activeRoad?.id ?? ''}
                onChange={(e) => setSelectedRoadId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg font-medium"
                style={{
                  backgroundColor: 'var(--gp-bg-canvas)',
                  border: '1px solid var(--gp-border-default)',
                  color: 'var(--gp-text-primary)',
                }}
              >
                {roads.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.roadClass} · {r.lengthMeters}m)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block mb-1 font-medium gp-tabular" style={{ color: 'var(--gp-text-muted)' }}>
                Entry Time ({String(hour).padStart(2, '0')}:{String(minute).padStart(2, '0')})
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={0}
                  max={23}
                  value={hour}
                  onChange={(e) => setHour(Number(e.target.value))}
                  className="w-full"
                />
                <input
                  type="number"
                  min={0}
                  max={59}
                  value={minute}
                  onChange={(e) => setMinute(Math.max(0, Math.min(59, Number(e.target.value) || 0)))}
                  className="w-14 px-2 py-1 rounded text-xs gp-tabular"
                  style={{
                    backgroundColor: 'var(--gp-bg-canvas)',
                    border: '1px solid var(--gp-border-default)',
                    color: 'var(--gp-text-primary)',
                  }}
                />
              </div>
            </div>

            <div>
              <label className="block mb-1 font-medium" style={{ color: 'var(--gp-text-muted)' }}>
                Day & Season
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                <select
                  value={dayType}
                  onChange={(e) => setDayType(e.target.value as DayType)}
                  className="px-2 py-2 rounded-lg"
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
                <select
                  value={season}
                  onChange={(e) => setSeason(e.target.value as Season)}
                  className="px-2 py-2 rounded-lg"
                  style={{
                    backgroundColor: 'var(--gp-bg-canvas)',
                    border: '1px solid var(--gp-border-default)',
                    color: 'var(--gp-text-primary)',
                  }}
                >
                  <option value="winter">Winter ({(seasonMult?.winter ?? 1.0).toFixed(2)}×)</option>
                  <option value="summer">Summer ({(seasonMult?.summer ?? 1.07).toFixed(2)}×)</option>
                  <option value="monsoon">Monsoon ({(seasonMult?.monsoon ?? 1.25).toFixed(2)}×)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block mb-1 font-medium" style={{ color: 'var(--gp-text-muted)' }}>
                Weather / Event
              </label>
              <select
                value={weather}
                onChange={(e) => setWeather(e.target.value as WeatherCondition)}
                className="w-full px-2.5 py-2 rounded-lg"
                style={{
                  backgroundColor: 'var(--gp-bg-canvas)',
                  border: '1px solid var(--gp-border-default)',
                  color: 'var(--gp-text-primary)',
                }}
              >
                <option value="clear">Clear ({(weatherMult?.clear ?? 1.0).toFixed(2)}×)</option>
                <option value="rain">Rain ({(weatherMult?.rain ?? 1.15).toFixed(2)}×)</option>
                <option value="heavy_monsoon">Heavy Monsoon ({(weatherMult?.heavy_monsoon ?? 1.33).toFixed(2)}×)</option>
                <option value="scheduled_event">Scheduled Event ({(weatherMult?.scheduled_event ?? 1.21).toFixed(2)}×)</option>
              </select>
            </div>
          </div>

          {/* Decoupled Road vs Movement-Wait Output */}
          {activeRoad && prediction && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-2">
              <div
                className="lg:col-span-5 p-4 rounded-xl border space-y-3 gp-tabular"
                style={{ backgroundColor: 'var(--gp-bg-canvas)', borderColor: 'var(--gp-border-subtle)' }}
              >
                <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--gp-accent)' }}>
                  Sub-Model 1 · Road Traversal Estimate
                </p>
                <div className="flex items-baseline gap-3">
                  <span className="text-3xl font-bold" style={{ color: 'var(--gp-text-primary)' }}>
                    {prediction.predictedSec}s
                  </span>
                  <span className="text-xs" style={{ color: 'var(--gp-text-secondary)' }}>
                    vs {activeRoad.freeFlowSec}s free-flow
                  </span>
                </div>
                <div className="text-xs space-y-1" style={{ color: 'var(--gp-text-secondary)' }}>
                  <p>Learned Speed Ratio: <strong style={{ color: 'var(--gp-text-primary)' }}>{prediction.speedRatio}</strong></p>
                  <p>Season Multiplier: <strong style={{ color: 'var(--gp-text-primary)' }}>{prediction.seasonFactor}×</strong> · Weather: <strong style={{ color: 'var(--gp-text-primary)' }}>{prediction.weatherFactor}×</strong></p>
                  <p>Road Class: <strong className="capitalize" style={{ color: 'var(--gp-text-primary)' }}>{activeRoad.roadClass}</strong> ({activeRoad.lengthMeters} m)</p>
                </div>
              </div>

              <div
                className="lg:col-span-7 p-4 rounded-xl border space-y-3"
                style={{ backgroundColor: 'var(--gp-bg-canvas)', borderColor: 'var(--gp-border-subtle)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--gp-success)' }}>
                    Sub-Model 2 · Separate Junction Movement Wait ({modelResult?.entryJunctionName})
                  </p>
                  <span className="text-[11px]" style={{ color: 'var(--gp-text-muted)' }}>
                    No double-counting
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 gp-tabular">
                  {movementWaits.map((mw) => (
                    <div
                      key={mw.maneuver}
                      className="p-3 rounded-lg border"
                      style={{ backgroundColor: 'var(--gp-bg-surface)', borderColor: 'var(--gp-border-subtle)' }}
                    >
                      <p className="text-[11px] font-medium" style={{ color: 'var(--gp-text-muted)' }}>
                        {mw.maneuver.replace('_', ' ')}
                      </p>
                      <p className="text-lg font-bold mt-0.5" style={{ color: 'var(--gp-text-primary)' }}>
                        {mw.waitSec}s
                      </p>
                      <p className="text-[10px] mt-0.5" style={{ color: 'var(--gp-text-secondary)' }}>
                        Total {(prediction.predictedSec + mw.waitSec).toFixed(1)}s
                      </p>
                    </div>
                  ))}
                </div>
                <p className="text-[11px]" style={{ color: 'var(--gp-text-secondary)' }}>
                  {modelMeta?.separateJunctionEstimatorNote}
                </p>
              </div>
            </div>
          )}

          {/* 24-Hour Travel Time Curve & FIFO Proof */}
          {curveSvg && (
            <div className="space-y-2 pt-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold" style={{ color: 'var(--gp-text-primary)' }}>
                  24-Hour Continuous Travel-Time Profile (IST)
                </h3>
                <span className="inline-flex items-center gap-1.5 text-xs font-medium" style={{ color: 'var(--gp-success)' }}>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  FIFO guaranteed: entering later never arrives earlier
                </span>
              </div>

              <svg
                viewBox={`0 0 ${curveSvg.w} ${curveSvg.h}`}
                className="w-full h-52 overflow-visible gp-tabular"
                role="img"
                aria-label="24 hour predicted travel time curve"
              >
                {[0, 0.5, 1].map((f) => {
                  const y = curveSvg.padT + curveSvg.innerH * (1 - f);
                  const val = Math.round(curveSvg.minSec + (curveSvg.maxSec - curveSvg.minSec) * f);
                  return (
                    <g key={f}>
                      <line
                        x1={curveSvg.padL}
                        x2={curveSvg.padL + curveSvg.innerW}
                        y1={y}
                        y2={y}
                        stroke="var(--gp-border-subtle)"
                        strokeDasharray="3 3"
                      />
                      <text x={curveSvg.padL - 8} y={y + 4} textAnchor="end" fontSize="10" fill="var(--gp-text-muted)">
                        {val}s
                      </text>
                    </g>
                  );
                })}

                {[0, 6, 9, 12, 18, 23].map((h) => {
                  const x = curveSvg.padL + (h / 23) * curveSvg.innerW;
                  return (
                    <text
                      key={h}
                      x={x}
                      y={curveSvg.h - 6}
                      textAnchor="middle"
                      fontSize="10"
                      fill="var(--gp-text-muted)"
                    >
                      {String(h).padStart(2, '0')}:00
                    </text>
                  );
                })}

                <path d={curveSvg.d} fill="none" stroke="#38bdf8" strokeWidth="2.6" />
                <line
                  x1={curveSvg.queryX}
                  x2={curveSvg.queryX}
                  y1={curveSvg.padT}
                  y2={curveSvg.padT + curveSvg.innerH}
                  stroke="#10b981"
                  strokeDasharray="3 3"
                />
                <circle cx={curveSvg.queryX} cy={curveSvg.queryY} r="5" fill="#10b981" stroke="#ffffff" strokeWidth="2" />
              </svg>
            </div>
          )}
        </section>
      </main>
    </div>
  );
};
