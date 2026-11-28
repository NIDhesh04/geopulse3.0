import type {
  AvRunConfig,
  AvRunSnapshot,
  AvScenarioDefinition,
  AvScenarioId,
  AvSimEvent,
  ComparisonResult,
  ConnectionHealth,
  DayType,
  EdgeTelemetryUpdate,
  ModelMetadata,
  RunListItem,
  Season,
  TurnManeuver,
  VehicleGpsUpdate,
  WeatherCondition,
} from '../types/domain';

export interface ModelMetadataResponse extends ModelMetadata {
  seasonMultipliers?: Record<Season, number>;
  weatherMultipliers?: Record<WeatherCondition, number>;
}

export interface ModelPredictionResponse {
  roadId: string;
  roadName: string;
  roadClass: string;
  entryJunctionName: string;
  prediction: {
    predictedSec: number;
    speedRatio: number;
    seasonFactor: number;
    weatherFactor: number;
  };
  movementWaits: {
    maneuver: TurnManeuver;
    waitSec: number;
  }[];
  fifoReport: {
    fifoSatisfied: boolean;
    maxNegativeSlope: number;
    samples: {
      hour: number;
      clock: string;
      travelSec: number;
      arrivalOffsetSec: number;
      speedRatio: number;
    }[];
  };
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const errBody = await res.json();
      if (errBody?.error) message = String(errBody.error);
    } catch {
      // ignore
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export const simulationClient = {
  async getModelMetadata(): Promise<ModelMetadataResponse> {
    return fetchJson('/api/v1/model');
  },

  async predictModel(params: {
    roadId: string;
    hour: number;
    minute: number;
    dayType: DayType;
    season: Season;
    weather: WeatherCondition;
  }): Promise<ModelPredictionResponse> {
    return fetchJson('/api/v1/model/predict', {
      method: 'POST',
      body: JSON.stringify(params),
    });
  },

  async listScenarios(): Promise<AvScenarioDefinition[]> {
    const data = await fetchJson<{ scenarios: AvScenarioDefinition[] }>('/api/v1/scenarios');
    return data.scenarios;
  },

  async listRuns(): Promise<{ activeRunId: string | null; runs: RunListItem[] }> {
    return fetchJson('/api/v1/runs');
  },

  async deleteRun(runId: string): Promise<{ deleted: boolean; activeRunId: string | null }> {
    return fetchJson(`/api/v1/runs/${encodeURIComponent(runId)}`, { method: 'DELETE' });
  },

  async listFleet(): Promise<{ activeRunId: string | null; vehicles: Array<Record<string, unknown>> }> {
    return fetchJson('/api/v1/fleet');
  },

  async listComparisons(): Promise<{ comparisons: Array<{ id: number; scenarioId: string; configSummary: string; timeSavedSec: number; verdict: string; createdAt: string; result: ComparisonResult }> }> {
    return fetchJson('/api/v1/comparisons');
  },

  async ingestEdgeTelemetry(
    updates: EdgeTelemetryUpdate[],
    runId?: string,
    source = 'ui-edge-feed'
  ): Promise<{ applied: number; snapshot: AvRunSnapshot }> {
    return fetchJson('/api/v1/telemetry/edge-updates', {
      method: 'POST',
      body: JSON.stringify({ runId, source, updates }),
    });
  },

  async ingestVehicleGps(update: VehicleGpsUpdate): Promise<AvRunSnapshot> {
    return fetchJson('/api/v1/telemetry/vehicle-gps', {
      method: 'POST',
      body: JSON.stringify(update),
    });
  },

  async getTomTomStatus(): Promise<{
    configured: boolean;
    cacheTtlSec: number;
    maxRoadsPerSync: number;
    cachedSegments: number;
    totalApiCalls: number;
    lastSyncAt: string | null;
    lastError: string | null;
  }> {
    return fetchJson('/api/v1/telemetry/tomtom/status');
  },

  async syncTomTomLive(runId?: string): Promise<{
    applied: number;
    fromApi: number;
    fromCache: number;
    errors: number;
    snapshot: AvRunSnapshot;
  }> {
    return fetchJson('/api/v1/telemetry/tomtom/sync', {
      method: 'POST',
      body: JSON.stringify({ runId }),
    });
  },

  async createRun(config: Partial<AvRunConfig>): Promise<AvRunSnapshot> {
    return fetchJson('/api/v1/runs', {
      method: 'POST',
      body: JSON.stringify(config),
    });
  },

  async getSnapshot(runId: string): Promise<AvRunSnapshot> {
    return fetchJson(`/api/v1/runs/${encodeURIComponent(runId)}`);
  },

  async stepRun(runId: string): Promise<AvRunSnapshot> {
    return fetchJson(`/api/v1/runs/${encodeURIComponent(runId)}/step`, {
      method: 'POST',
    });
  },

  async stepToNextJunction(runId: string): Promise<AvRunSnapshot> {
    return fetchJson(`/api/v1/runs/${encodeURIComponent(runId)}/step-junction`, {
      method: 'POST',
    });
  },

  async updateConfig(runId: string, patch: Partial<AvRunConfig>): Promise<AvRunSnapshot> {
    return fetchJson(`/api/v1/runs/${encodeURIComponent(runId)}/config`, {
      method: 'POST',
      body: JSON.stringify(patch),
    });
  },

  async injectRoadSpike(runId: string, roadId: string, extraDelaySec = 180, extraWaitSec = 24): Promise<AvRunSnapshot> {
    return fetchJson(`/api/v1/runs/${encodeURIComponent(runId)}/roads/${encodeURIComponent(roadId)}/spike`, {
      method: 'POST',
      body: JSON.stringify({ extraDelaySec, extraWaitSec }),
    });
  },

  async toggleRoadStale(runId: string, roadId: string): Promise<AvRunSnapshot> {
    return fetchJson(`/api/v1/runs/${encodeURIComponent(runId)}/roads/${encodeURIComponent(roadId)}/stale`, {
      method: 'POST',
    });
  },

  async closeRoad(runId: string, roadId: string, reason = 'Confirmed edge-server road closure'): Promise<AvRunSnapshot> {
    return fetchJson(`/api/v1/runs/${encodeURIComponent(runId)}/roads/${encodeURIComponent(roadId)}/close`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  },

  async restoreRoad(runId: string, roadId: string): Promise<AvRunSnapshot> {
    return fetchJson(`/api/v1/runs/${encodeURIComponent(runId)}/roads/${encodeURIComponent(roadId)}/restore`, {
      method: 'POST',
    });
  },

  async applyFaultPreset(
    runId: string,
    preset: 'SPIKE_AHEAD' | 'BRIEF_RED_LIGHT' | 'STALE_HOP1' | 'BLOCK_ONWARD' | 'CLEAR_ALL'
  ): Promise<AvRunSnapshot> {
    return fetchJson(`/api/v1/runs/${encodeURIComponent(runId)}/fault-preset`, {
      method: 'POST',
      body: JSON.stringify({ preset }),
    });
  },

  async runComparison(scenarioId: AvScenarioId, overrides?: Partial<AvRunConfig>): Promise<ComparisonResult> {
    return fetchJson('/api/v1/compare', {
      method: 'POST',
      body: JSON.stringify({ scenarioId, overrides }),
    });
  },

  async getEvents(runId: string, afterSeq = 0): Promise<AvSimEvent[]> {
    const data = await fetchJson<{ events: AvSimEvent[] }>(
      `/api/v1/runs/${encodeURIComponent(runId)}/events?afterSeq=${afterSeq}`
    );
    return data.events;
  },

  async getHistory(runId: string): Promise<AvRunSnapshot[]> {
    const data = await fetchJson<{ history: AvRunSnapshot[] }>(
      `/api/v1/runs/${encodeURIComponent(runId)}/history`
    );
    return data.history;
  },

  subscribe(
    runId: string,
    onMessage: (payload: { event: AvSimEvent; snapshot: AvRunSnapshot }) => void,
    onStatus?: (status: ConnectionHealth) => void
  ): () => void {
    const es = new EventSource(`/api/v1/runs/${encodeURIComponent(runId)}/stream`);
    es.onopen = () => onStatus?.('LIVE');
    es.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data) as { event: AvSimEvent; snapshot: AvRunSnapshot };
        onMessage(parsed);
      } catch {
        // ignore heartbeat
      }
    };
    es.onerror = () => {
      onStatus?.(es.readyState === EventSource.CLOSED ? 'OFFLINE' : 'RECONNECTING');
    };
    return () => {
      es.close();
    };
  },
};
