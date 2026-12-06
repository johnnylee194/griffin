import Database from 'better-sqlite3';
import db from '../database';
import { getLogicalDateString, getTimeSlot } from '../utils/time';

export const MAX_SQL_ROWS = 200;
export const DEFAULT_SQL_ROWS = 100;

const FORBIDDEN_KEYWORDS = [
  'INSERT',
  'UPDATE',
  'DELETE',
  'DROP',
  'ALTER',
  'CREATE',
  'REPLACE',
  'ATTACH',
  'DETACH',
  'PRAGMA',
  'VACUUM',
  'REINDEX',
  'BEGIN',
  'COMMIT',
  'ROLLBACK',
  'SAVEPOINT',
  'RELEASE',
  'TRIGGER',
  'TRANSACTION',
];

const FORBIDDEN_IDENTIFIERS = [
  'users',
  'oauth_clients',
  'oauth_codes',
  'oauth_tokens',
  'sqlite_master',
  'sqlite_schema',
  'sqlite_temp_master',
  'sqlite_temp_schema',
];

export const SANDBOX_SCHEMA_DESCRIPTION = `
Available read-only tables (automatically scoped to the current authenticated user):
- players (id, name, is_me [1 for "me", 0 for others], created_at)
- locations (id, name, is_default, created_at)
- game_types (id, name, created_at)
- location_game_types (id, location_id, game_type_id, is_default)
- location_chip_rates (id, location_id, game_type_id, chip_rate, is_default, note)
- games (id, location_id, game_type_id, chip_rate_id, is_complete, note, created_at, updated_at, logical_date [YYYY-MM-DD with 08:00 cutoff], time_slot ['morning'|'afternoon'|'evening'|'lateNight'])
- player_records (id, game_id, player_id, score [nullable for non-me], chips [nullable for non-me], created_at)
- custom_filters (id, name, start_date, end_date, location_ids, player_ids, game_type_ids)
`.trim();

export function validateReadOnlySql(rawSql: string): string {
  if (!rawSql || typeof rawSql !== 'string') {
    throw new Error('SQL query is required');
  }

  // Strip a single trailing semicolon and outer whitespace
  const trimmed = rawSql.trim().replace(/;+\s*$/, '').trim();
  if (!trimmed) {
    throw new Error('SQL query is empty');
  }

  // Disallow comments to prevent keyword smuggling
  if (/--|\/\*/.test(trimmed)) {
    throw new Error('SQL comments (-- or /* */) are not allowed');
  }

  // Disallow multiple statements
  if (trimmed.includes(';')) {
    throw new Error('Multiple SQL statements are not allowed');
  }

  // Must start with SELECT or WITH
  if (!/^(SELECT|WITH)\b/i.test(trimmed)) {
    throw new Error('Only SELECT or WITH (CTE) read-only queries are allowed');
  }

  // Strip string literals before keyword scanning so e.g. note LIKE '%delete%' is allowed
  const withoutStrings = trimmed.replace(/'(?:''|[^'])*'/g, "''");

  for (const kw of FORBIDDEN_KEYWORDS) {
    const regex = new RegExp(`\\b${kw}\\b`, 'i');
    if (regex.test(withoutStrings)) {
      throw new Error(`Forbidden SQL keyword: ${kw}`);
    }
  }

  for (const ident of FORBIDDEN_IDENTIFIERS) {
    const regex = new RegExp(`\\b${ident}\\b`, 'i');
    if (regex.test(withoutStrings)) {
      throw new Error(`Access to table/object "${ident}" is not allowed`);
    }
  }

  return trimmed;
}

export interface SqlSandboxResult {
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  truncated: boolean;
}

/**
 * 在临时内存 SQLite 中仅装载当前 userId 的业务数据并开启 PRAGMA query_only = ON，
 * 物理隔离不同用户数据，且绝不接触生产库写入或敏感表（users / oauth_*）。
 */
