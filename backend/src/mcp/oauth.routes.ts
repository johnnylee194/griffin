import express, { Request, Response } from 'express';
import { MCP_SCOPE_READ, getPublicBaseUrl } from './config';
import { OAuthError, OAuthService } from './oauth.service';

const router = express.Router();

// Support application/x-www-form-urlencoded for OAuth authorize form & token endpoint
router.use(express.urlencoded({ extended: false }));

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildAuthServerMetadata(baseUrl: string) {
  return {
    issuer: baseUrl,
    authorization_endpoint: `${baseUrl}/oauth/authorize`,
    token_endpoint: `${baseUrl}/oauth/token`,
    registration_endpoint: `${baseUrl}/oauth/register`,
    revocation_endpoint: `${baseUrl}/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    scopes_supported: [MCP_SCOPE_READ],
  };
}

function buildProtectedResourceMetadata(baseUrl: string) {
  return {
    resource: `${baseUrl}/mcp`,
    authorization_servers: [baseUrl],
    scopes_supported: [MCP_SCOPE_READ],
    bearer_methods_supported: ['header'],
  };
}

// RFC 9728 Protected Resource Metadata
router.get('/.well-known/oauth-protected-resource', (req: Request, res: Response) => {
  res.json(buildProtectedResourceMetadata(getPublicBaseUrl(req)));
});

router.get('/.well-known/oauth-protected-resource/mcp', (req: Request, res: Response) => {
  res.json(buildProtectedResourceMetadata(getPublicBaseUrl(req)));
});

// RFC 8414 Authorization Server Metadata (+ OIDC discovery alias)
router.get('/.well-known/oauth-authorization-server', (req: Request, res: Response) => {
  res.json(buildAuthServerMetadata(getPublicBaseUrl(req)));
});

router.get('/.well-known/openid-configuration', (req: Request, res: Response) => {
  res.json(buildAuthServerMetadata(getPublicBaseUrl(req)));
});

// RFC 7591 Dynamic Client Registration
router.post('/oauth/register', (req: Request, res: Response) => {
  try {
    const client = OAuthService.registerClient(req.body || {});
    res.status(201).json(client);
  } catch (err) {
    if (err instanceof OAuthError) {
      return res.status(err.statusCode).json({
        error: err.error,
        error_description: err.errorDescription,
      });
    }
    console.error('OAuth client registration failed:', err);
    res.status(500).json({ error: 'server_error', error_description: 'Client registration failed' });
  }
});

function renderAuthorizePage(params: {
  clientName: string;
  redirectHost: string;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scope: string;
  resource: string;
  username?: string;
  errorMessage?: string;
}): string {
  const errorBlock = params.errorMessage
    ? `<div class="error">${escapeHtml(params.errorMessage)}</div>`
    : '';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>授权访问 Griffin 数据</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
      background: #f5f7fb;
      color: #1f2937;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
    }
    .card {
      width: 100%;
      max-width: 420px;
      background: #ffffff;
      border-radius: 16px;
      box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08);
      padding: 28px 24px;
    }
    .badge {
      display: inline-block;
      font-size: 12px;
      font-weight: 600;
      color: #1d4ed8;
      background: #eff6ff;
      padding: 4px 10px;
      border-radius: 999px;
      margin-bottom: 12px;
    }
    h1 {
      margin: 0 0 8px;
      font-size: 20px;
      line-height: 1.3;
    }
    .subtitle {
      margin: 0 0 18px;
      font-size: 14px;
      color: #4b5563;
      line-height: 1.5;
    }
    .scope-box {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      padding: 12px 14px;
      margin-bottom: 18px;
      font-size: 13px;
      color: #334155;
      line-height: 1.6;
    }
    .scope-box strong { color: #0f172a; }
    .error {
      background: #fef2f2;
      border: 1px solid #fecaca;
      color: #b91c1c;
      border-radius: 8px;
      padding: 10px 12px;
      font-size: 13px;
      margin-bottom: 16px;
    }
    label {
      display: block;
      font-size: 13px;
      font-weight: 600;
      margin-bottom: 6px;
      color: #374151;
    }
    input[type="text"], input[type="password"] {
      width: 100%;
      padding: 10px 12px;
      border: 1px solid #d1d5db;
      border-radius: 8px;
      font-size: 15px;
      margin-bottom: 14px;
      outline: none;
    }
    input:focus {
      border-color: #2563eb;
      box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.12);
    }
    .actions {
      display: flex;
      gap: 10px;
      margin-top: 6px;
    }
    button {
      flex: 1;
      padding: 11px 14px;
      border-radius: 8px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      border: none;
    }
    .btn-primary {
      background: #2563eb;
      color: #fff;
    }
    .btn-primary:hover { background: #1d4ed8; }
    .btn-secondary {
      background: #f1f5f9;
      color: #475569;
    }
    .btn-secondary:hover { background: #e2e8f0; }
    .meta {
      margin-top: 14px;
      font-size: 12px;
      color: #94a3b8;
      word-break: break-all;
    }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">Griffin MCP 只读授权</span>
    <h1>授权 ${escapeHtml(params.clientName)}</h1>
    <p class="subtitle">请使用你的 Griffin 账号登录，以允许该客户端读取你的战绩与统计数据。</p>
    <div class="scope-box">
      <strong>授予权限（只读）：</strong><br />
      • 读取你的玩家、地点、玩法与倍率配置<br />
      • 查询你的对局记录、战绩统计与分析结果<br />
      • <strong>不会</strong>新增、修改或删除任何数据
    </div>
    ${errorBlock}
    <form method="POST" action="/oauth/authorize">
      <input type="hidden" name="client_id" value="${escapeHtml(params.clientId)}" />
      <input type="hidden" name="redirect_uri" value="${escapeHtml(params.redirectUri)}" />
      <input type="hidden" name="state" value="${escapeHtml(params.state)}" />
      <input type="hidden" name="code_challenge" value="${escapeHtml(params.codeChallenge)}" />
      <input type="hidden" name="code_challenge_method" value="${escapeHtml(params.codeChallengeMethod)}" />
      <input type="hidden" name="scope" value="${escapeHtml(params.scope)}" />
      <input type="hidden" name="resource" value="${escapeHtml(params.resource)}" />

      <label for="username">用户名</label>
      <input id="username" name="username" type="text" autocomplete="username" value="${escapeHtml(params.username || '')}" required />

      <label for="password">密码</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required />

      <div class="actions">
        <button type="submit" name="action" value="deny" class="btn-secondary" formnovalidate>拒绝</button>
        <button type="submit" name="action" value="approve" class="btn-primary">登录并授权</button>
      </div>
    </form>
    <div class="meta">回调目标：${escapeHtml(params.redirectHost)}</div>
  </div>
</body>
</html>`;
}

function validateAuthorizeParams(raw: Record<string, any>) {
  const responseType = String(raw.response_type || '');
  const clientId = String(raw.client_id || '');
  const redirectUri = String(raw.redirect_uri || '');
  const state = raw.state ? String(raw.state) : '';
  const codeChallenge = String(raw.code_challenge || '');
  const codeChallengeMethod = String(raw.code_challenge_method || '');
  const scope = raw.scope ? String(raw.scope) : MCP_SCOPE_READ;
  const resource = raw.resource ? String(raw.resource) : '';

  const client = OAuthService.getClient(clientId);
  if (!client) {
    throw new OAuthError('invalid_client', 'Unknown client_id');
  }
  if (!redirectUri || !client.redirectUris.includes(redirectUri)) {
    throw new OAuthError('invalid_redirect_uri', 'redirect_uri is not registered for this client');
  }
  if (responseType && responseType !== 'code') {
    throw new OAuthError('unsupported_response_type', 'Only response_type=code is supported');
  }
  if (!codeChallenge || codeChallengeMethod !== 'S256') {
    throw new OAuthError('invalid_request', 'PKCE with code_challenge_method=S256 is required');
  }

  return { client, clientId, redirectUri, state, codeChallenge, codeChallengeMethod, scope, resource };
}

router.get('/oauth/authorize', (req: Request, res: Response) => {
  try {
    if (String(req.query.response_type || '') !== 'code') {
      throw new OAuthError('unsupported_response_type', 'response_type=code is required');
    }
    const validated = validateAuthorizeParams(req.query as Record<string, any>);
    const redirectHost = new URL(validated.redirectUri).host;
    res
      .status(200)
      .setHeader('Content-Type', 'text/html; charset=utf-8')
      .setHeader('Cache-Control', 'no-store')
      .send(
        renderAuthorizePage({
          clientName: validated.client.clientName,
          redirectHost,
          clientId: validated.clientId,
          redirectUri: validated.redirectUri,
          state: validated.state,
          codeChallenge: validated.codeChallenge,
          codeChallengeMethod: validated.codeChallengeMethod,
          scope: validated.scope,
          resource: validated.resource,
        })
      );
  } catch (err) {
    if (err instanceof OAuthError) {
      return res.status(err.statusCode).json({
        error: err.error,
        error_description: err.errorDescription,
      });
    }
    res.status(400).json({ error: 'invalid_request', error_description: 'Invalid authorization request' });
  }
});

router.post('/oauth/authorize', (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const validated = validateAuthorizeParams({ ...body, response_type: 'code' });
    const redirectUrl = new URL(validated.redirectUri);

    if (body.action === 'deny') {
      redirectUrl.searchParams.set('error', 'access_denied');
      redirectUrl.searchParams.set('error_description', 'User denied authorization');
      if (validated.state) redirectUrl.searchParams.set('state', validated.state);
      return res.redirect(302, redirectUrl.toString());
    }

    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    const user = OAuthService.authenticateUser(username, password);

    if (!user) {
      const redirectHost = redirectUrl.host;
      return res
        .status(401)
        .setHeader('Content-Type', 'text/html; charset=utf-8')
        .setHeader('Cache-Control', 'no-store')
        .send(
          renderAuthorizePage({
            clientName: validated.client.clientName,
            redirectHost,
            clientId: validated.clientId,
            redirectUri: validated.redirectUri,
            state: validated.state,
            codeChallenge: validated.codeChallenge,
            codeChallengeMethod: validated.codeChallengeMethod,
            scope: validated.scope,
            resource: validated.resource,
            username,
            errorMessage: '用户名或密码错误，请重试。',
          })
        );
    }

    const code = OAuthService.createAuthorizationCode({
      clientId: validated.clientId,
      userId: user.id,
      redirectUri: validated.redirectUri,
      codeChallenge: validated.codeChallenge,
      codeChallengeMethod: validated.codeChallengeMethod,
      scope: validated.scope,
      resource: validated.resource || null,
    });

    redirectUrl.searchParams.set('code', code);
    if (validated.state) {
      redirectUrl.searchParams.set('state', validated.state);
    }
    return res.redirect(302, redirectUrl.toString());
  } catch (err) {
    if (err instanceof OAuthError) {
      return res.status(err.statusCode).json({
        error: err.error,
        error_description: err.errorDescription,
      });
    }
    console.error('OAuth authorize POST failed:', err);
    res.status(500).json({ error: 'server_error', error_description: 'Authorization failed' });
  }
});

