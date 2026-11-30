import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { simulationClient, type ModelMetadataResponse } from '../services/simulationClient';
import type {
  AvRunConfig,
  AvRunSnapshot,
  AvScenarioDefinition,
  AvScenarioId,
  AvSimEvent,
  ComparisonResult,
  ConnectionHealth,
  RunListItem,
  ThemeMode,
} from '../types/domain';

interface AppContextValue {
  route: string;
  navigate: (path: string) => void;
  theme: ThemeMode;
  setTheme: (mode: ThemeMode) => void;
  cycleTheme: () => void;

  scenarios: AvScenarioDefinition[];
  modelMeta: ModelMetadataResponse | null;
  snapshot: AvRunSnapshot | null;
  runs: RunListItem[];
  selectRun: (runId: string) => Promise<void>;
  events: AvSimEvent[];
  history: AvRunSnapshot[];
  connectionHealth: ConnectionHealth;
  simLoading: boolean;
  simError: string | null;

  isPlaying: boolean;
  playSpeed: number;
  setPlaySpeed: (speed: number) => void;
  togglePlay: () => void;
  pausePlay: () => void;

  createRun: (config: Partial<AvRunConfig>) => Promise<void>;
  resetScenario: (scenarioId?: AvScenarioId) => Promise<void>;
  step1s: () => Promise<void>;
  stepToNextJunction: () => Promise<void>;
  updateConfig: (patch: Partial<AvRunConfig>) => Promise<void>;
  injectRoadSpike: (roadId: string, extraDelaySec?: number, extraWaitSec?: number) => Promise<void>;
  toggleRoadStale: (roadId: string) => Promise<void>;
  closeRoad: (roadId: string, reason?: string) => Promise<void>;
  restoreRoad: (roadId: string) => Promise<void>;
  applyFaultPreset: (
    preset: 'SPIKE_AHEAD' | 'BRIEF_RED_LIGHT' | 'STALE_HOP1' | 'BLOCK_ONWARD' | 'CLEAR_ALL'
  ) => Promise<void>;
  syncTomTomLive: () => Promise<{ applied: number; fromApi: number; fromCache: number }>;
  runComparison: (scenarioId: AvScenarioId, overrides?: Partial<AvRunConfig>) => Promise<ComparisonResult>;
}

const AppContext = createContext<AppContextValue | null>(null);

