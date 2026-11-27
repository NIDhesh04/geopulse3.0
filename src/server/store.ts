import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { DatabaseSync } from 'node:sqlite';
import type { ComparisonResult } from '../types/domain.ts';

/* ==========================================================================
   GeoPulse SQLite Persistence Layer (Node 22 built-in node:sqlite)
   Persists simulation runs, events, A/B comparisons, and live edge/GPS
   telemetry logs in data/geopulse.db so state survives server restarts.
   ========================================================================== */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../../data');
const DB_PATH = process.env.GEOPULSE_DB_PATH || path.join(DATA_DIR, 'geopulse.db');

export interface PersistedRunRow {
  runId: string;
  callsign: string;
  scenarioId: string;
  status: string;
  tick: number;
  createdAt: string;
  updatedAt: string;
  stateJson: string;
}

export interface PersistedComparisonRow {
  id: number;
  scenarioId: string;
  configSummary: string;
  timeSavedSec: number;
  verdict: string;
  createdAt: string;
  result: ComparisonResult;
}

export class GeoPulseStore {
  private db: DatabaseSync;

  constructor(dbPath = DB_PATH) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS runs (
        run_id TEXT PRIMARY KEY,
        callsign TEXT NOT NULL,
        scenario_id TEXT NOT NULL,
        status TEXT NOT NULL,
        tick INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        state_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS comparisons (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        scenario_id TEXT NOT NULL,
        config_summary TEXT NOT NULL,
        time_saved_sec REAL NOT NULL,
        verdict TEXT NOT NULL,
        created_at TEXT NOT NULL,
        result_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS telemetry_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL,
        source TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        received_at TEXT NOT NULL
      );
    `);
  }

  public saveRun(row: Omit<PersistedRunRow, 'updatedAt'>): void {
    const stmt = this.db.prepare(`
      INSERT INTO runs (run_id, callsign, scenario_id, status, tick, created_at, updated_at, state_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(run_id) DO UPDATE SET
        callsign = excluded.callsign,
        scenario_id = excluded.scenario_id,
        status = excluded.status,
        tick = excluded.tick,
        updated_at = excluded.updated_at,
        state_json = excluded.state_json
    `);
    stmt.run(
      row.runId,
      row.callsign,
      row.scenarioId,
      row.status,
      row.tick,
      row.createdAt,
      new Date().toISOString(),
      row.stateJson
    );
  }

  public loadAllRuns(limit = 30): PersistedRunRow[] {
    const stmt = this.db.prepare(`
      SELECT run_id, callsign, scenario_id, status, tick, created_at, updated_at, state_json
      FROM runs
      ORDER BY updated_at ASC
      LIMIT ?
    `);
    const rows = stmt.all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      runId: String(r.run_id),
      callsign: String(r.callsign),
      scenarioId: String(r.scenario_id),
      status: String(r.status),
      tick: Number(r.tick),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      stateJson: String(r.state_json),
    }));
  }

  public deleteRun(runId: string): boolean {
    const stmt = this.db.prepare('DELETE FROM runs WHERE run_id = ?');
    const res = stmt.run(runId);
    return Number(res.changes) > 0;
  }

  public saveComparison(result: ComparisonResult): number {
    const stmt = this.db.prepare(`
      INSERT INTO comparisons (scenario_id, config_summary, time_saved_sec, verdict, created_at, result_json)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const res = stmt.run(
      result.scenarioId,
      result.configSummary,
      result.timeSavedSec,
      result.verdict,
      new Date().toISOString(),
      JSON.stringify(result)
    );
    return Number(res.lastInsertRowid);
  }

  public listComparisons(limit = 20): PersistedComparisonRow[] {
    const stmt = this.db.prepare(`
      SELECT id, scenario_id, config_summary, time_saved_sec, verdict, created_at, result_json
      FROM comparisons
      ORDER BY id DESC
      LIMIT ?
    `);
    const rows = stmt.all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r.id),
      scenarioId: String(r.scenario_id),
      configSummary: String(r.config_summary),
      timeSavedSec: Number(r.time_saved_sec),
      verdict: String(r.verdict),
      createdAt: String(r.created_at),
      result: JSON.parse(String(r.result_json)) as ComparisonResult,
    }));
  }

  public logTelemetry(runId: string, source: string, payload: unknown): void {
    const stmt = this.db.prepare(`
      INSERT INTO telemetry_log (run_id, source, payload_json, received_at)
      VALUES (?, ?, ?, ?)
    `);
    stmt.run(runId, source, JSON.stringify(payload), new Date().toISOString());
  }

  public getStats(): { runCount: number; comparisonCount: number; telemetryCount: number; dbPath: string } {
    const r = this.db.prepare('SELECT COUNT(*) as c FROM runs').get() as { c: number };
    const cmp = this.db.prepare('SELECT COUNT(*) as c FROM comparisons').get() as { c: number };
    const tel = this.db.prepare('SELECT COUNT(*) as c FROM telemetry_log').get() as { c: number };
    return {
      runCount: Number(r.c),
      comparisonCount: Number(cmp.c),
      telemetryCount: Number(tel.c),
      dbPath: DB_PATH,
    };
  }
}
