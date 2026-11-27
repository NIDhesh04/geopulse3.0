import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { buildJaipurOsmNetwork } from '../../src/simulation/jaipurOsmNetwork.ts';
import type { DayType, RoadClass, Season, TurnManeuver, WeatherCondition } from '../../src/types/domain.ts';

/* ==========================================================================
   GeoPulse Principled Physics-Based Synthetic Jaipur Data Generator
   --------------------------------------------------------------------------
   Replaces flat hardcoded multipliers & manual city hubs with:
   1. Full 7-day weekly demand profiles (Monday–Sunday) across 63 days
      (21 days/season: 2 full weeks train + 1 full unseen week val per season)
   2. HCM / BPR (Bureau of Public Roads) flow-capacity physics driven by
      rainfall intensity (mm/hr), drainage class, and event V/C surge
   3. Graph-topology spatial density (local OSM intersection density within
      500m from jaipurOsmStreetGraph.json — zero hardcoded hub coordinates)
   4. Webster's Intersection Delay Formula for decoupled junction waits
   ========================================================================== */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT_DIR, 'data');

const DOW_NAMES: DayType[] = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];

function createRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussianNoise(rng: () => number, std = 1): number {
  const u1 = Math.max(1e-9, rng());
  const u2 = rng();
  return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2) * std;
}

function deterministicHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

// Base hourly Volume-to-Capacity (V/C) demand curve for a standard workday (IST 0..23)
const BASE_HOURLY_VC: Record<RoadClass, number[]> = {
  highway: [
    0.16, 0.12, 0.10, 0.10, 0.13, 0.22, 0.36, 0.52, 0.72, 0.80, 0.74, 0.68,
    0.66, 0.64, 0.62, 0.65, 0.72, 0.84, 0.92, 0.94, 0.82, 0.62, 0.42, 0.26,
  ],
  arterial: [
    0.18, 0.13, 0.10, 0.10, 0.14, 0.24, 0.40, 0.58, 0.82, 0.92, 0.85, 0.78,
    0.75, 0.74, 0.72, 0.74, 0.82, 0.95, 1.04, 1.06, 0.92, 0.70, 0.48, 0.28,
  ],
  heritage: [
    0.20, 0.14, 0.11, 0.11, 0.15, 0.26, 0.42, 0.60, 0.84, 0.94, 0.96, 0.95,
    0.92, 0.90, 0.88, 0.89, 0.94, 1.04, 1.10, 1.12, 0.98, 0.76, 0.52, 0.32,
  ],
  local: [
    0.14, 0.10, 0.08, 0.08, 0.12, 0.20, 0.34, 0.52, 0.74, 0.82, 0.76, 0.72,
    0.70, 0.68, 0.66, 0.69, 0.76, 0.88, 0.96, 0.98, 0.84, 0.62, 0.40, 0.24,
  ],
};

// Day-of-week demand modulation (all 7 days: morning vs evening vs midday behavioral differences)
function dayOfWeekVcScale(day: DayType, hour: number): number {
  switch (day) {
    case 'monday':
      // Heavier Monday morning commute rush
      return hour >= 8 && hour <= 11 ? 1.08 : 1.02;
    case 'tuesday':
    case 'wednesday':
      return 1.0;
    case 'thursday':
      return hour >= 17 && hour <= 20 ? 1.03 : 1.0;
    case 'friday':
      // Heavier Friday evening outbound & leisure rush
      return hour >= 16 && hour <= 21 ? 1.11 : 1.01;
    case 'saturday':
      // Quieter early morning, heavier midday/evening shopping & market rush
      if (hour >= 7 && hour <= 10) return 0.74;
      if (hour >= 11 && hour <= 21) return 1.06;
      return 0.92;
    case 'sunday':
      // Calm morning, moderate afternoon/evening leisure traffic
      if (hour >= 6 && hour <= 11) return 0.58;
      if (hour >= 16 && hour <= 21) return 0.90;
      return 0.74;
  }
}

