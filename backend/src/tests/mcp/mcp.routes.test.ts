import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import express from 'express';
import request from 'supertest';
import { describe, it, expect, beforeEach } from 'vitest';
import db, { generateId } from '../../database';
import oauthRoutes from '../../mcp/oauth.routes';
import mcpRoutes from '../../mcp/mcp.routes';
import { OAuthService } from '../../mcp/oauth.service';
import { GameService } from '../../services/game.service';

function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use('/', oauthRoutes);
  app.use('/mcp', mcpRoutes);
  return app;
}

function parseSseOrJson(res: request.Response): any {
  if (res.headers['content-type']?.includes('text/event-stream')) {
    const dataLine = res.text
      .split('\n')
      .find(line => line.startsWith('data: '));
    return dataLine ? JSON.parse(dataLine.slice(6)) : null;
  }
  return res.body;
}

describe('MCP Streamable HTTP Endpoint (/mcp)', () => {
  const app = createTestApp();
  let accessToken: string;

  beforeEach(() => {
    const userId = generateId();
    db.prepare(`INSERT INTO users (id, username, password, name) VALUES (?, ?, ?, ?)`).run(
      userId,
      'player1',
      bcrypt.hashSync('pass1234', 4),
      '测试用户'
    );

    const meId = generateId();
    const friendId = generateId();
    db.prepare(`INSERT INTO players (id, user_id, name, is_me) VALUES (?, ?, ?, 1)`).run(meId, userId, '我');
    db.prepare(`INSERT INTO players (id, user_id, name, is_me) VALUES (?, ?, ?, 0)`).run(friendId, userId, '张三');

    const locId = generateId();
    db.prepare(`INSERT INTO locations (id, user_id, name, is_default) VALUES (?, ?, ?, 1)`).run(locId, userId, '老地方');

    const gtId = generateId();
    db.prepare(`INSERT INTO game_types (id, user_id, name) VALUES (?, ?, ?)`).run(gtId, userId, '血战');

    const crId = generateId();
    db.prepare(`INSERT INTO location_chip_rates (id, location_id, game_type_id, chip_rate, is_default) VALUES (?, ?, ?, 10, 1)`).run(
      crId,
      locId,
      gtId
    );

    GameService.createGame({
      userId,
      locationId: locId,
      gameTypeId: gtId,
      chipRateId: crId,
      playerIds: [meId, friendId],
      myScore: 30,
      note: '手气不错',
      createdAt: '2026-11-15T20:30:00',
    });

    // Issue OAuth token via service
    const client = OAuthService.registerClient({
      client_name: 'Test MCP Client',
      redirect_uris: ['https://gemini.google.com/cb'],
      token_endpoint_auth_method: 'none',
    });
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const code = OAuthService.createAuthorizationCode({
      clientId: client.client_id,
      userId,
      redirectUri: 'https://gemini.google.com/cb',
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
    });
    const tokens = OAuthService.exchangeAuthorizationCode({
      code,
      clientId: client.client_id,
      redirectUri: 'https://gemini.google.com/cb',
      codeVerifier: verifier,
    });
    accessToken = tokens.access_token;
  });

  it('lists all 10 read-only tools and executes business + SQL tools', async () => {
    const listRes = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${accessToken}`)
      .set('Accept', 'application/json, text/event-stream')
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: {},
      });

    expect(listRes.status).toBe(200);
    const listPayload = parseSseOrJson(listRes);
    const toolNames = listPayload.result.tools.map((t: any) => t.name);
    expect(toolNames).toEqual(
      expect.arrayContaining([
        'get_metadata',
        'get_daily_stats',
        'get_monthly_stats',
        'get_annual_stats',
        'query_games',
        'get_player_performance',
        'get_combination_stats',
        'get_losing_streaks',
        'get_afternoon_evening_correlation',
        'run_readonly_sql',
      ])
    );
    expect(toolNames).toHaveLength(10);

    // Call query_games by locationName + playerNames
    const queryRes = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${accessToken}`)
      .set('Accept', 'application/json, text/event-stream')
      .send({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'query_games',
          arguments: {
            locationName: '老地方',
            playerNames: ['张三'],
          },
        },
      });

    expect(queryRes.status).toBe(200);
    const queryPayload = parseSseOrJson(queryRes);
    const queryData = JSON.parse(queryPayload.result.content[0].text);
    expect(queryData.totalMatchedGames).toBe(1);
    expect(queryData.summary.overall.totalChips).toBe(300);
    expect(queryData.games[0].note).toBe('手气不错');

    // Call run_readonly_sql
    const sqlRes = await request(app)
      .post('/mcp')
      .set('Authorization', `Bearer ${accessToken}`)
      .set('Accept', 'application/json, text/event-stream')
      .send({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'run_readonly_sql',
          arguments: {
            sql: 'SELECT COUNT(*) as cnt, SUM(chips) as total_chips FROM player_records WHERE chips IS NOT NULL',
          },
        },
      });

    expect(sqlRes.status).toBe(200);
    const sqlPayload = parseSseOrJson(sqlRes);
    const sqlData = JSON.parse(sqlPayload.result.content[0].text);
    expect(sqlData.rows[0]).toEqual({ cnt: 1, total_chips: 300 });
  });

  it('returns 405 for GET and DELETE in stateless mode', async () => {
    const getRes = await request(app)
      .get('/mcp')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(getRes.status).toBe(405);

    const delRes = await request(app)
      .delete('/mcp')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(delRes.status).toBe(405);
  });
});
