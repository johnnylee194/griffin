import db from '../database';
import { GameService } from '../services/game.service';
import { StatsService } from '../services/stats.service';
import {
  TimeSlot,
  getLogicalDateString,
  getLogicalTimestampRange,
  getTimeSlot,
} from '../utils/time';

export class McpQueryService {
  static resolveLocationId(userId: string, locationId?: string, locationName?: string): string | undefined {
    if (locationId) {
      const loc = db.prepare(`SELECT id FROM locations WHERE id = ? AND user_id = ?`).get(locationId, userId) as any;
      if (!loc) throw new Error(`未找到地点 ID: ${locationId}`);
      return loc.id;
    }
    if (locationName) {
      const exact = db.prepare(`SELECT id FROM locations WHERE name = ? AND user_id = ?`).get(locationName, userId) as any;
      if (exact) return exact.id;
      const fuzzy = db.prepare(`SELECT id, name FROM locations WHERE name LIKE ? AND user_id = ?`).all(`%${locationName}%`, userId) as any[];
      if (fuzzy.length === 1) return fuzzy[0].id;
      if (fuzzy.length > 1) {
        throw new Error(`地点名称 "${locationName}" 匹配到多个地点：${fuzzy.map(l => l.name).join('、')}，请指定更准确的名称`);
      }
      throw new Error(`未找到名称包含 "${locationName}" 的地点`);
    }
    return undefined;
  }

  static resolveGameTypeId(userId: string, gameTypeId?: string, gameTypeName?: string): string | undefined {
    if (gameTypeId) {
      const gt = db.prepare(`SELECT id FROM game_types WHERE id = ? AND user_id = ?`).get(gameTypeId, userId) as any;
      if (!gt) throw new Error(`未找到玩法 ID: ${gameTypeId}`);
      return gt.id;
    }
    if (gameTypeName) {
      const exact = db.prepare(`SELECT id FROM game_types WHERE name = ? AND user_id = ?`).get(gameTypeName, userId) as any;
      if (exact) return exact.id;
      const fuzzy = db.prepare(`SELECT id, name FROM game_types WHERE name LIKE ? AND user_id = ?`).all(`%${gameTypeName}%`, userId) as any[];
      if (fuzzy.length === 1) return fuzzy[0].id;
      if (fuzzy.length > 1) {
        throw new Error(`玩法名称 "${gameTypeName}" 匹配到多个玩法：${fuzzy.map(g => g.name).join('、')}，请指定更准确的名称`);
      }
      throw new Error(`未找到名称包含 "${gameTypeName}" 的玩法`);
    }
    return undefined;
  }

  static resolvePlayerIds(userId: string, playerIds?: string[], playerNames?: string[]): string[] {
    const resolved = new Set<string>();
    if (playerIds && playerIds.length > 0) {
      for (const pid of playerIds) {
        const p = db.prepare(`SELECT id FROM players WHERE id = ? AND user_id = ?`).get(pid, userId) as any;
        if (!p) throw new Error(`未找到玩家 ID: ${pid}`);
        resolved.add(p.id);
      }
    }
    if (playerNames && playerNames.length > 0) {
      for (const name of playerNames) {
        const exact = db.prepare(`SELECT id FROM players WHERE name = ? AND user_id = ?`).get(name, userId) as any;
        if (exact) {
          resolved.add(exact.id);
          continue;
        }
        const fuzzy = db.prepare(`SELECT id, name FROM players WHERE name LIKE ? AND user_id = ?`).all(`%${name}%`, userId) as any[];
        if (fuzzy.length === 1) {
          resolved.add(fuzzy[0].id);
        } else if (fuzzy.length > 1) {
          throw new Error(`玩家名称 "${name}" 匹配到多个玩家：${fuzzy.map(p => p.name).join('、')}，请指定更准确的名称`);
        } else {
          throw new Error(`未找到名称包含 "${name}" 的玩家`);
        }
      }
    }
    return Array.from(resolved);
  }