// Physical meteorological & HCM capacity parameters per (season, weather)
function computePhysicalCapacityAndDemand(
  season: Season,
  weather: WeatherCondition,
  roadClass: RoadClass
): { capacityFactor: number; demandBoost: number } {
  // Rainfall intensity (mm/hr) per weather regime
  const rainfallMmHr =
    weather === 'heavy_monsoon' ? 38 : weather === 'rain' ? 12 : season === 'monsoon' ? 4 : 0;

  // Road drainage & width sensitivity (narrow heritage/local streets puddle faster in rain)
  const drainageSensitivity: Record<RoadClass, number> = {
    highway: 0.45,
    arterial: 0.75,
    local: 1.05,
    heritage: 1.15,
  };

  // HCM wet-pavement & visibility capacity reduction: proportional to sqrt(rainfallMmHr)
  const rainCapDrop = rainfallMmHr > 0 ? 0.042 * Math.sqrt(rainfallMmHr) * drainageSensitivity[roadClass] : 0;

  // Seasonal baseline friction (monsoon damp/pothole friction, summer heat thermal load)
  const seasonCapDrop = season === 'monsoon' ? 0.08 : season === 'summer' ? 0.03 : 0.0;

  const capacityFactor = Math.max(0.52, 1.0 - rainCapDrop - seasonCapDrop);
  const demandBoost = weather === 'scheduled_event' ? 1.16 : 1.0;

  return { capacityFactor, demandBoost };
}

// BPR (Bureau of Public Roads) travel-time multiplier: 1 + alpha * (V/C)^beta
function bprMultiplier(vcRatio: number, roadClass: RoadClass): number {
  const alpha = roadClass === 'highway' ? 0.18 : roadClass === 'arterial' ? 0.26 : 0.30;
  const beta = roadClass === 'highway' ? 3.8 : 3.2;
  return 1.0 + alpha * Math.pow(Math.max(0.05, vcRatio), beta);
}

interface DaySchedule {
  dateStr: string;
  dayType: DayType;
  season: Season;
  split: 'train' | 'val';
  baseWeather: WeatherCondition;
}

function buildCalendar(): DaySchedule[] {
  // 63 days total: 3 seasonal blocks x 21 days (3 full 7-day weeks per season)
  // Weeks 1-2 (14 days) = chronological train, Week 3 (7 days) = unseen chronological val
  const blocks: Array<{ season: Season; startDate: string }> = [
    { season: 'winter', startDate: '2026-01-05' },
    { season: 'summer', startDate: '2026-04-06' },
    { season: 'monsoon', startDate: '2026-07-06' },
  ];

  const days: DaySchedule[] = [];
  for (const blk of blocks) {
    const start = new Date(`${blk.startDate}T00:00:00Z`);
    for (let d = 0; d < 21; d++) {
      const dt = new Date(start.getTime() + d * 86400 * 1000);
      const dayType = DOW_NAMES[dt.getUTCDay()];
      const dateStr = dt.toISOString().slice(0, 10);
      const split: 'train' | 'val' = d < 14 ? 'train' : 'val';

      let baseWeather: WeatherCondition = 'clear';
      if (blk.season === 'monsoon') {
        if (d % 5 === 1 || d % 5 === 3) baseWeather = 'rain';
        else if (d % 5 === 4) baseWeather = 'heavy_monsoon';
      } else if (d % 7 === 5) {
        // Saturday evening events
        baseWeather = 'scheduled_event';
      }

      days.push({ dateStr, dayType, season: blk.season, split, baseWeather });
    }
  }
  return days;
}