function extractClientAuth(req: Request): { clientId: string; clientSecret?: string } {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Basic ')) {
    const decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    if (sep > 0) {
      return {
        clientId: decodeURIComponent(decoded.slice(0, sep)),
        clientSecret: decodeURIComponent(decoded.slice(sep + 1)),
      };
    }
  }
  return {
    clientId: String(req.body?.client_id || ''),
    clientSecret: req.body?.client_secret ? String(req.body.client_secret) : undefined,
  };
}

// OAuth 2.1 Token Endpoint
router.post('/oauth/token', (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');

  try {
    const grantType = String(req.body?.grant_type || '');
    const { clientId, clientSecret } = extractClientAuth(req);

    if (!clientId) {
      throw new OAuthError('invalid_client', 'client_id is required', 401);
    }

    if (grantType === 'authorization_code') {
      const code = String(req.body?.code || '');
      const redirectUri = String(req.body?.redirect_uri || '');
      const codeVerifier = String(req.body?.code_verifier || '');
      if (!code || !redirectUri || !codeVerifier) {
        throw new OAuthError('invalid_request', 'code, redirect_uri, and code_verifier are required');
      }
      const tokens = OAuthService.exchangeAuthorizationCode({
        code,
        clientId,
        clientSecret,
        redirectUri,
        codeVerifier,
      });
      return res.json(tokens);
    }

    if (grantType === 'refresh_token') {
      const refreshToken = String(req.body?.refresh_token || '');
      if (!refreshToken) {
        throw new OAuthError('invalid_request', 'refresh_token is required');
      }
      const tokens = OAuthService.refreshAccessToken({
        refreshToken,
        clientId,
        clientSecret,
      });
      return res.json(tokens);
    }

    throw new OAuthError('unsupported_grant_type', `Unsupported grant_type: ${grantType}`);
  } catch (err) {
    if (err instanceof OAuthError) {
      return res.status(err.statusCode).json({
        error: err.error,
        error_description: err.errorDescription,
      });
    }
    console.error('OAuth token endpoint error:', err);
    res.status(500).json({ error: 'server_error', error_description: 'Token issuance failed' });
  }
});

// RFC 7009 Token Revocation
router.post('/oauth/revoke', (req: Request, res: Response) => {
  const token = String(req.body?.token || '');
  if (token) {
    OAuthService.revokeToken(token);
  }
  res.status(200).json({ revoked: true });
});

export default router;