  static getMetadata(userId: string) {
    const user = db.prepare(`SELECT id, username, name FROM users WHERE id = ?`).get(userId) as any;
    const players = db.prepare(`
      SELECT id, name, is_me as isMe FROM players WHERE user_id = ? ORDER BY is_me DESC, name ASC
    `).all(userId) as any[];
    const locations = db.prepare(`
      SELECT id, name, is_default as isDefault FROM locations WHERE user_id = ? ORDER BY is_default DESC, name ASC
    `).all(userId) as any[];
    const gameTypes = db.prepare(`
      SELECT id, name FROM game_types WHERE user_id = ? ORDER BY name ASC
    `).all(userId) as any[];
    const chipRates = db.prepare(`
      SELECT lcr.id, l.name as locationName, gt.name as gameTypeName, lcr.chip_rate as chipRate, lcr.is_default as isDefault, lcr.note
      FROM location_chip_rates lcr
      JOIN locations l ON lcr.location_id = l.id
      LEFT JOIN game_types gt ON lcr.game_type_id = gt.id
      WHERE l.user_id = ?
      ORDER BY l.name ASC, gt.name ASC, lcr.chip_rate ASC
    `).all(userId) as any[];
    const customFilters = db.prepare(`
      SELECT id, name, start_date as startDate, end_date as endDate, location_ids as locationIds, player_ids as playerIds, game_type_ids as gameTypeIds
      FROM custom_filters WHERE user_id = ? ORDER BY updated_at DESC
    `).all(userId) as any[];
    const summary = db.prepare(`
      SELECT COUNT(*) as totalGames, MIN(created_at) as earliestGameAt, MAX(created_at) as latestGameAt
      FROM games WHERE user_id = ?
    `).get(userId) as any;

    return {
      user: user ? { username: user.username, name: user.name } : null,
      todayLogicalDate: getLogicalDateString(),
      dataSummary: {
        totalGames: summary?.totalGames || 0,
        earliestLogicalDate: summary?.earliestGameAt ? getLogicalDateString(summary.earliestGameAt) : null,
        latestLogicalDate: summary?.latestGameAt ? getLogicalDateString(summary.latestGameAt) : null,
      },
      players: players.map(p => ({ id: p.id, name: p.name, isMe: Boolean(p.isMe) })),
      locations: locations.map(l => ({ id: l.id, name: l.name, isDefault: Boolean(l.isDefault) })),
      gameTypes,
      chipRates: chipRates.map(c => ({ ...c, isDefault: Boolean(c.isDefault) })),
      customFilters: customFilters.map(f => ({
        id: f.id,
        name: f.name,
        startDate: f.startDate,
        endDate: f.endDate,
        locationIds: f.locationIds ? JSON.parse(f.locationIds) : [],
        playerIds: f.playerIds ? JSON.parse(f.playerIds) : [],
        gameTypeIds: f.gameTypeIds ? JSON.parse(f.gameTypeIds) : [],
      })),
    };
  }