function main() {
  const t0 = Date.now();
  fs.mkdirSync(DATA_DIR, { recursive: true });

  const { junctions: allJunctions, roads: allRoads } = buildJaipurOsmNetwork(1.0);

  // Compute graph-topology spatial density (OSM intersections per 500m grid cell) — zero hardcoded hubs!
  const cellCounts = new Map<string, number>();
  const cellKey = (lng: number, lat: number) => `${Math.round(lng / 0.005)}_${Math.round(lat / 0.005)}`;
  for (const j of allJunctions) {
    const k = cellKey(j.lng, j.lat);
    cellCounts.set(k, (cellCounts.get(k) ?? 0) + 1);
  }
  let maxCellDensity = 1;
  for (const c of cellCounts.values()) {
    if (c > maxCellDensity) maxCellDensity = c;
  }

  // Stratified sample of 360 real OSM Jaipur roads across all 4 road classes (incl. 160 minor/local streets)
  // 360 roads x 63 days x 24 hours = 544,320 rows
  const byClass: Record<RoadClass, typeof allRoads> = {
    highway: [],
    arterial: [],
    heritage: [],
    local: [],
  };
  for (const r of allRoads) byClass[r.roadClass].push(r);
  const sampleEvenly = <T,>(arr: T[], cap: number): T[] => {
    if (arr.length <= cap) return arr;
    const stride = arr.length / cap;
    const out: T[] = [];
    for (let i = 0; i < cap; i++) out.push(arr[Math.floor(i * stride)]);
    return out;
  };
  const roads = [
    ...sampleEvenly(byClass.highway, 50),
    ...sampleEvenly(byClass.arterial, 100),
    ...sampleEvenly(byClass.heritage, 50),
    ...sampleEvenly(byClass.local, 160),
  ];

  const landmarkJunctions = allJunctions.filter((j) => j.id.startsWith('J_'));
  const localJunctions = sampleEvenly(allJunctions.filter((j) => !j.id.startsWith('J_')), 46);
  const junctions = [...landmarkJunctions, ...localJunctions];

  const rng = createRng(20261127);
  const calendar = buildCalendar();

  // Topology-derived structural demand bias per segment
  const segmentVcFactor = new Map<string, number>();
  for (const r of roads) {
    const mid = r.coordinates[Math.floor(r.coordinates.length / 2)] ?? [75.805, 26.912];
    const localDensity = (cellCounts.get(cellKey(mid[0], mid[1])) ?? 1) / maxCellDensity;
    const microJitter = (deterministicHash(r.id) - 0.5) * 0.12;
    segmentVcFactor.set(r.id, 0.90 + localDensity * 0.24 + microJitter);
  }

  // 1. Generate Hourly Road Traffic Dataset
  const trafficCsvPath = path.join(DATA_DIR, 'jaipur_synthetic_traffic.csv');
  const trafficLines: string[] = [
    [
      'segment_id',
      'road_name',
      'road_class',
      'from_junction',
      'to_junction',
      'length_m',
      'freeFlowSpeed',
      'freeFlowTravelTime',
      'date',
      'hour_ist',
      'day_type',
      'season',
      'weather',
      'split',
      'currentSpeed',
      'currentTravelTime',
      'speed_ratio',
      'confidence',
      'is_observed',
      'is_missing',
      'roadClosure',
    ].join(','),
  ];

  let totalRows = 0;
  let observedRows = 0;
  let trainObserved = 0;
  let valObserved = 0;
  let closureRows = 0;

  for (const day of calendar) {
    for (let hour = 0; hour < 24; hour++) {
      let weather: WeatherCondition = day.baseWeather;
      if (day.baseWeather === 'scheduled_event' && (hour < 16 || hour > 22)) {
        weather = 'clear';
      }

      const dowScale = dayOfWeekVcScale(day.dayType, hour);

      for (const road of roads) {
        totalRows += 1;

        if (rng() < 0.025) {
          trafficLines.push(
            [
              road.id,
              `"${road.name.replace(/"/g, '""')}"`,
              road.roadClass,
              road.from,
              road.to,
              road.lengthMeters,
              road.speedLimitKmh,
              road.freeFlowSec,
              day.dateStr,
              hour,
              day.dayType,
              day.season,
              weather,
              day.split,
              '',
              '',
              '',
              '',
              'false',
              'true',
              'false',
            ].join(',')
          );
          continue;
        }

        if (rng() < 0.0025) {
          closureRows += 1;
          trafficLines.push(
            [
              road.id,
              `"${road.name.replace(/"/g, '""')}"`,
              road.roadClass,
              road.from,
              road.to,
              road.lengthMeters,
              road.speedLimitKmh,
              road.freeFlowSec,
              day.dateStr,
              hour,
              day.dayType,
              day.season,
              weather,
              day.split,
              0,
              '',
              0,
              0.95,
              'true',
              'false',
              'true',
            ].join(',')
          );
          continue;
        }

        const { capacityFactor, demandBoost } = computePhysicalCapacityAndDemand(
          day.season,
          weather,
          road.roadClass
        );
        const baseVc = BASE_HOURLY_VC[road.roadClass][hour];
        const segFactor = segmentVcFactor.get(road.id) ?? 1.0;
        const effectiveVc = (baseVc * dowScale * demandBoost * segFactor) / capacityFactor;

        const bpr = bprMultiplier(effectiveVc, road.roadClass);
        const noise = Math.exp(gaussianNoise(rng, 0.04));
        const rawTravelSec = road.freeFlowSec * bpr * noise;

        const travelSec = +Math.max(road.freeFlowSec * 0.9, rawTravelSec).toFixed(1);
        const effectiveSpeedRatio = +Math.min(1.0, Math.max(0.18, road.freeFlowSec / travelSec)).toFixed(4);
        const currentSpeed = +Math.max(5, road.speedLimitKmh * effectiveSpeedRatio).toFixed(1);
        const confidence = +Math.min(1.0, Math.max(0.62, 0.94 - Math.abs(gaussianNoise(rng, 0.06)))).toFixed(2);

        observedRows += 1;
        if (day.split === 'train') trainObserved += 1;
        else valObserved += 1;

        trafficLines.push(
          [
            road.id,
            `"${road.name.replace(/"/g, '""')}"`,
            road.roadClass,
            road.from,
            road.to,
            road.lengthMeters,
            road.speedLimitKmh,
            road.freeFlowSec,
            day.dateStr,
            hour,
            day.dayType,
            day.season,
            weather,
            day.split,
            currentSpeed,
            travelSec,
            effectiveSpeedRatio,
            confidence,
            'true',
            'false',
            'false',
          ].join(',')
        );
      }
    }
  }

  fs.writeFileSync(trafficCsvPath, trafficLines.join('\n'), 'utf-8');

  // 2. Generate Junction Movement-Wait Dataset via Webster's Intersection Delay Formula
  const waitCsvPath = path.join(DATA_DIR, 'jaipur_synthetic_junction_waits.csv');
  const waitLines: string[] = [
    [
      'junction_id',
      'district',
      'cycle_length_sec',
      'axis_queue',
      'maneuver',
      'hour_ist',
      'day_type',
      'season',
      'weather',
      'split',
      'wait_sec',
    ].join(','),
  ];

  const maneuvers: TurnManeuver[] = ['LEFT', 'STRAIGHT', 'RIGHT', 'U_TURN'];
  // Left-hand traffic (India) movement conflict scaling applied to Webster uniform delay
  const conflictScale: Record<string, number> = {
    LEFT: 0.45, // Free-left slip lane / minimal conflict
    STRAIGHT: 1.0,
    RIGHT: 1.52, // Crosses opposing straight flow
    U_TURN: 1.35, // Requires turnaround gap
  };

  let waitTrainRows = 0;
  let waitValRows = 0;

  for (let dIdx = 0; dIdx < calendar.length; dIdx += 3) {
    const day = calendar[dIdx];
    for (let hour = 0; hour < 24; hour += 3) {
      const weather: WeatherCondition =
        day.baseWeather === 'scheduled_event' && (hour < 16 || hour > 22) ? 'clear' : day.baseWeather;
      const dowScale = dayOfWeekVcScale(day.dayType, hour);
      const { capacityFactor, demandBoost } = computePhysicalCapacityAndDemand(day.season, weather, 'arterial');
      const degSatX = Math.min(0.92, (BASE_HOURLY_VC.arterial[hour] * dowScale * demandBoost) / capacityFactor);
      const greenSplit = 0.46;

      for (const j of junctions) {
        const cycleLen = Number.isFinite(j.cycleLengthSec) && j.cycleLengthSec > 0 ? j.cycleLengthSec : 40;
        const baseQueue =
          Number.isFinite(j.queueNS) && Number.isFinite(j.queueEW)
            ? (j.queueNS + j.queueEW) / 2
            : 8;
        const axisQueue = Math.round(baseQueue * (0.55 + degSatX * 0.85) + rng() * 3);

        // Webster's uniform delay formula: d1 = 0.5 * C * (1 - g/C)^2 / (1 - X * g/C)
        const websterUniform =
          (0.5 * cycleLen * Math.pow(1 - greenSplit, 2)) / Math.max(0.25, 1 - degSatX * greenSplit);

        for (const maneuver of maneuvers) {
          const overflowDelay = axisQueue * 0.24 * (0.65 + degSatX);
          const trueWait = websterUniform * conflictScale[maneuver] + overflowDelay + gaussianNoise(rng, 1.0);
          const waitSec = +Math.max(2.0, Math.min(42.0, trueWait)).toFixed(1);

          if (day.split === 'train') waitTrainRows += 1;
          else waitValRows += 1;

          waitLines.push(
            [
              j.id,
              `"${(j.district ?? 'Jaipur').replace(/"/g, '""')}"`,
              cycleLen,
              axisQueue,
              maneuver,
              hour,
              day.dayType,
              day.season,
              weather,
              day.split,
              waitSec,
            ].join(',')
          );
        }
      }
    }
  }

  fs.writeFileSync(waitCsvPath, waitLines.join('\n'), 'utf-8');

  const summary = {
    generatedAt: new Date().toISOString(),
    city: 'Jaipur',
    physicsModels: [
      '7-day weekly demand curves (Monday–Sunday)',
      'HCM rainfall capacity reduction + BPR travel-time function',
      'Graph-topology OSM intersection density (no hardcoded hubs)',
      'Webster intersection uniform + overflow delay formula',
    ],
    junctionCount: junctions.length,
    directedRoadCount: roads.length,
    calendarDays: calendar.length,
    trainDays: calendar.filter((d) => d.split === 'train').length,
    valDays: calendar.filter((d) => d.split === 'val').length,
    trafficDataset: {
      path: 'data/jaipur_synthetic_traffic.csv',
      totalRows,
      observedRows,
      trainObserved,
      valObserved,
      closureRows,
      missingRows: totalRows - observedRows - closureRows,
    },
    junctionWaitDataset: {
      path: 'data/jaipur_synthetic_junction_waits.csv',
      totalRows: waitTrainRows + waitValRows,
      trainRows: waitTrainRows,
      valRows: waitValRows,
    },
    elapsedMs: Date.now() - t0,
  };

  fs.writeFileSync(path.join(DATA_DIR, 'dataset_summary.json'), JSON.stringify(summary, null, 2), 'utf-8');

  console.log('=== Physics-Based 7-Day Jaipur Synthetic Dataset Generated ===');
  console.log(`Sampled OSM Roads: ${roads.length} (incl. 160 minor/local streets) | Junctions: ${junctions.length}`);
  console.log(`Calendar: ${calendar.length} days (21 days/season x 3 seasons; 7 days/week in both train & val)`);
  console.log(`Traffic rows: ${totalRows.toLocaleString()} (${observedRows.toLocaleString()} observed: ${trainObserved.toLocaleString()} train / ${valObserved.toLocaleString()} val)`);
  console.log(`Junction wait rows: ${(waitTrainRows + waitValRows).toLocaleString()} (${waitTrainRows.toLocaleString()} train / ${waitValRows.toLocaleString()} val)`);
  console.log(`Saved to data/ in ${summary.elapsedMs}ms`);
}

main();
