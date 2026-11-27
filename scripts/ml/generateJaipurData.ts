import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { buildJaipurOsmNetwork, getOsmRoadZone } from '../../src/simulation/jaipurOsmNetwork.ts';
import type { DayType, RoadClass, Season, TurnManeuver, WeatherCondition } from '../../src/types/domain.ts';

/* ==========================================================================
   GeoPulse Synthetic Jaipur Traffic & Junction-Wait Data Generator
   --------------------------------------------------------------------------
   Generates realistic, reproducible hourly traffic observations for every
   directed road segment and junction in the Jaipur city graph:
     - data/jaipur_synthetic_traffic.csv
     - data/jaipur_synthetic_junction_waits.csv
     - data/dataset_summary.json
   ========================================================================== */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT_DIR, 'data');

// Deterministic Mulberry32 PRNG for reproducibility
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

// Ground-truth latent diurnal speed-ratio profiles (Jaipur IST hours 0..23)
const TRUE_DIURNAL_SPEED_RATIO: Record<RoadClass, { weekday: number[]; weekend: number[] }> = {
  highway: {
    weekday: [
      0.99, 1.0, 1.0, 1.0, 1.0, 0.99, 0.97, 0.94, 0.89, 0.85, 0.87, 0.89,
      0.90, 0.92, 0.94, 0.94, 0.91, 0.85, 0.79, 0.76, 0.81, 0.89, 0.95, 0.98,
    ],
    weekend: [
      1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 0.99, 0.98, 0.96, 0.94, 0.92, 0.90,
      0.89, 0.90, 0.92, 0.94, 0.92, 0.87, 0.82, 0.80, 0.85, 0.93, 0.97, 0.99,
    ],
  },
  arterial: {
    weekday: [
      0.99, 1.0, 1.0, 1.0, 1.0, 0.98, 0.95, 0.89, 0.78, 0.72, 0.75, 0.79,
      0.81, 0.82, 0.84, 0.85, 0.80, 0.71, 0.64, 0.61, 0.68, 0.79, 0.90, 0.97,
    ],
    weekend: [
      0.99, 1.0, 1.0, 1.0, 1.0, 1.0, 0.98, 0.96, 0.92, 0.87, 0.83, 0.79,
      0.77, 0.79, 0.82, 0.84, 0.81, 0.74, 0.67, 0.65, 0.72, 0.83, 0.92, 0.98,
    ],
  },
  heritage: {
    weekday: [
      0.98, 0.99, 1.0, 1.0, 0.99, 0.97, 0.94, 0.87, 0.76, 0.69, 0.67, 0.68,
      0.70, 0.71, 0.73, 0.74, 0.70, 0.63, 0.57, 0.55, 0.62, 0.74, 0.86, 0.95,
    ],
    weekend: [
      0.98, 0.99, 1.0, 1.0, 1.0, 0.99, 0.97, 0.94, 0.88, 0.81, 0.74, 0.69,
      0.67, 0.68, 0.70, 0.71, 0.67, 0.61, 0.56, 0.54, 0.61, 0.73, 0.85, 0.94,
    ],
  },
  local: {
    weekday: [
      0.99, 1.0, 1.0, 1.0, 1.0, 0.99, 0.96, 0.90, 0.80, 0.76, 0.79, 0.82,
      0.83, 0.84, 0.86, 0.86, 0.82, 0.75, 0.69, 0.67, 0.74, 0.84, 0.93, 0.98,
    ],
    weekend: [
      0.99, 1.0, 1.0, 1.0, 1.0, 1.0, 0.98, 0.96, 0.92, 0.88, 0.84, 0.81,
      0.80, 0.81, 0.84, 0.85, 0.82, 0.76, 0.71, 0.69, 0.76, 0.86, 0.94, 0.98,
    ],
  },
};

const TRUE_SEASON_FACTOR: Record<Season, number> = {
  winter: 1.0,
  summer: 1.07,
  monsoon: 1.25,
};

const TRUE_WEATHER_FACTOR: Record<WeatherCondition, number> = {
  clear: 1.0,
  rain: 1.15,
  heavy_monsoon: 1.33,
  scheduled_event: 1.21,
};