  static queryGames(
    userId: string,
    params: {
      startDate?: string;
      endDate?: string;
      locationId?: string;
      locationName?: string;
      gameTypeId?: string;
      gameTypeName?: string;
      playerIds?: string[];
      playerNames?: string[];
      timeSlot?: TimeSlot;
      noteKeyword?: string;
      limit?: number;
      includeGames?: boolean;
    }
  ) {
    const mePlayer = db.prepare(`SELECT id FROM players WHERE is_me = 1 AND user_id = ?`).get(userId) as any;
    if (!mePlayer) {
      throw new Error('当前用户尚未创建"我"这个玩家');
    }

    const resolvedLocationId = this.resolveLocationId(userId, params.locationId, params.locationName);
    const resolvedGameTypeId = this.resolveGameTypeId(userId, params.gameTypeId, params.gameTypeName);
    const resolvedPlayerIds = this.resolvePlayerIds(userId, params.playerIds, params.playerNames);

    const conditions: string[] = ['g.user_id = ?'];
    const sqlParams: any[] = [userId];

    if (params.startDate || params.endDate) {
      const s = params.startDate || '1970-01-01';
      const e = params.endDate || '2099-12-31';
      const range = getLogicalTimestampRange(s, e);
      conditions.push('g.created_at >= ? AND g.created_at <= ?');
      sqlParams.push(range.startTimestamp, range.endTimestamp);
    }

    if (resolvedLocationId) {
      conditions.push('g.location_id = ?');
      sqlParams.push(resolvedLocationId);
    }

    if (resolvedGameTypeId) {
      conditions.push('g.game_type_id = ?');
      sqlParams.push(resolvedGameTypeId);
    }

    if (params.noteKeyword) {
      conditions.push('g.note LIKE ?');
      sqlParams.push(`%${params.noteKeyword}%`);
    }

    let rows = db.prepare(`
      SELECT
        g.id,
        g.location_id,
        g.game_type_id,
        g.chip_rate_id,
        g.note,
        g.created_at,
        l.name as location_name,
        gt.name as game_type_name,
        lcr.chip_rate
      FROM games g
      LEFT JOIN locations l ON g.location_id = l.id
      LEFT JOIN game_types gt ON g.game_type_id = gt.id
      LEFT JOIN location_chip_rates lcr ON g.chip_rate_id = lcr.id
      WHERE ${conditions.join(' AND ')}
      ORDER BY g.created_at DESC
    `).all(...sqlParams) as any[];

    if (params.timeSlot) {
      rows = rows.filter(g => getTimeSlot(g.created_at) === params.timeSlot);
    }

    const recordsByGame = GameService.getRecordsByGameIds(rows.map(g => g.id));

    if (resolvedPlayerIds.length > 0) {
      rows = rows.filter(g => {
        const gamePlayerIds = (recordsByGame.get(g.id) || []).map(r => r.player_id);
        return resolvedPlayerIds.every(pid => gamePlayerIds.includes(pid));
      });
    }

    const analysis = StatsService.computeDetailedAnalysis(rows, recordsByGame, mePlayer.id);
    const limit = Math.max(0, Math.min(params.limit ?? 50, 200));
    const includeGames = params.includeGames !== false;

    const compactGames = includeGames
      ? rows.slice(0, limit).map(g => {
          const recs = recordsByGame.get(g.id) || [];
          const myRec = recs.find(r => r.player_id === mePlayer.id);
          return {
            id: g.id,
            logicalDate: getLogicalDateString(g.created_at),
            timeSlot: getTimeSlot(g.created_at),
            createdAt: g.created_at,
            locationName: g.location_name,
            gameTypeName: g.game_type_name || null,
            chipRate: g.chip_rate ?? null,
            myScore: myRec?.score ?? null,
            myChips: myRec?.chips ?? null,
            players: recs.map(r => r.player_name),
            note: g.note || null,
          };
        })
      : [];

    return {
      totalMatchedGames: rows.length,
      returnedGamesCount: compactGames.length,
      summary: {
        overall: analysis.overall,
        morning: analysis.morning,
        afternoon: analysis.afternoon,
        evening: analysis.evening,
        lateNight: analysis.lateNight,
      },
      dailyStats: analysis.dailyStats.slice(0, 60),
      games: compactGames,
    };
  }

  private static loadCompleteGamesWithRecords(userId: string) {
    const rows = db.prepare(`
      SELECT pr.game_id, pr.player_id, pr.chips, pr.score, p.name, p.is_me
      FROM games g
      JOIN player_records pr ON pr.game_id = g.id
      JOIN players p ON pr.player_id = p.id
      WHERE g.is_complete = 1 AND g.user_id = ?
      ORDER BY g.created_at DESC, g.rowid ASC, pr.rowid ASC
    `).all(userId) as Array<{
      game_id: string;
      player_id: string;
      chips: number | null;
      score: number | null;
      name: string;
      is_me: number;
    }>;

    const games: typeof rows[] = [];
    let currentGameId: string | null = null;
    let current: typeof rows = [];
    for (const row of rows) {
      if (row.game_id !== currentGameId) {
        if (currentGameId !== null) games.push(current);
        currentGameId = row.game_id;
        current = [];
      }
      current.push(row);
    }
    if (currentGameId !== null) games.push(current);
    return games;
  }