function parseHashRoute(): string {
  const raw = window.location.hash.replace(/^#/, '');
  if (!raw || raw === '') return '/';
  return raw.startsWith('/') ? raw : `/${raw}`;
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [route, setRoute] = useState<string>(() => parseHashRoute());
  const [theme, setThemeState] = useState<ThemeMode>('dark');

  const [scenarios, setScenarios] = useState<AvScenarioDefinition[]>([]);
  const [modelMeta, setModelMeta] = useState<ModelMetadataResponse | null>(null);
  const [snapshot, setSnapshot] = useState<AvRunSnapshot | null>(null);
  const [runs, setRuns] = useState<RunListItem[]>([]);
  const [events, setEvents] = useState<AvSimEvent[]>([]);
  const [history, setHistory] = useState<AvRunSnapshot[]>([]);
  const [connectionHealth, setConnectionHealth] = useState<ConnectionHealth>('LIVE');
  const [simLoading, setSimLoading] = useState(true);
  const [simError, setSimError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playSpeed, setPlaySpeed] = useState(2);

  const activeRunIdRef = useRef<string | null>(null);
  const lastSeqRef = useRef(0);
  const stepInFlightRef = useRef(false);

  const setTheme = useCallback((mode: ThemeMode) => {
    setThemeState(mode);
    const attr = mode === 'cab-night' ? 'driver-night' : mode;
    document.documentElement.setAttribute('data-theme', attr);
    if (mode === 'light') {
      document.documentElement.classList.remove('dark');
    } else {
      document.documentElement.classList.add('dark');
    }
  }, []);

  useEffect(() => {
    const attr = theme === 'cab-night' ? 'driver-night' : theme;
    document.documentElement.setAttribute('data-theme', attr);
    if (theme === 'light') document.documentElement.classList.remove('dark');
    else document.documentElement.classList.add('dark');
  }, [theme]);

  const cycleTheme = useCallback(() => {
    setTheme(theme === 'dark' ? 'light' : theme === 'light' ? 'cab-night' : 'dark');
  }, [theme, setTheme]);

  const navigate = useCallback((path: string) => {
    const clean = path.startsWith('/') ? path : `/${path}`;
    if (window.location.hash !== `#${clean}`) {
      window.location.hash = clean;
    }
    setRoute(clean);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  useEffect(() => {
    const onHashChange = () => setRoute(parseHashRoute());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const hydrateRun = useCallback(async (runId: string) => {
    setSimLoading(true);
    setSimError(null);
    try {
      const [snap, evs, hist, list] = await Promise.all([
        simulationClient.getSnapshot(runId),
        simulationClient.getEvents(runId, 0),
        simulationClient.getHistory(runId),
        simulationClient.listRuns(),
      ]);
      activeRunIdRef.current = snap.runId;
      lastSeqRef.current = snap.seq;
      setSnapshot(snap);
      setEvents(evs);
      setHistory(hist);
      setRuns(list.runs);
      setConnectionHealth('LIVE');
    } catch (err) {
      setSimError(err instanceof Error ? err.message : 'Unable to load AV simulation state');
    } finally {
      setSimLoading(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [scenarioList, meta, list] = await Promise.all([
          simulationClient.listScenarios(),
          simulationClient.getModelMetadata(),
          simulationClient.listRuns(),
        ]);
        if (!mounted) return;
        setScenarios(scenarioList);
        setModelMeta(meta);
        setRuns(list.runs);
        if (list.activeRunId) {
          await hydrateRun(list.activeRunId);
        } else if (list.runs.length > 0) {
          await hydrateRun(list.runs[0].runId);
        } else {
          const snap = await simulationClient.createRun({ scenarioId: 'controlled_backtracking' });
          if (mounted) await hydrateRun(snap.runId);
        }
      } catch (err) {
        if (mounted) {
          setSimError(err instanceof Error ? err.message : 'Initialization error');
          setSimLoading(false);
        }
      }
    })();
    return () => {
      mounted = false;
    };
  }, [hydrateRun]);

  useEffect(() => {
    const runId = snapshot?.runId;
    if (!runId) return;
    const unsub = simulationClient.subscribe(
      runId,
      ({ event, snapshot: nextSnap }) => {
        setEvents((prev) => (prev.some((e) => e.seq === event.seq) ? prev : [...prev, event]));
        // Skip duplicate full-state render if POST /step already applied this seq
        if (nextSnap.seq > lastSeqRef.current) {
          lastSeqRef.current = nextSnap.seq;
          setSnapshot(nextSnap);
        }
        setHistory((prev) => {
          const last = prev[prev.length - 1];
          if (last && last.tick === nextSnap.tick && last.seq === nextSnap.seq) return prev;
          return [...prev.slice(-60), nextSnap];
        });
      },
      (status) => setConnectionHealth(status)
    );
    return unsub;
  }, [snapshot?.runId]);

  const refreshEventsForRun = useCallback(async (runId: string) => {
    const evs = await simulationClient.getEvents(runId, 0);
    setEvents(evs);
  }, []);

  const step1s = useCallback(async () => {
    const runId = activeRunIdRef.current;
    if (!runId || stepInFlightRef.current) return;
    stepInFlightRef.current = true;
    try {
      const nextSnap = await simulationClient.stepRun(runId);
      lastSeqRef.current = Math.max(lastSeqRef.current, nextSnap.seq);
      setSnapshot(nextSnap);
      if (nextSnap.status === 'COMPLETED' || nextSnap.status === 'STOPPED_BLOCKED') {
        setIsPlaying(false);
      }
    } catch (err) {
      setIsPlaying(false);
      setSimError(err instanceof Error ? err.message : 'Step failed');
    } finally {
      stepInFlightRef.current = false;
    }
  }, []);

  const stepToNextJunction = useCallback(async () => {
    const runId = activeRunIdRef.current;
    if (!runId || stepInFlightRef.current) return;
    setIsPlaying(false);
    stepInFlightRef.current = true;
    try {
      const nextSnap = await simulationClient.stepToNextJunction(runId);
      lastSeqRef.current = Math.max(lastSeqRef.current, nextSnap.seq);
      setSnapshot(nextSnap);
      await refreshEventsForRun(runId);
    } catch (err) {
      setSimError(err instanceof Error ? err.message : 'Step to junction failed');
    } finally {
      stepInFlightRef.current = false;
    }
  }, [refreshEventsForRun]);

  // Sequential playback loop: waits for each step to finish before scheduling the next
  // so slow networks / Render free-tier latency never stack concurrent requests.
  useEffect(() => {
    if (!isPlaying) return;
    let cancelled = false;
    let timerId: number | null = null;
    const targetIntervalMs = Math.max(180, Math.round(1000 / playSpeed));

    const runLoop = async () => {
      const started = performance.now();
      await step1s();
      if (cancelled) return;
      const elapsed = performance.now() - started;
      const nextDelay = Math.max(40, targetIntervalMs - elapsed);
      timerId = window.setTimeout(runLoop, nextDelay);
    };

    timerId = window.setTimeout(runLoop, 60);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [isPlaying, playSpeed, step1s]);

  const createRun = useCallback(
    async (config: Partial<AvRunConfig>) => {
      setIsPlaying(false);
      setSimError(null);
      const snap = await simulationClient.createRun(config);
      await hydrateRun(snap.runId);
    },
    [hydrateRun]
  );

  const resetScenario = useCallback(
    async (scenarioId?: AvScenarioId) => {
      const targetId = scenarioId ?? snapshot?.config.scenarioId ?? 'controlled_backtracking';
      await createRun({ scenarioId: targetId });
    },
    [snapshot?.config.scenarioId, createRun]
  );

  const updateConfig = useCallback(
    async (patch: Partial<AvRunConfig>) => {
      const runId = activeRunIdRef.current;
      if (!runId) return;
      const snap = await simulationClient.updateConfig(runId, patch);
      setSnapshot(snap);
      await refreshEventsForRun(runId);
    },
    [refreshEventsForRun]
  );

  const injectRoadSpike = useCallback(
    async (roadId: string, extraDelaySec = 180, extraWaitSec = 24) => {
      const runId = activeRunIdRef.current;
      if (!runId) return;
      const snap = await simulationClient.injectRoadSpike(runId, roadId, extraDelaySec, extraWaitSec);
      setSnapshot(snap);
      await refreshEventsForRun(runId);
    },
    [refreshEventsForRun]
  );

  const toggleRoadStale = useCallback(
    async (roadId: string) => {
      const runId = activeRunIdRef.current;
      if (!runId) return;
      const snap = await simulationClient.toggleRoadStale(runId, roadId);
      setSnapshot(snap);
      await refreshEventsForRun(runId);
    },
    [refreshEventsForRun]
  );

  const closeRoad = useCallback(
    async (roadId: string, reason?: string) => {
      const runId = activeRunIdRef.current;
      if (!runId) return;
      const snap = await simulationClient.closeRoad(runId, roadId, reason);
      setSnapshot(snap);
      await refreshEventsForRun(runId);
    },
    [refreshEventsForRun]
  );

  const restoreRoad = useCallback(
    async (roadId: string) => {
      const runId = activeRunIdRef.current;
      if (!runId) return;
      const snap = await simulationClient.restoreRoad(runId, roadId);
      setSnapshot(snap);
      await refreshEventsForRun(runId);
    },
    [refreshEventsForRun]
  );

  const applyFaultPreset = useCallback(
    async (preset: 'SPIKE_AHEAD' | 'BRIEF_RED_LIGHT' | 'STALE_HOP1' | 'BLOCK_ONWARD' | 'CLEAR_ALL') => {
      const runId = activeRunIdRef.current;
      if (!runId) return;
      const snap = await simulationClient.applyFaultPreset(runId, preset);
      setSnapshot(snap);
      await refreshEventsForRun(runId);
    },
    [refreshEventsForRun]
  );

  const syncTomTomLive = useCallback(async () => {
    const runId = activeRunIdRef.current ?? undefined;
    const res = await simulationClient.syncTomTomLive(runId);
    setSnapshot(res.snapshot);
    if (runId) await refreshEventsForRun(runId);
    return { applied: res.applied, fromApi: res.fromApi, fromCache: res.fromCache };
  }, [refreshEventsForRun]);

  const runComparison = useCallback(
    async (scenarioId: AvScenarioId, overrides?: Partial<AvRunConfig>) => {
      return simulationClient.runComparison(scenarioId, overrides);
    },
    []
  );

  return (
    <AppContext.Provider
      value={{
        route,
        navigate,
        theme,
        setTheme,
        cycleTheme,
        scenarios,
        modelMeta,
        snapshot,
        runs,
        selectRun: hydrateRun,
        events,
        history,
        connectionHealth,
        simLoading,
        simError,
        isPlaying,
        playSpeed,
        setPlaySpeed,
        togglePlay: () => setIsPlaying((p) => !p),
        pausePlay: () => setIsPlaying(false),
        createRun,
        resetScenario,
        step1s,
        stepToNextJunction,
        updateConfig,
        injectRoadSpike,
        toggleRoadStale,
        closeRoad,
        restoreRoad,
        applyFaultPreset,
        syncTomTomLive,
        runComparison,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
