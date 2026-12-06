import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import express from 'express';
import request from 'supertest';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import db, { generateId } from '../../database';
import oauthRoutes from '../../mcp/oauth.routes';
import mcpRoutes from '../../mcp/mcp.routes';
import { OAuthService } from '../../mcp/oauth.service';

function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use('/', oauthRoutes);
  app.use('/mcp', mcpRoutes);
  return app;
}

function createPkcePair() {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

describe('MCP OAuth 2.1 Flow', () => {
  const app = createTestApp();
  let userId: string;

  beforeEach(() => {
    process.env.MCP_PUBLIC_URL = 'https://griffin.example.com';
    delete process.env.MCP_ALLOWED_REDIRECT_HOSTS;

    userId = generateId();
    const hash = bcrypt.hashSync('secret123', 4);
    db.prepare(`INSERT INTO users (id, username, password, name) VALUES (?, ?, ?, ?)`).run(
      userId,
      'alice',
      hash,
      'Alice'
    );
  });

  afterEach(() => {
    delete process.env.MCP_PUBLIC_URL;
    delete process.env.MCP_ALLOWED_REDIRECT_HOSTS;
  });

  it('serves RFC 9728 and RFC 8414 well-known metadata', async () => {
    const prRes = await request(app).get('/.well-known/oauth-protected-resource');
    expect(prRes.status).toBe(200);
    expect(prRes.body.resource).toBe('https://griffin.example.com/mcp');
    expect(prRes.body.authorization_servers).toEqual(['https://griffin.example.com']);

    const asRes = await request(app).get('/.well-known/oauth-authorization-server');
    expect(asRes.status).toBe(200);
    expect(asRes.body.issuer).toBe('https://griffin.example.com');
    expect(asRes.body.authorization_endpoint).toBe('https://griffin.example.com/oauth/authorize');
    expect(asRes.body.token_endpoint).toBe('https://griffin.example.com/oauth/token');
    expect(asRes.body.registration_endpoint).toBe('https://griffin.example.com/oauth/register');
    expect(asRes.body.code_challenge_methods_supported).toEqual(['S256']);
  });

  it('returns 401 with WWW-Authenticate resource_metadata on unauthenticated /mcp', async () => {
    const res = await request(app).post('/mcp').send({ jsonrpc: '2.0', method: 'ping', id: 1 });
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toContain(
      'resource_metadata="https://griffin.example.com/.well-known/oauth-protected-resource"'
    );
  });

  it('enforces redirect_uri validation and optional host allowlist during DCR', async () => {
    const badHttp = await request(app)
      .post('/oauth/register')
      .send({ client_name: 'Bad', redirect_uris: ['http://evil.example.com/cb'] });
    expect(badHttp.status).toBe(400);

    process.env.MCP_ALLOWED_REDIRECT_HOSTS = 'google.com';
    const disallowed = await request(app)
      .post('/oauth/register')
      .send({ client_name: 'Other', redirect_uris: ['https://other.example.com/cb'] });
    expect(disallowed.status).toBe(400);

    const allowed = await request(app)
      .post('/oauth/register')
      .send({ client_name: 'Gemini', redirect_uris: ['https://gemini.google.com/oauth/callback'] });
    expect(allowed.status).toBe(201);
    expect(allowed.body.client_id).toMatch(/^mcp_client_/);
  });

  it('completes full PKCE authorization_code, refresh rotation, reuse detection, and revocation', async () => {
    // 1. Register client
    const reg = await request(app)
      .post('/oauth/register')
      .send({
        client_name: 'Gemini Web Chat',
        redirect_uris: ['https://vertexaisearch.cloud.google.com/oauth-redirect'],
        token_endpoint_auth_method: 'none',
      });
    expect(reg.status).toBe(201);
    const clientId = reg.body.client_id;
    const redirectUri = 'https://vertexaisearch.cloud.google.com/oauth-redirect';
    const { verifier, challenge } = createPkcePair();

    // 2. GET /oauth/authorize renders HTML consent form
    const page = await request(app).get('/oauth/authorize').query({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      state: 'xyz-state',
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });
    expect(page.status).toBe(200);
    expect(page.text).toContain('Gemini Web Chat');

    // 3. Wrong password returns 401 HTML
    const badLogin = await request(app)
      .post('/oauth/authorize')
      .type('form')
      .send({
        client_id: clientId,
        redirect_uri: redirectUri,
        state: 'xyz-state',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        username: 'alice',
        password: 'wrong-password',
        action: 'approve',
      });
    expect(badLogin.status).toBe(401);
    expect(badLogin.text).toContain('用户名或密码错误');

    // 4. Deny redirects with access_denied
    const denyRes = await request(app)
      .post('/oauth/authorize')
      .type('form')
      .send({
        client_id: clientId,
        redirect_uri: redirectUri,
        state: 'xyz-state',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        action: 'deny',
      });
    expect(denyRes.status).toBe(302);
    expect(denyRes.headers.location).toContain('error=access_denied');
    expect(denyRes.headers.location).toContain('state=xyz-state');

    // 5. Valid login redirects with authorization code
    const okLogin = await request(app)
      .post('/oauth/authorize')
      .type('form')
      .send({
        client_id: clientId,
        redirect_uri: redirectUri,
        state: 'xyz-state',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        username: 'alice',
        password: 'secret123',
        action: 'approve',
      });
    expect(okLogin.status).toBe(302);
    const callbackUrl = new URL(okLogin.headers.location);
    const code = callbackUrl.searchParams.get('code');
    expect(code).toBeTruthy();
    expect(callbackUrl.searchParams.get('state')).toBe('xyz-state');

    // 6. Wrong PKCE verifier fails
    const badPkce = await request(app)
      .post('/oauth/token')
      .type('form')
      .send({
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        redirect_uri: redirectUri,
        code_verifier: 'a'.repeat(43),
      });
    expect(badPkce.status).toBe(400);
    expect(badPkce.body.error).toBe('invalid_grant');

    // 7. Correct PKCE verifier returns access + refresh token
    const tokenRes = await request(app)
      .post('/oauth/token')
      .type('form')
      .send({
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      });
    expect(tokenRes.status).toBe(200);
    expect(tokenRes.body.access_token).toMatch(/^grf_at_/);
    expect(tokenRes.body.refresh_token).toMatch(/^grf_rt_/);
    expect(tokenRes.body.expires_in).toBe(3600);

    // 8. Authorization code cannot be replayed
    const replay = await request(app)
      .post('/oauth/token')
      .type('form')
      .send({
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      });
    expect(replay.status).toBe(400);

    // 9. Refresh token rotation
    const refresh1 = await request(app)
      .post('/oauth/token')
      .type('form')
      .send({
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token: tokenRes.body.refresh_token,
      });
    expect(refresh1.status).toBe(200);
    expect(refresh1.body.access_token).not.toBe(tokenRes.body.access_token);
    expect(refresh1.body.refresh_token).not.toBe(tokenRes.body.refresh_token);

    // 10. Reusing old refresh token revokes the entire family
    const reuse = await request(app)
      .post('/oauth/token')
      .type('form')
      .send({
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token: tokenRes.body.refresh_token,
      });
    expect(reuse.status).toBe(400);
    expect(OAuthService.verifyAccessToken(refresh1.body.access_token)).toBeNull();
  });
});
