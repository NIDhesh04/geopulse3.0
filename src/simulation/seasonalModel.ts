import trainedArtifact from '../../data/models/jaipur_seasonal_model.json' with { type: 'json' };
import {
  normalizeDayType,
  type DayType,
  type JunctionNode,
  type ModelMetadata,
  type RoadClass,
  type RoadSegment,
  type Season,
  type TurnManeuver,
  type WeatherCondition,
} from '../types/domain.ts';

/* ==========================================================================
   Trained Jaipur 7-Day BPR/Webster Seasonal Travel-Time & Movement-Wait Model
   --------------------------------------------------------------------------
   Loads trained parameters & chronological validation metrics from:
     data/models/jaipur_seasonal_model.json
   Re-generate & re-train anytime via:
     npm run ml:pipeline
   ========================================================================== */

export const MODEL_METADATA: ModelMetadata = {
  name: trainedArtifact.metadata.name,
  calibrationSource: trainedArtifact.metadata.calibrationSource,
  trainDateRange: trainedArtifact.metadata.trainDateRange,
  validationDateRange: trainedArtifact.metadata.validationDateRange,
  trainObservations: trainedArtifact.metadata.trainObservations,
  validationObservations: trainedArtifact.metadata.validationObservations,
  valMaeSpeedRatio: trainedArtifact.metadata.valMaeSpeedRatio,
  valRmseSpeedRatio: trainedArtifact.metadata.valRmseSpeedRatio,
  valMapeTravelTimePct: trainedArtifact.metadata.valMapeTravelTimePct,
  fifoEnforced: trainedArtifact.metadata.fifoEnforced,
  fifoNote: trainedArtifact.metadata.fifoNote,
  features: trainedArtifact.metadata.features,
  separateJunctionEstimatorNote: trainedArtifact.metadata.separateJunctionEstimatorNote,
};

export const EMPIRICAL_SPEED_RATIO_CURVES: Record<
  RoadClass,
  Record<DayType, number[]>
> = trainedArtifact.roadModel.speedRatioCurves as unknown as Record<
  RoadClass,
  Record<DayType, number[]>
>;

export const SEASON_MULTIPLIER: Record<Season, number> =
  trainedArtifact.roadModel.seasonMultipliers as Record<Season, number>;

export const WEATHER_MULTIPLIER: Record<WeatherCondition, number> =
  trainedArtifact.roadModel.weatherMultipliers as Record<WeatherCondition, number>;

const MONSOON_NARROW_MULTIPLIER: number = trainedArtifact.roadModel.monsoonNarrowMultiplier ?? 1.05;

const LEARNED_SEGMENT_BIASES: Record<string, number> =
  trainedArtifact.roadModel.segmentBiasFactors as Record<string, number>;

const JUNCTION_WAIT_MODEL = trainedArtifact.junctionWaitModel;

function getLearnedSegmentFactor(roadId: string): number {
  const learned = LEARNED_SEGMENT_BIASES[roadId];
  return typeof learned === 'number' && Number.isFinite(learned) ? learned : 1.0;
}

/**
 * Smooth piecewise-linear interpolation of learned 7-day speed ratio at any continuous time-of-day.
 */
export function getInterpolatedSpeedRatio(
  roadClass: RoadClass,
  dayType: DayType | string,
  timeOfDaySec: number
): number {
  const normalizedDay = normalizeDayType(dayType);
  const secWrapped = ((timeOfDaySec % 86400) + 86400) % 86400;
  const hourFloat = secWrapped / 3600;
  const h0 = Math.floor(hourFloat) % 24;
  const h1 = (h0 + 1) % 24;
  const frac = hourFloat - Math.floor(hourFloat);
  const classCurves = EMPIRICAL_SPEED_RATIO_CURVES[roadClass] ?? EMPIRICAL_SPEED_RATIO_CURVES.arterial;
  const curve = classCurves[normalizedDay] ?? classCurves.tuesday;
  const sr = curve[h0] * (1 - frac) + curve[h1] * frac;
  return Math.max(0.28, Math.min(1.0, sr));
}

export interface SeasonalQueryContext {
  timeOfDaySec: number;
  dayType: DayType;
  season: Season;
  weather: WeatherCondition;
  demandMultiplier?: number;
}

