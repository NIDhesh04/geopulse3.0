import type { EdgeTelemetryUpdate, RoadSegment } from '../types/domain.ts';

/* ==========================================================================
   TomTom Live Traffic Flow v4 Adapter (Active 2-Hop Corridor)
   --------------------------------------------------------------------------
   Fetches real-time Jaipur road speeds & closures from TomTom Flow Segment
   Data API ONLY for roads inside the AV's active 2-hop window, with a 60s
   per-road cache to stay well within TomTom's free developer quota.
   Set TOMTOM_API_KEY in .env (local) or Render Environment Variables.
   ========================================================================== */

interface CachedTomTomReading {
  fetchedAtMs: number;
  update: EdgeTelemetryUpdate;
}

interface TomTomFlowResponse {
  flowSegmentData?: {
    currentSpeed?: number;
    freeFlowSpeed?: number;
    currentTravelTime?: number;
    freeFlowTravelTime?: number;
    confidence?: number;
    roadClosure?: boolean;
  };
}

const CACHE_TTL_MS = 60_000; // 60s cache per road to protect free-tier quota
const MAX_ROADS_PER_SYNC = 10; // Cap per sync burst (<=10 API calls per click)

export class TomTomTrafficService {
  private cache = new Map<string, CachedTomTomReading>();
  private lastSyncAt: string | null = null;
  private totalApiCalls = 0;
  private lastError: string | null = null;

  public isConfigured(): boolean {
    return Boolean(process.env.TOMTOM_API_KEY && process.env.TOMTOM_API_KEY.trim().length > 8);
  }

  public getStatus() {
    return {
      configured: this.isConfigured(),
      cacheTtlSec: CACHE_TTL_MS / 1000,
      maxRoadsPerSync: MAX_ROADS_PER_SYNC,
      cachedSegments: this.cache.size,
      totalApiCalls: this.totalApiCalls,
      lastSyncAt: this.lastSyncAt,
      lastError: this.lastError,
    };
  }

  /**
   * Fetches live TomTom Flow speeds & closures for the given 2-hop corridor roads.
   */
  public async fetchCorridorUpdates(roads: RoadSegment[]): Promise<{
    updates: EdgeTelemetryUpdate[];
    fromCache: number;
    fromApi: number;
    errors: number;
  }> {
    const apiKey = process.env.TOMTOM_API_KEY?.trim();
    if (!apiKey) {
      throw new Error('TOMTOM_API_KEY is not configured. Add TOMTOM_API_KEY=<your_key> to .env or Render env vars.');
    }

    const now = Date.now();
    const updates: EdgeTelemetryUpdate[] = [];
    let fromCache = 0;
    let fromApi = 0;
    let errors = 0;

    // Deduplicate and cap to MAX_ROADS_PER_SYNC (preferring longer / primary corridor roads first)
    const uniqueRoads: RoadSegment[] = [];
    const seen = new Set<string>();
    for (const r of roads) {
      if (seen.has(r.id) || r.coordinates.length < 2) continue;
      seen.add(r.id);
      uniqueRoads.push(r);
    }
    const targetRoads = uniqueRoads.slice(0, MAX_ROADS_PER_SYNC);

    await Promise.all(
      targetRoads.map(async (road) => {
        const cached = this.cache.get(road.id);
        if (cached && now - cached.fetchedAtMs < CACHE_TTL_MS) {
          updates.push({
            ...cached.update,
            observedAtIso: new Date(cached.fetchedAtMs).toISOString(),
          });
          fromCache += 1;
          return;
        }

        const mid = road.coordinates[Math.floor(road.coordinates.length / 2)];
        const [lng, lat] = mid;
        const url = `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/14/json?point=${lat.toFixed(6)},${lng.toFixed(6)}&unit=KMPH&key=${encodeURIComponent(apiKey)}`;

        try {
          const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
          this.totalApiCalls += 1;
          if (!res.ok) {
            errors += 1;
            this.lastError = `TomTom HTTP ${res.status}`;
            return;
          }
          const data = (await res.json()) as TomTomFlowResponse;
          const flow = data.flowSegmentData;
          if (!flow) return;

          const observedAtIso = new Date().toISOString();
          const update: EdgeTelemetryUpdate = {
            roadId: road.id,
            currentSpeedKmh: typeof flow.currentSpeed === 'number' && flow.currentSpeed > 0 ? flow.currentSpeed : undefined,
            closed: Boolean(flow.roadClosure),
            closureReason: flow.roadClosure ? 'Confirmed closed by TomTom Live Traffic API' : undefined,
            stale: false,
            observedAtIso,
          };

          this.cache.set(road.id, { fetchedAtMs: Date.now(), update });
          updates.push(update);
          fromApi += 1;
        } catch (err) {
          errors += 1;
          this.lastError = err instanceof Error ? err.message : 'TomTom fetch error';
        }
      })
    );

    if (updates.length > 0) {
      this.lastSyncAt = new Date().toISOString();
      if (errors === 0) this.lastError = null;
    }

    return { updates, fromCache, fromApi, errors };
  }
}
