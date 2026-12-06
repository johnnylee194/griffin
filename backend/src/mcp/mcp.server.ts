import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { StatsService } from '../services/stats.service';
import { getLogicalDateString } from '../utils/time';
import { McpQueryService } from './mcp.service';
import {
  DEFAULT_SQL_ROWS,
  MAX_SQL_ROWS,
  SANDBOX_SCHEMA_DESCRIPTION,
  executeUserScopedReadOnlySql,
} from './sql-sandbox';

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

function toToolResult(data: unknown) {
  return {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

function toToolError(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: `Error: ${message}`,
      },
    ],
  };
}

const SERVER_INSTRUCTIONS = `
Griffin 是个人棋牌/麻将对局战绩与盈亏统计系统（严格只读访问）。
核心业务规则：
1. 逻辑日期日切为东八区 08:00:00：00:00:00 ~ 08:00:00 之间的对局归属到前一天。
2. 时段划分（带 +1 小时宽限）：
   - morning (上午场): 08:00:01 ~ 13:00:00
   - afternoon (下午场): 13:00:01 ~ 19:00:00
   - evening (晚上场): 19:00:01 ~ 次日 01:00:00
   - lateNight (凌晨场): 01:00:01 ~ 08:00:00
3. 计分口径：score 为分数（番/分），chips 为实际盈亏金额（score * chipRate）。所有统计均围绕标记 is_me=1 的“我”。
4. 推荐调用顺序：先调用 get_metadata 了解可用玩家、地点、玩法和时间跨度；常规问题优先使用结构化业务工具，极复杂的自定义聚合再使用 run_readonly_sql 兜底。
`.trim();