export function executeUserScopedReadOnlySql(
  userId: string,
  rawSql: string,
  maxRows: number = DEFAULT_SQL_ROWS
): SqlSandboxResult {
  const sql = validateReadOnlySql(rawSql);
  const cappedLimit = Math.max(1, Math.min(Math.floor(maxRows || DEFAULT_SQL_ROWS), MAX_SQL_ROWS));

  const sandbox = new Database(':memory:');
  try {
    sandbox.exec(`
      CREATE TABLE players (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        is_me INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE locations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        is_default INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE game_types (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE location_game_types (
        id TEXT PRIMARY KEY,
        location_id TEXT NOT NULL,
        game_type_id TEXT NOT NULL,
        is_default INTEGER NOT NULL
      );
      CREATE TABLE location_chip_rates (
        id TEXT PRIMARY KEY,
        location_id TEXT NOT NULL,
        game_type_id TEXT,
        chip_rate INTEGER NOT NULL,
        is_default INTEGER NOT NULL,
        note TEXT
      );
      CREATE TABLE games (
        id TEXT PRIMARY KEY,
        location_id TEXT NOT NULL,
        game_type_id TEXT,
        chip_rate_id TEXT,
        is_complete INTEGER NOT NULL,
        note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        logical_date TEXT NOT NULL,
        time_slot TEXT NOT NULL
      );
      CREATE TABLE player_records (
        id TEXT PRIMARY KEY,
        game_id TEXT NOT NULL,
        player_id TEXT NOT NULL,
        score INTEGER,
        chips INTEGER,
        created_at TEXT NOT NULL
      );
      CREATE TABLE custom_filters (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        start_date TEXT,
        end_date TEXT,
        location_ids TEXT,
        player_ids TEXT,
        game_type_ids TEXT
      );
    `);

    const players = db.prepare(`
      SELECT id, name, is_me, created_at FROM players WHERE user_id = ?
    `).all(userId) as any[];
    const locations = db.prepare(`
      SELECT id, name, is_default, created_at FROM locations WHERE user_id = ?
    `).all(userId) as any[];
    const gameTypes = db.prepare(`
      SELECT id, name, created_at FROM game_types WHERE user_id = ?
    `).all(userId) as any[];
    const locationGameTypes = db.prepare(`
      SELECT lgt.id, lgt.location_id, lgt.game_type_id, lgt.is_default
      FROM location_game_types lgt
      JOIN locations l ON lgt.location_id = l.id
      WHERE l.user_id = ?
    `).all(userId) as any[];
    const chipRates = db.prepare(`
      SELECT lcr.id, lcr.location_id, lcr.game_type_id, lcr.chip_rate, lcr.is_default, lcr.note
      FROM location_chip_rates lcr
      JOIN locations l ON lcr.location_id = l.id
      WHERE l.user_id = ?
    `).all(userId) as any[];
    const games = db.prepare(`
      SELECT id, location_id, game_type_id, chip_rate_id, is_complete, note, created_at, updated_at
      FROM games
      WHERE user_id = ?
    `).all(userId) as any[];
    const records = db.prepare(`
      SELECT pr.id, pr.game_id, pr.player_id, pr.score, pr.chips, pr.created_at
      FROM player_records pr
      JOIN games g ON pr.game_id = g.id
      WHERE g.user_id = ?
    `).all(userId) as any[];
    const filters = db.prepare(`
      SELECT id, name, start_date, end_date, location_ids, player_ids, game_type_ids
      FROM custom_filters
      WHERE user_id = ?
    `).all(userId) as any[];

    const loadTx = sandbox.transaction(() => {
      const insPlayer = sandbox.prepare(`INSERT INTO players VALUES (?, ?, ?, ?)`);
      for (const r of players) insPlayer.run(r.id, r.name, r.is_me, r.created_at);

      const insLoc = sandbox.prepare(`INSERT INTO locations VALUES (?, ?, ?, ?)`);
      for (const r of locations) insLoc.run(r.id, r.name, r.is_default, r.created_at);

      const insGt = sandbox.prepare(`INSERT INTO game_types VALUES (?, ?, ?)`);
      for (const r of gameTypes) insGt.run(r.id, r.name, r.created_at);

      const insLgt = sandbox.prepare(`INSERT INTO location_game_types VALUES (?, ?, ?, ?)`);
      for (const r of locationGameTypes) insLgt.run(r.id, r.location_id, r.game_type_id, r.is_default);

      const insCr = sandbox.prepare(`INSERT INTO location_chip_rates VALUES (?, ?, ?, ?, ?, ?)`);
      for (const r of chipRates) insCr.run(r.id, r.location_id, r.game_type_id, r.chip_rate, r.is_default, r.note);

      const insGame = sandbox.prepare(`INSERT INTO games VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const g of games) {
        insGame.run(
          g.id,
          g.location_id,
          g.game_type_id,
          g.chip_rate_id,
          g.is_complete,
          g.note,
          g.created_at,
          g.updated_at,
          getLogicalDateString(g.created_at),
          getTimeSlot(g.created_at)
        );
      }

      const insRec = sandbox.prepare(`INSERT INTO player_records VALUES (?, ?, ?, ?, ?, ?)`);
      for (const r of records) insRec.run(r.id, r.game_id, r.player_id, r.score, r.chips, r.created_at);

      const insFilter = sandbox.prepare(`INSERT INTO custom_filters VALUES (?, ?, ?, ?, ?, ?, ?)`);
      for (const f of filters) {
        insFilter.run(f.id, f.name, f.start_date, f.end_date, f.location_ids, f.player_ids, f.game_type_ids);
      }
    });
    loadTx();

    // Lock sandbox to strict read-only before running user query
    sandbox.pragma('query_only = ON');

    const stmt = sandbox.prepare(sql);
    if (!stmt.reader) {
      throw new Error('Query must return rows (read-only SELECT)');
    }

    const columns = stmt.columns().map(c => c.name);
    const rows: Record<string, unknown>[] = [];
    let truncated = false;

    for (const row of stmt.iterate()) {
      if (rows.length >= cappedLimit) {
        truncated = true;
        break;
      }
      rows.push(row as Record<string, unknown>);
    }

    return {
      columns,
      rows,
      rowCount: rows.length,
      truncated,
    };
  } finally {
    sandbox.close();
  }
}