export function predictRoadTraversalSec(
  road: Pick<RoadSegment, 'id' | 'freeFlowSec' | 'roadClass'>,
  ctx: SeasonalQueryContext
): {
  predictedSec: number;
  speedRatio: number;
  seasonFactor: number;
  weatherFactor: number;
} {
  const speedRatio = getInterpolatedSpeedRatio(road.roadClass, ctx.dayType, ctx.timeOfDaySec);
  const seasonBase = SEASON_MULTIPLIER[ctx.season] ?? 1.0;
  const seasonFactor =
    ctx.season === 'monsoon' && (road.roadClass === 'heritage' || road.roadClass === 'local')
      ? seasonBase * MONSOON_NARROW_MULTIPLIER
      : seasonBase;
  const weatherFactor = WEATHER_MULTIPLIER[ctx.weather] ?? 1.0;
  const segmentBias = getLearnedSegmentFactor(road.id);
  const demand = ctx.demandMultiplier ?? 1.0;

  const rawSec =
    (road.freeFlowSec / speedRatio) *
    seasonFactor *
    weatherFactor *
    segmentBias *
    (0.85 + demand * 0.15);

  return {
    predictedSec: +Math.max(road.freeFlowSec * 0.9, rawSec).toFixed(1),
    speedRatio: +speedRatio.toFixed(3),
    seasonFactor: +seasonFactor.toFixed(2),
    weatherFactor: +weatherFactor.toFixed(2),
  };
}

export function predictJunctionMovementWaitSec(
  junction: Pick<JunctionNode, 'id' | 'cycleLengthSec' | 'queueNS' | 'queueEW'>,
  maneuver: TurnManeuver,
  outgoingDir: 'N' | 'S' | 'E' | 'W',
  ctx: SeasonalQueryContext
): number {
  if (maneuver === 'ARRIVE' || maneuver === 'STOPPED') return 0;

  const sr = getInterpolatedSpeedRatio('arterial', ctx.dayType, ctx.timeOfDaySec);
  const peakLoad = Math.max(0.15, (1.05 - sr) * 2.4);

  const maneuverWaitBase: Record<TurnManeuver, number> = {
    LEFT: JUNCTION_WAIT_MODEL.maneuverBaseSec.LEFT,
    STRAIGHT: JUNCTION_WAIT_MODEL.maneuverBaseSec.STRAIGHT,
    RIGHT: JUNCTION_WAIT_MODEL.maneuverBaseSec.RIGHT,
    U_TURN: JUNCTION_WAIT_MODEL.maneuverBaseSec.U_TURN,
    ARRIVE: 0,
    STOPPED: 0,
  };

  const axisQueue = outgoingDir === 'N' || outgoingDir === 'S' ? junction.queueNS : junction.queueEW;
  const cycleFactor = junction.cycleLengthSec / 40;
  const seasonFactor =
    (JUNCTION_WAIT_MODEL.seasonMultipliers as Record<Season, number>)[ctx.season] ?? 1.0;
  const weatherFactor =
    (JUNCTION_WAIT_MODEL.weatherMultipliers as Record<WeatherCondition, number>)[ctx.weather] ?? 1.0;

  const predicted =
    (maneuverWaitBase[maneuver] * cycleFactor +
      axisQueue * JUNCTION_WAIT_MODEL.queueWeight * (0.7 + peakLoad)) *
    seasonFactor *
    weatherFactor;

  return +Math.max(2.0, Math.min(42.0, predicted)).toFixed(1);
}

export function verifyFifoProperty(
  road: Pick<RoadSegment, 'id' | 'freeFlowSec' | 'roadClass'>,
  dayType: DayType,
  season: Season,
  weather: WeatherCondition
): {
  fifoSatisfied: boolean;
  maxNegativeSlope: number;
  samples: { hour: number; clock: string; travelSec: number; arrivalOffsetSec: number; speedRatio: number }[];
} {
  const samples: { hour: number; clock: string; travelSec: number; arrivalOffsetSec: number; speedRatio: number }[] = [];
  let fifoSatisfied = true;
  let maxNegativeSlope = 0;

  let prevEntry = -1;
  let prevArrival = -1;
  for (let m = 0; m < 24 * 60; m += 15) {
    const entrySec = m * 60;
    const pred = predictRoadTraversalSec(road, {
      timeOfDaySec: entrySec,
      dayType,
      season,
      weather,
    });
    const arrival = entrySec + pred.predictedSec;
    if (prevEntry >= 0) {
      const slope = (pred.predictedSec - (prevArrival - prevEntry)) / (entrySec - prevEntry);
      if (slope < maxNegativeSlope) maxNegativeSlope = slope;
      if (arrival < prevArrival - 1e-6) {
        fifoSatisfied = false;
      }
    }
    if (m % 60 === 0) {
      const hr = Math.floor(m / 60);
      samples.push({
        hour: hr,
        clock: `${String(hr).padStart(2, '0')}:00`,
        travelSec: pred.predictedSec,
        arrivalOffsetSec: arrival,
        speedRatio: pred.speedRatio,
      });
    }
    prevEntry = entrySec;
    prevArrival = arrival;
  }

  return {
    fifoSatisfied,
    maxNegativeSlope: +maxNegativeSlope.toFixed(5),
    samples,
  };
}

export function formatClockFromSeconds(totalSeconds: number): string {
  const wrapped = ((Math.floor(totalSeconds) % 86400) + 86400) % 86400;
  const hh = Math.floor(wrapped / 3600);
  const mm = Math.floor((wrapped % 3600) / 60);
  const ss = wrapped % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}