export function createGriffinMcpServer(userId: string): McpServer {
  const server = new McpServer(
    {
      name: 'griffin-mcp',
      version: '1.0.0',
    },
    {
      instructions: SERVER_INSTRUCTIONS,
    }
  );

  // 1. Metadata
  server.registerTool(
    'get_metadata',
    {
      title: '获取基础配置与数据概览',
      description: '获取当前用户的玩家列表（含“我”）、地点、玩法、倍率配置、自定义筛选器，以及总对局数和最早/最新逻辑日期。回答具体问题前可优先调用。',
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => {
      try {
        return toToolResult(McpQueryService.getMetadata(userId));
      } catch (err) {
        return toToolError(err);
      }
    }
  );

  // 2. Daily battle stats
  server.registerTool(
    'get_daily_stats',
    {
      title: '获取当日战绩',
      description: '获取指定逻辑日期（YYYY-MM-DD，默认今天）的战绩汇总，含总盈亏、上午/下午/晚上/凌晨分时段盈亏及当日对局明细。',
      inputSchema: {
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('逻辑日期 YYYY-MM-DD，不填默认为今日逻辑日期'),
        locationId: z.string().optional().describe('地点 ID（可选）'),
        locationName: z.string().optional().describe('地点名称，支持精确或模糊匹配（可选）'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ date, locationId, locationName }) => {
      try {
        const resolvedLoc = McpQueryService.resolveLocationId(userId, locationId, locationName);
        const targetDate = date || getLogicalDateString();
        const stats = StatsService.getDailyBattleStats(userId, targetDate, resolvedLoc);
        return toToolResult(stats);
      } catch (err) {
        return toToolError(err);
      }
    }
  );

  // 3. Monthly stats
  server.registerTool(
    'get_monthly_stats',
    {
      title: '获取月度统计',
      description: '获取指定年月的月度战绩统计，含总盈亏/胜率、四时段拆分、按地点/按玩法拆分、以及每日累计盈亏曲线。',
      inputSchema: {
        year: z.number().int().min(2000).max(2100).optional().describe('公历年份，默认今年'),
        month: z.number().int().min(1).max(12).optional().describe('公历月份 1-12，默认本月'),
        locationId: z.string().optional().describe('地点 ID（可选）'),
        locationName: z.string().optional().describe('地点名称（可选）'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ year, month, locationId, locationName }) => {
      try {
        const today = getLogicalDateString().split('-').map(Number);
        const y = year ?? today[0];
        const m = month ?? today[1];
        const resolvedLoc = McpQueryService.resolveLocationId(userId, locationId, locationName);
        const stats = StatsService.getMonthlyStats(userId, y, m, resolvedLoc);
        return toToolResult(stats);
      } catch (err) {
        return toToolError(err);
      }
    }
  );

  // 4. Annual stats (solar or lunar)
  server.registerTool(
    'get_annual_stats',
    {
      title: '获取年度统计（公历/农历）',
      description: '获取指定公历年或农历年的年度统计（总盈亏、胜率、按月趋势、分时段、按地点/玩法统计）。',
      inputSchema: {
        year: z.number().int().min(2000).max(2100).optional().describe('年份，默认今年'),
        calendar: z.enum(['solar', 'lunar']).optional().describe('历法：solar（公历，默认）或 lunar（农历）'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ year, calendar }) => {
      try {
        const y = year ?? Number(getLogicalDateString().slice(0, 4));
        const isLunar = calendar === 'lunar';
        const stats = StatsService.getAnnualStats(userId, y, isLunar);
        return toToolResult(stats);
      } catch (err) {
        return toToolError(err);
      }
    }
  );

  // 5. Flexible multi-dimensional game query + detailed stats
  server.registerTool(
    'query_games',
    {
      title: '多维筛选对局与详细统计',
      description: '按逻辑日期范围、地点、玩法、同桌玩家（需同时在场）、时段、备注关键词自由组合筛选对局，返回详细聚合统计（总胜率、总分、总盈亏、最大单局/单日输赢、分时段与按日统计）以及匹配的对局明细。',
      inputSchema: {
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('起始逻辑日期 YYYY-MM-DD（含）'),
        endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('结束逻辑日期 YYYY-MM-DD（含）'),
        locationId: z.string().optional().describe('地点 ID'),
        locationName: z.string().optional().describe('地点名称（支持精确或唯一模糊匹配）'),
        gameTypeId: z.string().optional().describe('玩法 ID'),
        gameTypeName: z.string().optional().describe('玩法名称（支持精确或唯一模糊匹配）'),
        playerIds: z.array(z.string()).optional().describe('同桌玩家 ID 列表（AND 关系）'),
        playerNames: z.array(z.string()).optional().describe('同桌玩家名称列表（AND 关系）'),
        timeSlot: z.enum(['morning', 'afternoon', 'evening', 'lateNight']).optional().describe('时段筛选'),
        noteKeyword: z.string().optional().describe('备注关键词模糊匹配'),
        limit: z.number().int().min(0).max(200).optional().describe('返回的对局明细条数上限，默认 50，最大 200'),
        includeGames: z.boolean().optional().describe('是否返回对局明细列表，默认 true；仅需聚合统计时可设为 false'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async (args) => {
      try {
        const result = McpQueryService.queryGames(userId, args);
        return toToolResult(result);
      } catch (err) {
        return toToolError(err);
      }
    }
  );

  // 6. Player performance
  server.registerTool(
    'get_player_performance',
    {
      title: '单人同桌胜率与盈亏',
      description: '统计每位牌友在场时“我”的场次、胜率、总分/总盈亏及场均盈亏（按同桌场次降序）。',
      inputSchema: {
        playerName: z.string().optional().describe('按玩家名称模糊过滤（可选，不填返回全部玩家）'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ playerName }) => {
      try {
        return toToolResult(McpQueryService.getPlayerPerformance(userId, playerName));
      } catch (err) {
        return toToolError(err);
      }
    }
  );

  // 7. Double / Triple player combination stats
  server.registerTool(
    'get_combination_stats',
    {
      title: '双人/三人牌友组合胜率',
      description: '统计指定双人组合（size=2）或三人组合（size=3，四人局）与“我”同桌时的胜率与盈亏。',
      inputSchema: {
        size: z.union([z.literal(2), z.literal(3)]).describe('组合人数：2（双人组合）或 3（三人组合/四人局）'),
        minGames: z.number().int().min(1).optional().describe('最少同桌场次过滤，默认 1'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ size, minGames }) => {
      try {
        const stats = McpQueryService.getCombinationStats(userId, size, minGames ?? 1);
        return toToolResult(stats.slice(0, 50));
      } catch (err) {
        return toToolError(err);
      }
    }
  );

  // 8. Losing streaks & bankroll suggestions
  server.registerTool(
    'get_losing_streaks',
    {
      title: '连输统计与建议准备金额',
      description: '分析按逻辑日期汇总的连输记录（最长连输天数、最大连输金额、历史连输列表）及基于历史亏损分位数（50%/75%/90%/95%/99%）的建议准备金额。',
      inputSchema: {
        locationId: z.string().optional().describe('地点 ID（可选）'),
        locationName: z.string().optional().describe('地点名称（可选）'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ locationId, locationName }) => {
      try {
        return toToolResult(McpQueryService.getLosingStreaks(userId, locationId, locationName));
      } catch (err) {
        return toToolError(err);
      }
    }
  );

  // 9. Afternoon-Evening correlation
  server.registerTool(
    'get_afternoon_evening_correlation',
    {
      title: '下午场与晚上场战绩关联分析',
      description: '分析在指定地点下午场赢或输达到某分数阈值后，当天晚上场的胜率与盈亏。',
      inputSchema: {
        locationId: z.string().optional().describe('地点 ID（与 locationName 二选一）'),
        locationName: z.string().optional().describe('地点名称（与 locationId 二选一）'),
        threshold: z.number().int().min(0).describe('下午场分数阈值（正整数，如 20）'),
        scoreType: z.enum(['win', 'lose']).describe('下午场盈亏类型：win（赢）或 lose（输）'),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ locationId, locationName, threshold, scoreType }) => {
      try {
        return toToolResult(
          McpQueryService.getAfternoonEveningCorrelation(userId, {
            locationId,
            locationName,
            threshold,
            scoreType,
          })
        );
      } catch (err) {
        return toToolError(err);
      }
    }
  );

  // 10. Restricted user-scoped read-only SQL sandbox
  server.registerTool(
    'run_readonly_sql',
    {
      title: '受限只读 SQL 查询（兜底工具）',
      description: `在仅包含当前用户数据的隔离只读 SQLite 沙箱中执行单条 SELECT/WITH 查询，用于回答现有业务工具无法直接覆盖的复杂统计问题（如按星期几分组、自定义分布等）。\n\n${SANDBOX_SCHEMA_DESCRIPTION}`,
      inputSchema: {
        sql: z.string().min(1).describe('单条只读 SQLite SELECT 或 WITH 查询语句（禁止注释和多语句）'),
        maxRows: z.number().int().min(1).max(MAX_SQL_ROWS).optional().describe(`最多返回行数，默认 ${DEFAULT_SQL_ROWS}，上限 ${MAX_SQL_ROWS}`),
      },
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ sql, maxRows }) => {
      try {
        const result = executeUserScopedReadOnlySql(userId, sql, maxRows ?? DEFAULT_SQL_ROWS);
        return toToolResult(result);
      } catch (err) {
        return toToolError(err);
      }
    }
  );

  return server;
}