  static getPlayerPerformance(userId: string, playerName?: string) {
    const mePlayer = db.prepare('SELECT id FROM players WHERE is_me = 1 AND user_id = ?').get(userId) as any;
    if (!mePlayer) {
      throw new Error('当前用户尚未创建"我"这个玩家');
    }

    const games = this.loadCompleteGamesWithRecords(userId);
    const statsMap: Record<string, { playerName: string; wins: number; total: number; totalScore: number; totalChips: number }> = {};

    for (const records of games) {
      const myRecord = records.find(r => r.is_me === 1);
      if (!myRecord) continue;
      const isWin = (myRecord.chips ?? 0) > 0;

      for (const record of records) {
        if (record.is_me === 1) continue;
        if (!statsMap[record.player_id]) {
          statsMap[record.player_id] = {
            playerName: record.name,
            wins: 0,
            total: 0,
            totalScore: 0,
            totalChips: 0,
          };
        }
        statsMap[record.player_id].total++;
        if (isWin) statsMap[record.player_id].wins++;
        statsMap[record.player_id].totalScore += myRecord.score || 0;
        statsMap[record.player_id].totalChips += myRecord.chips || 0;
      }
    }

    let result = Object.entries(statsMap)
      .map(([playerId, s]) => ({
        playerId,
        playerName: s.playerName,
        totalGames: s.total,
        wins: s.wins,
        losses: s.total - s.wins,
        winRate: s.total > 0 ? Math.round((s.wins / s.total) * 100) : 0,
        totalScore: s.totalScore,
        totalChips: s.totalChips,
        avgScorePerGame: s.total > 0 ? Math.round(s.totalScore / s.total) : 0,
        avgChipsPerGame: s.total > 0 ? Math.round(s.totalChips / s.total) : 0,
      }))
      .sort((a, b) => b.totalGames - a.totalGames);

    if (playerName) {
      result = result.filter(r => r.playerName.includes(playerName));
    }
    return result;
  }

  static getCombinationStats(userId: string, size: 2 | 3, minGames: number = 1) {
    const mePlayer = db.prepare('SELECT id FROM players WHERE is_me = 1 AND user_id = ?').get(userId) as any;
    if (!mePlayer) {
      throw new Error('当前用户尚未创建"我"这个玩家');
    }

    const games = this.loadCompleteGamesWithRecords(userId);
    const map: Record<string, { playerNames: string[]; wins: number; total: number; totalScore: number; totalChips: number }> = {};

    for (const records of games) {
      const myRecord = records.find(r => r.is_me === 1);
      if (!myRecord) continue;
      const isWin = (myRecord.chips ?? 0) > 0;
      const others = records
        .filter(r => r.is_me !== 1)
        .map(r => ({ id: r.player_id, name: r.name }));

      if (size === 2) {
        if (others.length < 2) continue;
        for (let i = 0; i < others.length; i++) {
          for (let j = i + 1; j < others.length; j++) {
            const pair = [others[i], others[j]];
            const key = pair.map(p => p.id).sort().join(',');
            if (!map[key]) {
              map[key] = {
                playerNames: pair.map(p => p.name).sort(),
                wins: 0,
                total: 0,
                totalScore: 0,
                totalChips: 0,
              };
            }
            map[key].total++;
            map[key].totalScore += myRecord.score || 0;
            map[key].totalChips += myRecord.chips || 0;
            if (isWin) map[key].wins++;
          }
        }
      } else {
        if (others.length !== 3) continue;
        const key = others.map(p => p.id).sort().join(',');
        if (!map[key]) {
          map[key] = {
            playerNames: others.map(p => p.name).sort(),
            wins: 0,
            total: 0,
            totalScore: 0,
            totalChips: 0,
          };
        }
        map[key].total++;
        map[key].totalScore += myRecord.score || 0;
        map[key].totalChips += myRecord.chips || 0;
        if (isWin) map[key].wins++;
      }
    }

    return Object.entries(map)
      .filter(([, s]) => s.total >= minGames)
      .map(([key, s]) => ({
        playerIds: key.split(','),
        playerNames: s.playerNames,
        totalGames: s.total,
        wins: s.wins,
        losses: s.total - s.wins,
        winRate: s.total > 0 ? Math.round((s.wins / s.total) * 100) : 0,
        totalScore: s.totalScore,
        totalChips: s.totalChips,
        avgScorePerGame: s.total > 0 ? Math.round(s.totalScore / s.total) : 0,
        avgChipsPerGame: s.total > 0 ? Math.round(s.totalChips / s.total) : 0,
      }))
      .sort((a, b) => b.totalGames - a.totalGames);
  }