// Jaipur congestion core hubs (Pink City, MI Road, SMS/Rambagh, Sodala, Gopalpura)
const JAIPUR_HUBS: Array<{ lng: number; lat: number; weight: number }> = [
  { lng: 75.818, lat: 26.921, weight: 0.14 }, // Pink City / Badi Chaupar
  { lng: 75.805, lat: 26.916, weight: 0.12 }, // MI Road / Govt Hostel / Panch Batti
  { lng: 75.814, lat: 26.901, weight: 0.10 }, // SMS / Narayan Singh / Rambagh
  { lng: 75.775, lat: 26.907, weight: 0.09 }, // Sodala / Ajmer Rd
  { lng: 75.798, lat: 26.867, weight: 0.08 }, // Gopalpura / Tonk Rd
];

interface DaySchedule {
  dateStr: string;
  dayType: DayType;
  season: Season;
  split: 'train' | 'val';
  baseWeather: WeatherCondition;
}

function buildCalendar(): DaySchedule[] {
  // 36 days total: 3 seasonal blocks of 12 days each (8 chronological train days + 4 chronological unseen val days)
  const blocks: Array<{ season: Season; startDate: string }> = [
    { season: 'winter', startDate: '2026-01-05' },
    { season: 'summer', startDate: '2026-04-13' },
    { season: 'monsoon', startDate: '2026-07-20' },
  ];

  const days: DaySchedule[] = [];
  for (const blk of blocks) {
    const start = new Date(`${blk.startDate}T00:00:00Z`);
    for (let d = 0; d < 12; d++) {
      const dt = new Date(start.getTime() + d * 86400 * 1000);
      const dow = dt.getUTCDay();
      const dayType: DayType = dow === 0 || dow === 6 ? 'weekend' : 'weekday';
      const dateStr = dt.toISOString().slice(0, 10);
      const split: 'train' | 'val' = d < 8 ? 'train' : 'val';

      let baseWeather: WeatherCondition = 'clear';
      if (blk.season === 'monsoon') {
        if (d % 4 === 1) baseWeather = 'rain';
        else if (d % 4 === 3) baseWeather = 'heavy_monsoon';
      } else if (blk.season === 'winter' && d === 5) {
        baseWeather = 'scheduled_event';
      } else if (blk.season === 'summer' && (d === 6 || d === 10)) {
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
  // Stratified sample of 600 real OSM Jaipur roads across ALL 4 road classes (including minor/local streets!)
  // so 600 roads x 36 days x 24 hours = 518,400 rows — rich city-wide street coverage in ~2 seconds.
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
    ...sampleEvenly(byClass.highway, 80),
    ...sampleEvenly(byClass.arterial, 180),
    ...sampleEvenly(byClass.heritage, 80),
    ...sampleEvenly(byClass.local, 260), // 43% real minor/neighborhood streets!
  ];
  // All 54 landmark junctions + 66 sampled local street intersections = 120 junctions
  const landmarkJunctions = allJunctions.filter((j) => j.id.startsWith('J_'));
  const localJunctions = sampleEvenly(allJunctions.filter((j) => !j.id.startsWith('J_')), 66);
  const junctions = [...landmarkJunctions, ...localJunctions];
  const rng = createRng(20261127);
  const calendar = buildCalendar();

  // Precompute structural segment bias from geography + deterministic hash
  const segmentBias = new Map<string, number>();
  for (const r of roads) {
    const mid = r.coordinates[Math.floor(r.coordinates.length / 2)] ?? [75.805, 26.912];
    let hubBoost = 0;
    for (const hub of JAIPUR_HUBS) {
      const dist = Math.hypot((mid[0] - hub.lng) * 98, (mid[1] - hub.lat) * 111); // approx km
      if (dist < 3.5) {
        hubBoost = Math.max(hubBoost, hub.weight * (1 - dist / 3.5));
      }
    }
    const zone = getOsmRoadZone(r.id) ?? 'Jaipur';
    const zoneBonus =
      zone === 'Pink City'
        ? 0.08
        : zone === 'MI Road' || zone === 'C-Scheme'
        ? 0.06
        : zone === 'Tonk Road' || zone === 'Central Hub'
        ? 0.04
        : 0;
    const localJitter = (deterministicHash(r.id) - 0.5) * 0.12; // -6% .. +6%
    segmentBias.set(r.id, 1.0 + hubBoost + zoneBonus + localJitter);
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
      // Weather can intensify in afternoon/evening during monsoon or scheduled events
      let weather: WeatherCondition = day.baseWeather;
      if (day.season === 'monsoon' && day.baseWeather === 'clear' && hour >= 16 && hour <= 20 && rng() < 0.25) {
        weather = 'rain';
      } else if (day.baseWeather === 'scheduled_event' && (hour < 16 || hour > 22)) {
        weather = 'clear';
      }

      const seasonFactor = TRUE_SEASON_FACTOR[day.season];
      const weatherFactor = TRUE_WEATHER_FACTOR[weather];

      for (const road of roads) {
        totalRows += 1;

        // 2.5% missing sensor observations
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

        // 0.25% transient road closures
        const isClosed = rng() < 0.0025;
        if (isClosed) {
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

        const baseSpeedRatio = TRUE_DIURNAL_SPEED_RATIO[road.roadClass][day.dayType][hour];
        const narrowMonsoonFactor =
          day.season === 'monsoon' && (road.roadClass === 'heritage' || road.roadClass === 'local')
            ? 1.08
            : 1.0;

        // Subtle morning inbound vs evening outbound tidal effect
        const tidalFactor =
          hour >= 8 && hour <= 11 && (road.direction === 'E' || road.direction === 'N')
            ? 1.04
            : hour >= 17 && hour <= 20 && (road.direction === 'W' || road.direction === 'S')
            ? 1.04
            : 1.0;

        const bias = segmentBias.get(road.id) ?? 1.0;
        const noise = Math.exp(gaussianNoise(rng, 0.042)); // ~4.2% multiplicative observation noise

        const rawTravelSec =
          (road.freeFlowSec / baseSpeedRatio) *
          seasonFactor *
          weatherFactor *
          narrowMonsoonFactor *
          tidalFactor *
          bias *
          noise;

        const travelSec = +Math.max(road.freeFlowSec * 0.88, rawTravelSec).toFixed(1);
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

  // 2. Generate Synthetic Junction Movement-Wait Dataset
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
  const trueManeuverBase: Record<string, number> = {
    LEFT: 3.8,
    STRAIGHT: 7.4,
    RIGHT: 11.8,
    U_TURN: 10.2,
  };

  let waitTrainRows = 0;
  let waitValRows = 0;

  // Sample every 2nd day across 12 representative hours to keep dataset compact (~38k rows)
  for (let dIdx = 0; dIdx < calendar.length; dIdx += 2) {
    const day = calendar[dIdx];
    const seasonMult = day.season === 'monsoon' ? 1.19 : day.season === 'summer' ? 1.05 : 1.0;

    for (let hour = 0; hour < 24; hour += 2) {
      const weather: WeatherCondition = day.baseWeather;
      const weatherMult =
        weather === 'heavy_monsoon'
          ? 1.22
          : weather === 'rain'
          ? 1.12
          : weather === 'scheduled_event'
          ? 1.15
          : 1.0;

      const arterialSr = TRUE_DIURNAL_SPEED_RATIO.arterial[day.dayType][hour];
      const peakLoad = Math.max(0.15, (1.05 - arterialSr) * 2.4);

      for (const j of junctions) {
        const baseQueue =
          Number.isFinite(j.queueNS) && Number.isFinite(j.queueEW)
            ? (j.queueNS + j.queueEW) / 2
            : 10 + deterministicHash(j.id) * 14;
        const axisQueue = Math.round(baseQueue * (0.65 + peakLoad * 0.55) + rng() * 4);
        const cycleLen = Number.isFinite(j.cycleLengthSec) && j.cycleLengthSec > 0 ? j.cycleLengthSec : 40;
        const cycleFactor = cycleLen / 40;

        for (const maneuver of maneuvers) {
          const base = trueManeuverBase[maneuver];
          const trueWait =
            (base * cycleFactor + axisQueue * 0.27 * (0.7 + peakLoad)) *
            seasonMult *
            weatherMult +
            gaussianNoise(rng, 1.1);
          const waitSec = +Math.max(2.0, Math.min(38.0, trueWait)).toFixed(1);

          if (day.split === 'train') waitTrainRows += 1;
          else waitValRows += 1;

          waitLines.push(
            [
              j.id,
              `"${(j.district ?? 'Jaipur').replace(/"/g, '""')}"`,
              j.cycleLengthSec,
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

  console.log('=== Jaipur Synthetic Dataset Generated ===');
  console.log(`Roads: ${roads.length} directed segments | Junctions: ${junctions.length}`);
  console.log(`Traffic rows: ${totalRows.toLocaleString()} (${observedRows.toLocaleString()} observed: ${trainObserved.toLocaleString()} train / ${valObserved.toLocaleString()} val)`);
  console.log(`Junction wait rows: ${(waitTrainRows + waitValRows).toLocaleString()} (${waitTrainRows.toLocaleString()} train / ${waitValRows.toLocaleString()} val)`);
  console.log(`Saved to data/ in ${summary.elapsedMs}ms`);
}

main();
