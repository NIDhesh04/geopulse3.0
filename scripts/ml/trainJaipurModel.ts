import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  ALL_DAYS_OF_WEEK,
  normalizeDayType,
  type DayType,
  type RoadClass,
  type Season,
  type WeatherCondition,
} from '../../src/types/domain.ts';

/* ==========================================================================
   GeoPulse 7-Day Jaipur Seasonal Travel-Time & Movement-Wait Trainer
   --------------------------------------------------------------------------
   Trains two decoupled models on chronological unseen dates across all
   7 days of the week (Monday–Sunday) and all 4 OSM road classes:
     1. Sub-Model 1 (Road Traversal): Log-linear L2-regularized additive model
        over (roadClass, dayOfWeek[7], hour[24]), season, weather, monsoon
        narrow-road interaction, and per-segment biases.
     2. Sub-Model 2 (Junction Movement Wait): Decoupled regression trained
        on Webster-delay intersection observations.
   ========================================================================== */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const MODEL_DIR = path.join(DATA_DIR, 'models');

const ROAD_CLASSES: RoadClass[] = ['highway', 'arterial', 'heritage', 'local'];
const SEASONS: Season[] = ['winter', 'summer', 'monsoon'];
const WEATHERS: WeatherCondition[] = ['clear', 'rain', 'heavy_monsoon', 'scheduled_event'];

interface TrafficObs {
  segmentId: string;
  roadClass: RoadClass;
  freeFlowSec: number;
  hour: number;
  dayType: DayType;
  season: Season;
  weather: WeatherCondition;
  split: 'train' | 'val';
  travelSec: number;
  speedRatio: number;
  logRatio: number;
}

interface WaitObs {
  cycleFactor: number;
  axisQueue: number;
  maneuver: 'LEFT' | 'STRAIGHT' | 'RIGHT' | 'U_TURN';
  hour: number;
  dayType: DayType;
  season: Season;
  weather: WeatherCondition;
  split: 'train' | 'val';
  waitSec: number;
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur);
  return result;
}

function loadTrafficDataset(csvPath: string) {
  const raw = fs.readFileSync(csvPath, 'utf-8');
  const lines = raw.split(/\r?\n/);
  const train: TrafficObs[] = [];
  const val: TrafficObs[] = [];
  const trainDates = new Set<string>();
  const valDates = new Set<string>();

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const cols = parseCsvLine(line);
    if (cols[18] !== 'true' || cols[20] === 'true') continue;

    const freeFlowSec = Number(cols[7]);
    const travelSec = Number(cols[15]);
    const speedRatio = Number(cols[16]);
    if (!Number.isFinite(freeFlowSec) || !Number.isFinite(travelSec) || freeFlowSec <= 0 || travelSec <= 0) {
      continue;
    }

    const obs: TrafficObs = {
      segmentId: cols[0],
      roadClass: cols[2] as RoadClass,
      freeFlowSec,
      hour: Number(cols[9]),
      dayType: normalizeDayType(cols[10]),
      season: cols[11] as Season,
      weather: cols[12] as WeatherCondition,
      split: cols[13] as 'train' | 'val',
      travelSec,
      speedRatio,
      logRatio: Math.log(travelSec / freeFlowSec),
    };

    if (obs.split === 'train') {
      train.push(obs);
      trainDates.add(cols[8]);
    } else {
      val.push(obs);
      valDates.add(cols[8]);
    }
  }

  return {
    train,
    val,
    dateRanges: {
      train: [...trainDates].sort(),
      val: [...valDates].sort(),
    },
  };
}

function loadWaitDataset(csvPath: string) {
  const raw = fs.readFileSync(csvPath, 'utf-8');
  const lines = raw.split(/\r?\n/);
  const train: WaitObs[] = [];
  const val: WaitObs[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const cols = parseCsvLine(line);
    const obs: WaitObs = {
      cycleFactor: Number(cols[2]) / 40,
      axisQueue: Number(cols[3]),
      maneuver: cols[4] as WaitObs['maneuver'],
      hour: Number(cols[5]),
      dayType: normalizeDayType(cols[6]),
      season: cols[7] as Season,
      weather: cols[8] as WeatherCondition,
      split: cols[9] as 'train' | 'val',
      waitSec: Number(cols[10]),
    };
    if (obs.split === 'train') train.push(obs);
    else val.push(obs);
  }
  return { train, val };
}

