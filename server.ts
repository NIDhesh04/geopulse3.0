import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import { GeoPulseAvEngine } from './src/simulation/avEngine.ts';
import { GeoPulseStore } from './src/server/store.ts';
import { TomTomTrafficService } from './src/server/tomtomFeed.ts';
import { AV_SCENARIOS, getAvScenarioById } from './src/simulation/avScenarios.ts';
import {
  MODEL_METADATA,
  SEASON_MULTIPLIER,
  WEATHER_MULTIPLIER,
  predictJunctionMovementWaitSec,
  predictRoadTraversalSec,
  verifyFifoProperty,
} from './src/simulation/seasonalModel.ts';
import {
  normalizeDayType,
  type AvRunConfig,
  type AvScenarioId,
  type DayType,
  type Season,
  type TurnManeuver,
  type WeatherCondition,
} from './src/types/domain.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production' || process.env.npm_lifecycle_event === 'start';

async function startServer() {
  const app = express();
  app.use(express.json());

  // Zero-dependency gzip compression for JSON API responses > 1 KB (~80-85% smaller on Render)
  app.use((req, res, next) => {
    const accept = String(req.headers['accept-encoding'] ?? '');
    if (!accept.includes('gzip') || req.path.endsWith('/stream')) {
      next();
      return;
    }
    const origJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      const payload = JSON.stringify(body);
      if (payload.length < 1024) {
        return origJson(body);
      }
      const compressed = zlib.gzipSync(payload, { level: 4 });
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Length', String(compressed.length));
      return res.send(compressed);
    }) as typeof res.json;
    next();
  });

  const store = new GeoPulseStore();
  const engine = new GeoPulseAvEngine(store);
  const tomtom = new TomTomTrafficService();

  app.get('/api/v1/health', (_req, res) => {
    res.json({
      status: 'ok',
      authoritative: true,
      mode: 'autonomous-vehicle-routing',
      activeRunId: engine.getActiveRunId(),
      persistence: store.getStats(),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/v1/network', (_req, res) => {
    res.json(engine.getNetworkGraph());
  });

  app.get('/api/v1/fleet', (_req, res) => {
    res.json({
      activeRunId: engine.getActiveRunId(),
      vehicles: engine.listFleet(),
    });
  });

  app.get('/api/v1/comparisons', (_req, res) => {
    res.json({
      comparisons: store.listComparisons(20),
    });
  });

  app.get('/api/v1/telemetry/tomtom/status', (_req, res) => {
    res.json(tomtom.getStatus());
  });

  app.post('/api/v1/telemetry/tomtom/sync', async (req, res) => {
    try {
      const runId = req.body?.runId ? String(req.body.runId) : engine.getActiveRunId() ?? undefined;
      const fullSnap = engine.getSnapshot(runId, true);
      if (!fullSnap) {
        res.status(404).json({ error: 'No active run found' });
        return;
      }

      // Select active 2-hop corridor + next planned route roads (capped to protect free-tier quota)
      const rMap = new Map(fullSnap.roads.map((r) => [r.id, r]));
      const candidateIds = new Set<string>([
        ...(fullSnap.vehicle.routeRoadIds.slice(0, 6)),
        ...(fullSnap.latestDecision?.twoHopWindow.hop1RoadIds.slice(0, 6) ?? []),
        ...(fullSnap.latestDecision?.twoHopWindow.hop2RoadIds.slice(0, 4) ?? []),
      ]);
      const targetRoads = [...candidateIds]
        .map((id) => rMap.get(id))
        .filter((r): r is NonNullable<typeof r> => Boolean(r));

      const fetched = await tomtom.fetchCorridorUpdates(targetRoads);
      if (fetched.updates.length === 0) {
        res.status(502).json({
          error: tomtom.getStatus().lastError ?? 'No live readings returned from TomTom',
          status: tomtom.getStatus(),
        });
        return;
      }

      const ingested = engine.ingestEdgeTelemetry(runId, fetched.updates, 'tomtom-live-api');
      res.json({
        applied: ingested.applied,
        fromApi: fetched.fromApi,
        fromCache: fetched.fromCache,
        errors: fetched.errors,
        status: tomtom.getStatus(),
        snapshot: ingested.snapshot,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'TomTom live sync failed',
        status: tomtom.getStatus(),
      });
    }
  });

  app.post('/api/v1/telemetry/edge-updates', (req, res) => {
    try {
      const updates = Array.isArray(req.body?.updates)
        ? req.body.updates
        : req.body?.roadId
        ? [req.body]
        : [];
      if (updates.length === 0) {
        res.status(400).json({ error: 'Provide updates[] or a single { roadId, ... } object' });
        return;
      }
      const runId = req.body?.runId ? String(req.body.runId) : undefined;
      const source = req.body?.source ? String(req.body.source) : 'edge-webhook';
      const result = engine.ingestEdgeTelemetry(runId, updates, source);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Edge telemetry ingestion failed' });
    }
  });

  app.post('/api/v1/telemetry/vehicle-gps', (req, res) => {
    try {
      if (typeof req.body?.lat !== 'number' || typeof req.body?.lng !== 'number') {
        res.status(400).json({ error: 'lat and lng numbers are required' });
        return;
      }
      const snap = engine.ingestVehicleGps({
        runId: req.body?.runId ? String(req.body.runId) : undefined,
        callsign: req.body?.callsign ? String(req.body.callsign) : undefined,
        lat: req.body.lat,
        lng: req.body.lng,
        headingDeg: typeof req.body?.headingDeg === 'number' ? req.body.headingDeg : undefined,
        speedKmh: typeof req.body?.speedKmh === 'number' ? req.body.speedKmh : undefined,
      });
      res.json(snap);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Vehicle GPS ingestion failed' });
    }
  });

  app.get('/api/v1/model', (_req, res) => {
    res.json({
      ...MODEL_METADATA,
      seasonMultipliers: SEASON_MULTIPLIER,
      weatherMultipliers: WEATHER_MULTIPLIER,
    });
  });

  app.post('/api/v1/model/predict', (req, res) => {
    try {
      const snap = engine.getSnapshot(undefined, true);
      const roadId = String(req.body?.roadId ?? '');
      const road = snap?.roads.find((r) => r.id === roadId) ?? snap?.roads[0];
      if (!road || !snap) {
        res.status(404).json({ error: 'Road not found' });
        return;
      }
      const entryJunction = snap.junctions.find((j) => j.id === road.from) ?? snap.junctions[0];
      const hour = Math.max(0, Math.min(23, Number(req.body?.hour ?? 8)));
      const minute = Math.max(0, Math.min(59, Number(req.body?.minute ?? 42)));
      const timeOfDaySec = hour * 3600 + minute * 60;
      const dayType = normalizeDayType(req.body?.dayType ?? 'tuesday');
      const season = (req.body?.season ?? 'monsoon') as Season;
      const weather = (req.body?.weather ?? 'rain') as WeatherCondition;

      const prediction = predictRoadTraversalSec(road, {
        timeOfDaySec,
        dayType,
        season,
        weather,
      });

      const maneuvers: TurnManeuver[] = ['LEFT', 'STRAIGHT', 'RIGHT', 'U_TURN'];
      const movementWaits = entryJunction
        ? maneuvers.map((maneuver) => ({
            maneuver,
            waitSec: predictJunctionMovementWaitSec(entryJunction, maneuver, road.direction, {
              timeOfDaySec,
              dayType,
              season,
              weather,
            }),
          }))
        : [];

      const fifoReport = verifyFifoProperty(road, dayType, season, weather);

      res.json({
        roadId: road.id,
        roadName: road.name,
        roadClass: road.roadClass,
        entryJunctionName: entryJunction?.name ?? road.from,
        prediction,
        movementWaits,
        fifoReport,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Model prediction failed' });
    }
  });

  app.post('/api/v1/model/verify-fifo', (req, res) => {
    try {
      const snap = engine.getSnapshot(undefined, true);
      const roadId = String(req.body?.roadId ?? '');
      const road = snap?.roads.find((r) => r.id === roadId) ?? snap?.roads[0];
      if (!road) {
        res.status(404).json({ error: 'Road not found' });
        return;
      }
      const dayType = normalizeDayType(req.body?.dayType ?? 'tuesday');
      const season = (req.body?.season ?? 'monsoon') as Season;
      const weather = (req.body?.weather ?? 'rain') as WeatherCondition;
      const result = verifyFifoProperty(road, dayType, season, weather);
      res.json({ roadId: road.id, roadName: road.name, roadClass: road.roadClass, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'FIFO verification failed' });
    }
  });

  app.get('/api/v1/scenarios', (_req, res) => {
    res.json({ scenarios: AV_SCENARIOS });
  });

  app.get('/api/v1/runs', (_req, res) => {
    res.json({
      activeRunId: engine.getActiveRunId(),
      runs: engine.listRuns(),
    });
  });

  app.post('/api/v1/runs', (req, res) => {
    try {
      const scenarioId = (req.body?.scenarioId ?? 'controlled_backtracking') as AvScenarioId;
      const sc = getAvScenarioById(scenarioId);
      const config: AvRunConfig = {
        scenarioId: sc.id,
        vehicleCallsign: req.body?.vehicleCallsign ? String(req.body.vehicleCallsign) : undefined,
        customOriginJunctionId: req.body?.customOriginJunctionId
          ? String(req.body.customOriginJunctionId)
          : undefined,
        customDestinationJunctionId: req.body?.customDestinationJunctionId
          ? String(req.body.customDestinationJunctionId)
          : undefined,
        startHour: Number(req.body?.startHour ?? sc.startHour),
        startMinute: Number(req.body?.startMinute ?? sc.startMinute),
        dayType: normalizeDayType(req.body?.dayType ?? sc.dayType),
        season: (req.body?.season ?? sc.season) as Season,
        weather: (req.body?.weather ?? sc.weather) as WeatherCondition,
        backtrackingEnabled:
          typeof req.body?.backtrackingEnabled === 'boolean'
            ? req.body.backtrackingEnabled
            : sc.defaultBacktrackingEnabled,
        minSavingThresholdSec: Number(req.body?.minSavingThresholdSec ?? sc.defaultMinSavingSec),
        backtrackHysteresisPct: Number(req.body?.backtrackHysteresisPct ?? 8),
        staleThresholdSec: Number(req.body?.staleThresholdSec ?? sc.defaultStaleThresholdSec),
        demandMultiplier: Number(req.body?.demandMultiplier ?? 1.0),
        freezeCostsAtDecisionTime: Boolean(req.body?.freezeCostsAtDecisionTime ?? false),
        hopHorizonMode:
          req.body?.hopHorizonMode === 'topological_2hop' ? 'topological_2hop' : 'distance_macro_2hop',
        minHopMeters: Number(req.body?.minHopMeters ?? 800),
      };
      const snapshot = engine.createRun(config, true);
      res.status(201).json(snapshot);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create run' });
    }
  });

  app.get('/api/v1/runs/:runId', (req, res) => {
    const snap = engine.getSnapshot(req.params.runId);
    if (!snap) {
      res.status(404).json({ error: 'Run not found' });
      return;
    }
    res.json(snap);
  });

  app.delete('/api/v1/runs/:runId', (req, res) => {
    const deleted = engine.deleteRun(req.params.runId);
    if (!deleted) {
      res.status(404).json({ error: 'Run not found' });
      return;
    }
    res.json({ deleted: true, activeRunId: engine.getActiveRunId() });
  });

  app.post('/api/v1/runs/:runId/step', (req, res) => {
    try {
      const snap = engine.stepRun(req.params.runId);
      res.json(snap);
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : 'Step failed' });
    }
  });

  app.post('/api/v1/runs/:runId/step-junction', (req, res) => {
    try {
      const snap = engine.stepToNextJunction(req.params.runId);
      res.json(snap);
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : 'Step to junction failed' });
    }
  });

  app.post('/api/v1/runs/:runId/config', (req, res) => {
    try {
      const snap = engine.updateConfig(req.params.runId, req.body ?? {});
      res.json(snap);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Config update failed' });
    }
  });

  app.post('/api/v1/runs/:runId/roads/:roadId/spike', (req, res) => {
    try {
      const extraDelaySec = Number(req.body?.extraDelaySec ?? 180);
      const extraWaitSec = Number(req.body?.extraWaitSec ?? 24);
      const snap = engine.injectRoadSpike(req.params.runId, req.params.roadId, extraDelaySec, extraWaitSec);
      res.json(snap);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Spike injection failed' });
    }
  });

  app.post('/api/v1/runs/:runId/roads/:roadId/stale', (req, res) => {
    try {
      const snap = engine.toggleRoadStale(req.params.runId, req.params.roadId);
      res.json(snap);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Stale toggle failed' });
    }
  });

  app.post('/api/v1/runs/:runId/roads/:roadId/close', (req, res) => {
    try {
      const reason = String(req.body?.reason ?? 'Confirmed edge-server road closure');
      const snap = engine.closeRoad(req.params.runId, req.params.roadId, reason);
      res.json(snap);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Close road failed' });
    }
  });

  app.post('/api/v1/runs/:runId/roads/:roadId/restore', (req, res) => {
    try {
      const snap = engine.restoreRoad(req.params.runId, req.params.roadId);
      res.json(snap);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Restore road failed' });
    }
  });

  app.post('/api/v1/runs/:runId/fault-preset', (req, res) => {
    try {
      const preset = String(req.body?.preset ?? 'SPIKE_AHEAD') as
        | 'SPIKE_AHEAD'
        | 'BRIEF_RED_LIGHT'
        | 'STALE_HOP1'
        | 'BLOCK_ONWARD'
        | 'CLEAR_ALL';
      const snap = engine.applyFaultPreset(req.params.runId, preset);
      res.json(snap);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Fault preset failed' });
    }
  });

  app.post('/api/v1/compare', (req, res) => {
    try {
      const scenarioId = (req.body?.scenarioId ?? 'controlled_backtracking') as AvScenarioId;
      const result = engine.runComparison(scenarioId, req.body?.overrides);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Comparison failed' });
    }
  });

  app.get('/api/v1/runs/:runId/events', (req, res) => {
    const afterSeq = Number(req.query.afterSeq ?? 0);
    res.json({ events: engine.getEvents(req.params.runId, afterSeq) });
  });

  app.get('/api/v1/runs/:runId/history', (req, res) => {
    res.json({ history: engine.getHistory(req.params.runId) });
  });

  app.get('/api/v1/runs/:runId/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const unsub = engine.subscribe(req.params.runId, (event, snapshot) => {
      res.write(`data: ${JSON.stringify({ event, snapshot })}\n\n`);
    });

    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 15000);

    req.on('close', () => {
      clearInterval(keepAlive);
      unsub();
    });
  });

  // Serve MapLibre GL's self-contained ES module worker directly
  const distDir = path.resolve(__dirname, 'dist');
  const distWorkerPath = path.join(distDir, 'maplibre-gl-worker.mjs');
  const nodeModulesWorkerPath = path.resolve(
    __dirname,
    'node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs'
  );
  app.get('/maplibre-gl-worker.mjs', (_req, res) => {
    const workerFile = fs.existsSync(distWorkerPath) ? distWorkerPath : nodeModulesWorkerPath;
    res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.sendFile(workerFile);
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GeoPulse AV routing server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
