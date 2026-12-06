import { describe, it, expect, beforeEach } from 'vitest';
import db, { generateId } from '../../database';
import { executeUserScopedReadOnlySql, validateReadOnlySql } from '../../mcp/sql-sandbox';

describe('MCP Read-Only SQL Sandbox', () => {
  let userA: string;
  let userB: string;

  beforeEach(() => {
    userA = generateId();
    userB = generateId();
    db.prepare(`INSERT INTO users (id, username, password) VALUES (?, ?, ?)`).run(userA, 'userA', 'hashA');
    db.prepare(`INSERT INTO users (id, username, password) VALUES (?, ?, ?)`).run(userB, 'userB', 'hashB');

    const locA = generateId();
    const locB = generateId();
    db.prepare(`INSERT INTO locations (id, user_id, name) VALUES (?, ?, ?)`).run(locA, userA, 'A茶楼');
    db.prepare(`INSERT INTO locations (id, user_id, name) VALUES (?, ?, ?)`).run(locB, userB, 'B茶楼');

    const meA = generateId();
    const meB = generateId();
    db.prepare(`INSERT INTO players (id, user_id, name, is_me) VALUES (?, ?, ?, 1)`).run(meA, userA, '我A');
    db.prepare(`INSERT INTO players (id, user_id, name, is_me) VALUES (?, ?, ?, 1)`).run(meB, userB, '我B');

    const gameA = generateId();
    const gameB = generateId();
    // 02:30 -> logical_date 2026-10-31, time_slot lateNight
    db.prepare(`INSERT INTO games (id, user_id, location_id, is_complete, note, created_at) VALUES (?, ?, ?, 1, ?, ?)`).run(
      gameA,
      userA,
      locA,
      'A的对局',
      '2026-11-01T02:30:00'
    );
    db.prepare(`INSERT INTO games (id, user_id, location_id, is_complete, note, created_at) VALUES (?, ?, ?, 1, ?, ?)`).run(
      gameB,
      userB,
      locB,
      'B的机密对局',
      '2026-11-01T20:00:00'
    );

    db.prepare(`INSERT INTO player_records (id, game_id, player_id, score, chips, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(
      generateId(),
      gameA,
      meA,
      25,
      250,
      '2026-11-01T02:30:00'
    );
    db.prepare(`INSERT INTO player_records (id, game_id, player_id, score, chips, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(
      generateId(),
      gameB,
      meB,
      99,
      990,
      '2026-11-01T20:00:00'
    );
  });

  it('rejects non-SELECT, multi-statement, comments, write keywords, and sensitive tables', () => {
    expect(() => validateReadOnlySql('DELETE FROM games')).toThrow();
    expect(() => validateReadOnlySql('UPDATE games SET note = "x"')).toThrow();
    expect(() => validateReadOnlySql('INSERT INTO players VALUES ("1","a",0,"now")')).toThrow();
    expect(() => validateReadOnlySql('SELECT 1; DROP TABLE games')).toThrow();
    expect(() => validateReadOnlySql('SELECT * FROM games -- comment')).toThrow();
    expect(() => validateReadOnlySql('SELECT * FROM games /* comment */')).toThrow();
    expect(() => validateReadOnlySql('SELECT * FROM users')).toThrow();
    expect(() => validateReadOnlySql('SELECT * FROM oauth_tokens')).toThrow();
    expect(() => validateReadOnlySql('SELECT * FROM sqlite_master')).toThrow();
    expect(() => validateReadOnlySql('PRAGMA table_info(games)')).toThrow();
  });

  it('isolates data strictly to the authenticated user and computes logical_date and time_slot', () => {
    const res = executeUserScopedReadOnlySql(
      userA,
      `SELECT g.note, g.logical_date, g.time_slot, l.name as location, pr.chips
       FROM games g
       JOIN locations l ON g.location_id = l.id
       JOIN player_records pr ON pr.game_id = g.id
       JOIN players p ON pr.player_id = p.id
       WHERE p.is_me = 1`
    );

    expect(res.rowCount).toBe(1);
    expect(res.truncated).toBe(false);
    expect(res.rows[0]).toEqual({
      note: 'A的对局',
      logical_date: '2026-10-31',
      time_slot: 'lateNight',
      location: 'A茶楼',
      chips: 250,
    });
  });

  it('supports CTEs and enforces row truncation cap', () => {
    const res = executeUserScopedReadOnlySql(
      userA,
      `WITH nums(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM nums WHERE n < 10) SELECT n FROM nums`,
      3
    );
    expect(res.rowCount).toBe(3);
    expect(res.truncated).toBe(true);
    expect(res.rows.map(r => r.n)).toEqual([1, 2, 3]);
  });
});