  static getLosingStreaks(userId: string, locationId?: string, locationName?: string) {
    const mePlayer = db.prepare('SELECT id FROM players WHERE is_me = 1 AND user_id = ?').get(userId) as any;
    if (!mePlayer) {
      throw new Error('当前用户尚未创建"我"这个玩家');
    }

    const resolvedLocationId = this.resolveLocationId(userId, locationId, locationName);
    let query = `
      SELECT g.created_at as createdAt, pr.chips, pr.score
      FROM player_records pr
      JOIN games g ON pr.game_id = g.id
      WHERE pr.player_id = ? AND g.user_id = ?
    `;
    const params: any[] = [mePlayer.id, userId];
    if (resolvedLocationId) {
      query += ' AND g.location_id = ?';
      params.push(resolvedLocationId);
    }
    query += ' ORDER BY g.created_at ASC';

    const rows = db.prepare(query).all(...params) as any[];
    const dailyMap: Record<string, { totalChips: number; totalScore: number; gameCount: number }> = {};
    for (const r of rows) {
      const date = getLogicalDateString(r.createdAt);
      if (!dailyMap[date]) {
        dailyMap[date] = { totalChips: 0, totalScore: 0, gameCount: 0 };
      }
      dailyMap[date].totalChips += r.chips || 0;
      dailyMap[date].totalScore += r.score || 0;
      dailyMap[date].gameCount += 1;
    }

    const sortedDates = Object.keys(dailyMap).sort();
    const dailyStats = sortedDates.map(date => ({
      date,
      totalChips: dailyMap[date].totalChips,
      totalScore: dailyMap[date].totalScore,
      gameCount: dailyMap[date].gameCount,
      lossAmount: dailyMap[date].totalChips < 0 ? Math.abs(dailyMap[date].totalChips) : 0,
      lossScore: dailyMap[date].totalScore < 0 ? Math.abs(dailyMap[date].totalScore) : 0,
    }));

    const losingStreaks: any[] = [];
    let current: any = null;
    for (const stat of dailyStats) {
      if (stat.totalChips < 0) {
        if (!current) {
          current = {
            startDate: stat.date,
            endDate: stat.date,
            days: 1,
            totalLoss: stat.lossAmount,
            totalScoreLoss: stat.lossScore,
            dailyLosses: [stat.lossAmount],
            dailyScoreLosses: [stat.lossScore],
          };
        } else {
          current.endDate = stat.date;
          current.days += 1;
          current.totalLoss += stat.lossAmount;
          current.totalScoreLoss += stat.lossScore;
          current.dailyLosses.push(stat.lossAmount);
          current.dailyScoreLosses.push(stat.lossScore);
        }
      } else if (current) {
        losingStreaks.push(current);
        current = null;
      }
    }
    if (current) losingStreaks.push(current);

    const analysis: any = {
      summary: {
        totalDays: dailyStats.length,
        winDays: dailyStats.filter(s => s.totalChips > 0).length,
        lossDays: dailyStats.filter(s => s.totalChips < 0).length,
        streakCount: losingStreaks.length,
      },
      topStreaks: losingStreaks.sort((a, b) => b.days - a.days).slice(0, 20),
      metrics: null,
      suggestions: null,
    };

    if (losingStreaks.length > 0) {
      const daysList = losingStreaks.map(s => s.days);
      const totalLosses = losingStreaks.map(s => s.totalLoss);
      const allDailyLosses = losingStreaks.flatMap(s => s.dailyLosses);
      const mean = (nums: number[]) => nums.reduce((a, b) => a + b, 0) / nums.length;
      const median = (nums: number[]) => {
        const sorted = [...nums].sort((a, b) => a - b);
        const mid = Math.floor(sorted.length / 2);
        return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
      };
      const percentiles = (values: number[]) => {
        const sorted = [...values].sort((a, b) => a - b);
        const getP = (p: number) => sorted[Math.max(0, Math.min(Math.ceil(sorted.length * (p / 100)) - 1, sorted.length - 1))];
        return { cover50: getP(50), cover75: getP(75), cover90: getP(90), cover95: getP(95), cover99: getP(99) };
      };

      analysis.metrics = {
        minStreakDays: Math.min(...daysList),
        maxStreakDays: Math.max(...daysList),
        avgStreakDays: parseFloat(mean(daysList).toFixed(1)),
        minStreakLossChips: Math.min(...totalLosses),
        maxStreakLossChips: Math.max(...totalLosses),
        avgStreakLossChips: Math.round(mean(totalLosses)),
        medianStreakLossChips: Math.round(median(totalLosses)),
      };
      analysis.suggestions = {
        dailyReserveChips: percentiles(allDailyLosses),
      };
    }

    return analysis;
  }