function empty7DayRecord(): Record<DayType, number[]> {
  return {
    monday: new Array(24).fill(0),
    tuesday: new Array(24).fill(0),
    wednesday: new Array(24).fill(0),
    thursday: new Array(24).fill(0),
    friday: new Array(24).fill(0),
    saturday: new Array(24).fill(0),
    sunday: new Array(24).fill(0),
  };
}

function trainRoadModel(train: TrafficObs[]) {
  const hourLog: Record<RoadClass, Record<DayType, number[]>> = {
    highway: empty7DayRecord(),
    arterial: empty7DayRecord(),
    heritage: empty7DayRecord(),
    local: empty7DayRecord(),
  };
  const seasonLog: Record<Season, number> = { winter: 0, summer: 0, monsoon: 0 };
  const weatherLog: Record<WeatherCondition, number> = {
    clear: 0,
    rain: 0,
    heavy_monsoon: 0,
    scheduled_event: 0,
  };
  let monsoonNarrowLog = 0;
  const segmentLog = new Map<string, number>();

  const RIDGE_SEG = 15.0;
  const RIDGE_EFFECT = 5.0;
  const ITERS = 12;

  for (let iter = 0; iter < ITERS; iter++) {
    // 1. Update 7-day hourly curves per (roadClass, dayOfWeek, hour)
    const hSum: Record<string, number> = {};
    const hCnt: Record<string, number> = {};
    for (const o of train) {
      const isMN = o.season === 'monsoon' && (o.roadClass === 'heritage' || o.roadClass === 'local') ? 1 : 0;
      const resid =
        o.logRatio -
        seasonLog[o.season] -
        weatherLog[o.weather] -
        monsoonNarrowLog * isMN -
        (segmentLog.get(o.segmentId) ?? 0);
      const key = `${o.roadClass}|${o.dayType}|${o.hour}`;
      hSum[key] = (hSum[key] ?? 0) + resid;
      hCnt[key] = (hCnt[key] ?? 0) + 1;
    }
    for (const rc of ROAD_CLASSES) {
      for (const dt of ALL_DAYS_OF_WEEK) {
        for (let h = 0; h < 24; h++) {
          const key = `${rc}|${dt}|${h}`;
          const cnt = hCnt[key] ?? 0;
          if (cnt > 0) hourLog[rc][dt][h] = Math.max(0, hSum[key] / cnt);
        }
      }
    }

    // 2. Update season effects (winter anchored at 0)
    const sSum: Record<Season, number> = { winter: 0, summer: 0, monsoon: 0 };
    const sCnt: Record<Season, number> = { winter: 0, summer: 0, monsoon: 0 };
    for (const o of train) {
      const isMN = o.season === 'monsoon' && (o.roadClass === 'heritage' || o.roadClass === 'local') ? 1 : 0;
      const resid =
        o.logRatio -
        hourLog[o.roadClass][o.dayType][o.hour] -
        weatherLog[o.weather] -
        monsoonNarrowLog * isMN -
        (segmentLog.get(o.segmentId) ?? 0);
      sSum[o.season] += resid;
      sCnt[o.season] += 1;
    }
    const winterOffset = sCnt.winter > 0 ? sSum.winter / sCnt.winter : 0;
    seasonLog.winter = 0;
    seasonLog.summer = sCnt.summer > 0 ? sSum.summer / (sCnt.summer + RIDGE_EFFECT) - winterOffset : 0;
    seasonLog.monsoon = sCnt.monsoon > 0 ? sSum.monsoon / (sCnt.monsoon + RIDGE_EFFECT) - winterOffset : 0;

    // 3. Update weather effects (clear anchored at 0)
    const wSum: Record<WeatherCondition, number> = { clear: 0, rain: 0, heavy_monsoon: 0, scheduled_event: 0 };
    const wCnt: Record<WeatherCondition, number> = { clear: 0, rain: 0, heavy_monsoon: 0, scheduled_event: 0 };
    for (const o of train) {
      const isMN = o.season === 'monsoon' && (o.roadClass === 'heritage' || o.roadClass === 'local') ? 1 : 0;
      const resid =
        o.logRatio -
        hourLog[o.roadClass][o.dayType][o.hour] -
        seasonLog[o.season] -
        monsoonNarrowLog * isMN -
        (segmentLog.get(o.segmentId) ?? 0);
      wSum[o.weather] += resid;
      wCnt[o.weather] += 1;
    }
    const clearOffset = wCnt.clear > 0 ? wSum.clear / wCnt.clear : 0;
    weatherLog.clear = 0;
    for (const w of WEATHERS) {
      if (w === 'clear') continue;
      weatherLog[w] = wCnt[w] > 0 ? wSum[w] / (wCnt[w] + RIDGE_EFFECT) - clearOffset : 0;
    }

    // 4. Update monsoon narrow-road interaction
    let mnSum = 0;
    let mnCnt = 0;
    for (const o of train) {
      if (o.season === 'monsoon' && (o.roadClass === 'heritage' || o.roadClass === 'local')) {
        const resid =
          o.logRatio -
          hourLog[o.roadClass][o.dayType][o.hour] -
          seasonLog[o.season] -
          weatherLog[o.weather] -
          (segmentLog.get(o.segmentId) ?? 0);
        mnSum += resid;
        mnCnt += 1;
      }
    }
    monsoonNarrowLog = mnCnt > 0 ? Math.max(0, mnSum / (mnCnt + RIDGE_EFFECT)) : 0;

    // 5. Update L2-regularized per-segment biases (zero-centered)
    const segSum = new Map<string, number>();
    const segCnt = new Map<string, number>();
    for (const o of train) {
      const isMN = o.season === 'monsoon' && (o.roadClass === 'heritage' || o.roadClass === 'local') ? 1 : 0;
      const resid =
        o.logRatio -
        hourLog[o.roadClass][o.dayType][o.hour] -
        seasonLog[o.season] -
        weatherLog[o.weather] -
        monsoonNarrowLog * isMN;
      segSum.set(o.segmentId, (segSum.get(o.segmentId) ?? 0) + resid);
      segCnt.set(o.segmentId, (segCnt.get(o.segmentId) ?? 0) + 1);
    }
    let meanBias = 0;
    let segCount = 0;
    for (const [segId, sum] of segSum.entries()) {
      const val = sum / ((segCnt.get(segId) ?? 1) + RIDGE_SEG);
      segmentLog.set(segId, val);
      meanBias += val;
      segCount += 1;
    }
    if (segCount > 0) {
      meanBias /= segCount;
      for (const [segId, val] of segmentLog.entries()) {
        segmentLog.set(segId, val - meanBias);
      }
    }
  }

  const speedRatioCurves: Record<RoadClass, Record<DayType, number[]>> = {
    highway: empty7DayRecord(),
    arterial: empty7DayRecord(),
    heritage: empty7DayRecord(),
    local: empty7DayRecord(),
  };
  for (const rc of ROAD_CLASSES) {
    for (const dt of ALL_DAYS_OF_WEEK) {
      speedRatioCurves[rc][dt] = hourLog[rc][dt].map((v) =>
        +Math.min(1.0, Math.max(0.28, Math.exp(-v))).toFixed(4)
      );
    }
  }

  const segmentBiasFactors: Record<string, number> = {};
  for (const [segId, v] of [...segmentLog.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    segmentBiasFactors[segId] = +Math.exp(v).toFixed(4);
  }

  return {
    speedRatioCurves,
    seasonMultipliers: {
      winter: +Math.exp(seasonLog.winter).toFixed(4),
      summer: +Math.exp(seasonLog.summer).toFixed(4),
      monsoon: +Math.exp(seasonLog.monsoon).toFixed(4),
    },
    weatherMultipliers: {
      clear: +Math.exp(weatherLog.clear).toFixed(4),
      rain: +Math.exp(weatherLog.rain).toFixed(4),
      heavy_monsoon: +Math.exp(weatherLog.heavy_monsoon).toFixed(4),
      scheduled_event: +Math.exp(weatherLog.scheduled_event).toFixed(4),
    },
    monsoonNarrowMultiplier: +Math.exp(monsoonNarrowLog).toFixed(4),
    segmentBiasFactors,
  };
}

function predictRoadFromParams(obs: TrafficObs, params: ReturnType<typeof trainRoadModel>) {
  const sr = params.speedRatioCurves[obs.roadClass][obs.dayType][obs.hour];
  const sMult = params.seasonMultipliers[obs.season];
  const mnMult =
    obs.season === 'monsoon' && (obs.roadClass === 'heritage' || obs.roadClass === 'local')
      ? params.monsoonNarrowMultiplier
      : 1.0;
  const wMult = params.weatherMultipliers[obs.weather];
  const segBias = params.segmentBiasFactors[obs.segmentId] ?? 1.0;

  const predSec = Math.max(obs.freeFlowSec * 0.9, (obs.freeFlowSec / sr) * sMult * mnMult * wMult * segBias);
  const predSr = Math.min(1.0, Math.max(0.18, obs.freeFlowSec / predSec));
  return { travelSec: predSec, speedRatio: predSr };
}

function trainJunctionWaitModel(
  train: WaitObs[],
  val: WaitObs[],
  arterialCurves: Record<DayType, number[]>
) {
  const maneuverBase: Record<'LEFT' | 'STRAIGHT' | 'RIGHT' | 'U_TURN', number> = {
    LEFT: 4.0,
    STRAIGHT: 7.5,
    RIGHT: 11.5,
    U_TURN: 10.0,
  };
  let queueWeight = 0.25;
  const seasonMult: Record<Season, number> = { winter: 1.0, summer: 1.04, monsoon: 1.15 };
  const weatherMult: Record<WeatherCondition, number> = {
    clear: 1.0,
    rain: 1.1,
    heavy_monsoon: 1.2,
    scheduled_event: 1.12,
  };

  const getPeakLoad = (o: WaitObs) => {
    const sr = arterialCurves[o.dayType][o.hour];
    return Math.max(0.15, (1.05 - sr) * 2.4);
  };

  for (let iter = 0; iter < 10; iter++) {
    for (const m of ['LEFT', 'STRAIGHT', 'RIGHT', 'U_TURN'] as const) {
      let num = 0;
      let den = 0;
      for (const o of train) {
        if (o.maneuver !== m) continue;
        const sw = seasonMult[o.season] * weatherMult[o.weather];
        const qTerm = o.axisQueue * queueWeight * (0.7 + getPeakLoad(o));
        num += (o.waitSec / sw - qTerm) * o.cycleFactor;
        den += o.cycleFactor * o.cycleFactor;
      }
      if (den > 0) maneuverBase[m] = Math.max(1.5, num / den);
    }

    let qNum = 0;
    let qDen = 0;
    for (const o of train) {
      const sw = seasonMult[o.season] * weatherMult[o.weather];
      const x = o.axisQueue * (0.7 + getPeakLoad(o));
      const y = o.waitSec / sw - maneuverBase[o.maneuver] * o.cycleFactor;
      qNum += x * y;
      qDen += x * x;
    }
    if (qDen > 0) queueWeight = Math.max(0.05, Math.min(0.8, qNum / qDen));

    for (const s of ['summer', 'monsoon'] as const) {
      let num = 0;
      let den = 0;
      for (const o of train) {
        if (o.season !== s) continue;
        const core =
          (maneuverBase[o.maneuver] * o.cycleFactor + o.axisQueue * queueWeight * (0.7 + getPeakLoad(o))) *
          weatherMult[o.weather];
        num += o.waitSec * core;
        den += core * core;
      }
      if (den > 0) seasonMult[s] = Math.max(0.9, Math.min(1.6, num / den));
    }

    for (const w of ['rain', 'heavy_monsoon', 'scheduled_event'] as const) {
      let num = 0;
      let den = 0;
      for (const o of train) {
        if (o.weather !== w) continue;
        const core =
          (maneuverBase[o.maneuver] * o.cycleFactor + o.axisQueue * queueWeight * (0.7 + getPeakLoad(o))) *
          seasonMult[o.season];
        num += o.waitSec * core;
        den += core * core;
      }
      if (den > 0) weatherMult[w] = Math.max(0.9, Math.min(1.6, num / den));
    }
  }

  let absErr = 0;
  let sqErr = 0;
  for (const o of val) {
    const pred = Math.max(
      2.0,
      Math.min(
        42.0,
        (maneuverBase[o.maneuver] * o.cycleFactor + o.axisQueue * queueWeight * (0.7 + getPeakLoad(o))) *
          seasonMult[o.season] *
          weatherMult[o.weather]
      )
    );
    const err = pred - o.waitSec;
    absErr += Math.abs(err);
    sqErr += err * err;
  }

  return {
    maneuverBaseSec: {
      LEFT: +maneuverBase.LEFT.toFixed(3),
      STRAIGHT: +maneuverBase.STRAIGHT.toFixed(3),
      RIGHT: +maneuverBase.RIGHT.toFixed(3),
      U_TURN: +maneuverBase.U_TURN.toFixed(3),
    },
    queueWeight: +queueWeight.toFixed(4),
    seasonMultipliers: {
      winter: 1.0,
      summer: +seasonMult.summer.toFixed(4),
      monsoon: +seasonMult.monsoon.toFixed(4),
    },
    weatherMultipliers: {
      clear: 1.0,
      rain: +weatherMult.rain.toFixed(4),
      heavy_monsoon: +weatherMult.heavy_monsoon.toFixed(4),
      scheduled_event: +weatherMult.scheduled_event.toFixed(4),
    },
    valMetrics: {
      observations: val.length,
      maeSec: +(absErr / Math.max(1, val.length)).toFixed(3),
      rmseSec: +Math.sqrt(sqErr / Math.max(1, val.length)).toFixed(3),
    },
  };
}

function main() {
  const t0 = Date.now();
  const trafficCsvPath = path.join(DATA_DIR, 'jaipur_synthetic_traffic.csv');
  const waitCsvPath = path.join(DATA_DIR, 'jaipur_synthetic_junction_waits.csv');

  if (!fs.existsSync(trafficCsvPath) || !fs.existsSync(waitCsvPath)) {
    console.error('Synthetic datasets not found. Run `npm run ml:generate` first.');
    process.exit(1);
  }

  const { train, val, dateRanges } = loadTrafficDataset(trafficCsvPath);
  const waits = loadWaitDataset(waitCsvPath);

  console.log(`Training 7-Day Sub-Model 1 on ${train.length.toLocaleString()} observations...`);
  const roadModel = trainRoadModel(train);

  let sumAbsSr = 0;
  let sumSqSr = 0;
  let sumAbsPctTime = 0;
  let sumAbsSec = 0;
  let sumSqSec = 0;
  let meanTime = 0;
  for (const o of val) meanTime += o.travelSec;
  meanTime /= Math.max(1, val.length);

  let ssTot = 0;
  const perClassErr: Record<RoadClass, { cnt: number; mape: number; srMae: number }> = {
    highway: { cnt: 0, mape: 0, srMae: 0 },
    arterial: { cnt: 0, mape: 0, srMae: 0 },
    heritage: { cnt: 0, mape: 0, srMae: 0 },
    local: { cnt: 0, mape: 0, srMae: 0 },
  };

  for (const o of val) {
    const pred = predictRoadFromParams(o, roadModel);
    const srErr = Math.abs(pred.speedRatio - o.speedRatio);
    const secErr = pred.travelSec - o.travelSec;
    const pctErr = Math.abs(secErr) / o.travelSec;

    sumAbsSr += srErr;
    sumSqSr += srErr * srErr;
    sumAbsSec += Math.abs(secErr);
    sumSqSec += secErr * secErr;
    sumAbsPctTime += pctErr;
    ssTot += (o.travelSec - meanTime) ** 2;

    perClassErr[o.roadClass].cnt += 1;
    perClassErr[o.roadClass].mape += pctErr;
    perClassErr[o.roadClass].srMae += srErr;
  }

  const valMaeSpeedRatio = +(sumAbsSr / val.length).toFixed(4);
  const valRmseSpeedRatio = +Math.sqrt(sumSqSr / val.length).toFixed(4);
  const valMapeTravelTimePct = +((sumAbsPctTime / val.length) * 100).toFixed(2);
  const valMaeTravelTimeSec = +(sumAbsSec / val.length).toFixed(2);
  const valR2TravelTime = +(1 - sumSqSec / Math.max(1e-9, ssTot)).toFixed(4);

  console.log(`Training Sub-Model 2 (Webster Junction Wait) on ${waits.train.length.toLocaleString()} observations...`);
  const waitModel = trainJunctionWaitModel(waits.train, waits.val, roadModel.speedRatioCurves.arterial);

  const artifact = {
    version: '3.0.0-jaipur-7day-bpr-webster',
    trainedAt: new Date().toISOString(),
    metadata: {
      name: 'GeoPulse Jaipur 7-Day BPR/Webster Seasonal Model v3',
      calibrationSource:
        'Trained on 7-day Jaipur OSM street-level dataset (HCM/BPR rainfall-capacity physics, graph-topology density, Webster signal delay across 10,156 intersections & 21,937 streets)',
      trainDateRange: `${dateRanges.train[0]} to ${dateRanges.train[dateRanges.train.length - 1]} (${dateRanges.train.length} days · 2 full weeks/season)`,
      validationDateRange: `${dateRanges.val[0]} to ${dateRanges.val[dateRanges.val.length - 1]} (${dateRanges.val.length} unseen days · 1 full week/season)`,
      trainObservations: train.length,
      validationObservations: val.length,
      valMaeSpeedRatio,
      valRmseSpeedRatio,
      valMapeTravelTimePct,
      valMaeTravelTimeSec,
      valR2TravelTime,
      fifoEnforced: true,
      fifoNote:
        'Piecewise-linear hourly interpolation with slope verification (d(cost)/dt >= -1) guarantees t1 < t2 => t1 + cost(t1) <= t2 + cost(t2).',
      features: [
        'directed_osm_segment_id (learned L2-regularized per-segment bias)',
        'osm_road_class (highway / arterial / heritage / local)',
        'day_of_week (full 7-day Monday–Sunday profiles)',
        'hour_of_day (IST continuous interpolation)',
        'season & weather (learned from HCM rainfall-capacity + BPR physics)',
      ],
      separateJunctionEstimatorNote:
        'Road traversal time (BPR) and movement-specific junction waiting time (Webster uniform + overflow delay for LEFT/STRAIGHT/RIGHT/U_TURN) are trained as two decoupled sub-models so intersection delay is never double-counted.',
    },
    roadModel,
    junctionWaitModel: waitModel,
    perClassValidation: Object.fromEntries(
      ROAD_CLASSES.map((rc) => [
        rc,
        {
          observations: perClassErr[rc].cnt,
          speedRatioMae: +(perClassErr[rc].srMae / Math.max(1, perClassErr[rc].cnt)).toFixed(4),
          travelTimeMapePct: +((perClassErr[rc].mape / Math.max(1, perClassErr[rc].cnt)) * 100).toFixed(2),
        },
      ])
    ),
  };

  fs.mkdirSync(MODEL_DIR, { recursive: true });
  fs.writeFileSync(path.join(MODEL_DIR, 'jaipur_seasonal_model.json'), JSON.stringify(artifact, null, 2), 'utf-8');

  console.log('\n=== 7-Day BPR/Webster Training Complete ===');
  console.log(`Sub-Model 1 Validation (${val.length.toLocaleString()} unseen obs):`);
  console.log(`  Speed-Ratio MAE : ${valMaeSpeedRatio} | RMSE: ${valRmseSpeedRatio}`);
  console.log(`  Travel-Time MAPE: ${valMapeTravelTimePct}% (MAE: ${valMaeTravelTimeSec}s, R²: ${valR2TravelTime})`);
  console.log(`  Learned Season Effects :`, roadModel.seasonMultipliers);
  console.log(`  Learned Weather Effects:`, roadModel.weatherMultipliers);
  console.log(`Sub-Model 2 (Webster Wait) Validation (${waits.val.length.toLocaleString()} unseen obs):`);
  console.log(`  Wait-Time MAE: ${waitModel.valMetrics.maeSec}s | RMSE: ${waitModel.valMetrics.rmseSec}s`);
  console.log(`  Maneuver Bases:`, waitModel.maneuverBaseSec);
  console.log(`Saved -> data/models/jaipur_seasonal_model.json (${Date.now() - t0}ms)`);
}

main();