  static getAfternoonEveningCorrelation(
    userId: string,
    params: { locationId?: string; locationName?: string; threshold: number; scoreType: 'win' | 'lose' }
  ) {
    const mePlayer = db.prepare('SELECT id FROM players WHERE is_me = 1 AND user_id = ?').get(userId) as any;
    if (!mePlayer) {
      throw new Error('当前用户尚未创建"我"这个玩家');
    }
    const resolvedLocationId = this.resolveLocationId(userId, params.locationId, params.locationName);
    if (!resolvedLocationId) {
      throw new Error('请指定 locationId 或 locationName');
    }

    const allRecords = db.prepare(`
      SELECT pr.score, pr.chips, g.created_at as createdAt
      FROM player_records pr
      JOIN games g ON pr.game_id = g.id
      WHERE pr.player_id = ? AND g.user_id = ? AND g.location_id = ? AND pr.score IS NOT NULL
      ORDER BY g.created_at ASC
    `).all(mePlayer.id, userId, resolvedLocationId) as Array<{ score: number; chips: number; createdAt: string }>;

    const gamesByDate: Record<string, { afternoon: typeof allRecords; evening: typeof allRecords }> = {};
    for (const r of allRecords) {
      const date = getLogicalDateString(r.createdAt);
      if (!gamesByDate[date]) gamesByDate[date] = { afternoon: [], evening: [] };
      const slot = getTimeSlot(r.createdAt);
      if (slot === 'afternoon') gamesByDate[date].afternoon.push(r);
      else if (slot === 'evening') gamesByDate[date].evening.push(r);
    }

    const threshold = Math.abs(params.threshold);
    const isWin = params.scoreType === 'win';
    const validDates: string[] = [];

    for (const [date, g] of Object.entries(gamesByDate)) {
      if (g.afternoon.length > 0 && g.evening.length > 0) {
        const matched = g.afternoon.some(r => {
          const absScore = Math.abs(r.score);
          return isWin ? r.score > 0 && absScore >= threshold : r.score < 0 && absScore >= threshold;
        });
        if (matched) validDates.push(date);
      }
    }

    let eveningWins = 0;
    let eveningTotal = 0;
    let eveningChips = 0;
    for (const date of validDates) {
      for (const r of gamesByDate[date].evening) {
        eveningTotal++;
        eveningChips += r.chips || 0;
        if (r.score > 0) eveningWins++;
      }
    }

    return {
      locationId: resolvedLocationId,
      scoreType: params.scoreType,
      threshold,
      validDatesCount: validDates.length,
      eveningStats: {
        totalGames: eveningTotal,
        wins: eveningWins,
        losses: eveningTotal - eveningWins,
        winRate: eveningTotal > 0 ? Math.round((eveningWins / eveningTotal) * 100) : 0,
        totalChips: eveningChips,
      },
      sampleDates: validDates.slice(0, 15),
    };
  }
}
