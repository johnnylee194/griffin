import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import db, { generateId } from '../database';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  AUTH_CODE_TTL_SECONDS,
  MCP_SCOPE_READ,
  REFRESH_TOKEN_TTL_SECONDS,
  getAllowedRedirectHosts,
} from './config';

export interface OAuthClientRecord {
  clientId: string;
  clientSecretHash: string | null;
  clientName: string;
  redirectUris: string[];
  grantTypes: string[];
  responseTypes: string[];
  tokenEndpointAuthMethod: string;
  scope: string;
}

export interface RegisterClientInput {
  client_name?: string;
  redirect_uris?: unknown;
  grant_types?: unknown;
  response_types?: unknown;
  token_endpoint_auth_method?: string;
  scope?: string;
}

export interface RegisteredClientResponse {
  client_id: string;
  client_secret?: string;
  client_name: string;
  redirect_uris: string[];
  grant_types: string[];
  response_types: string[];
  token_endpoint_auth_method: string;
  scope: string;
  client_id_issued_at: number;
}

export interface TokenResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope: string;
}

export interface VerifiedAccessToken {
  userId: string;
  clientId: string;
  scope: string;
  resource: string | null;
}

export class OAuthError extends Error {
  constructor(
    public readonly error: string,
    public readonly errorDescription: string,
    public readonly statusCode: number = 400
  ) {
    super(errorDescription);
    this.name = 'OAuthError';
  }
}

export function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function generateOpaqueToken(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(32).toString('base64url')}`;
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function isValidRedirectUri(uri: string): boolean {
  try {
    const parsed = new URL(uri);
    const isLocalhost =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (parsed.protocol !== 'https:' && !isLocalhost) {
      return false;
    }
    if (parsed.hash) {
      return false;
    }
    const allowedHosts = getAllowedRedirectHosts();
    if (allowedHosts && !isLocalhost) {
      const host = parsed.hostname.toLowerCase();
      const matched = allowedHosts.some(
        allowed => host === allowed || host.endsWith(`.${allowed}`)
      );
      if (!matched) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function verifyPkceS256(codeVerifier: string, codeChallenge: string): boolean {
  if (!codeVerifier || codeVerifier.length < 43 || codeVerifier.length > 128) {
    return false;
  }
  const computed = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return safeEqual(computed, codeChallenge);
}

export class OAuthService {
  static registerClient(input: RegisterClientInput): RegisteredClientResponse {
    if (!Array.isArray(input.redirect_uris) || input.redirect_uris.length === 0) {
      throw new OAuthError('invalid_redirect_uri', 'redirect_uris must be a non-empty array');
    }

    const redirectUris: string[] = [];
    for (const uri of input.redirect_uris) {
      if (typeof uri !== 'string' || !isValidRedirectUri(uri)) {
        throw new OAuthError('invalid_redirect_uri', `Invalid or disallowed redirect_uri: ${String(uri)}`);
      }
      redirectUris.push(uri);
    }

    const authMethod = input.token_endpoint_auth_method || 'none';
    if (!['none', 'client_secret_post', 'client_secret_basic'].includes(authMethod)) {
      throw new OAuthError('invalid_client_metadata', `Unsupported token_endpoint_auth_method: ${authMethod}`);
    }

    const grantTypes = Array.isArray(input.grant_types) && input.grant_types.length > 0
      ? input.grant_types.map(String)
      : ['authorization_code', 'refresh_token'];
    const responseTypes = Array.isArray(input.response_types) && input.response_types.length > 0
      ? input.response_types.map(String)
      : ['code'];

    const clientName = (typeof input.client_name === 'string' && input.client_name.trim())
      ? input.client_name.trim().slice(0, 120)
      : 'MCP Client';
    const scope = MCP_SCOPE_READ;

    const clientId = `mcp_client_${crypto.randomBytes(16).toString('base64url')}`;
    const rawSecret = authMethod === 'none' ? undefined : generateOpaqueToken('mcp_sec');
    const secretHash = rawSecret ? hashToken(rawSecret) : null;

    db.prepare(`
      INSERT INTO oauth_clients (
        client_id, client_secret_hash, client_name, redirect_uris,
        grant_types, response_types, token_endpoint_auth_method, scope
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      clientId,
      secretHash,
      clientName,
      JSON.stringify(redirectUris),
      JSON.stringify(grantTypes),
      JSON.stringify(responseTypes),
      authMethod,
      scope
    );

    const response: RegisteredClientResponse = {
      client_id: clientId,
      client_name: clientName,
      redirect_uris: redirectUris,
      grant_types: grantTypes,
      response_types: responseTypes,
      token_endpoint_auth_method: authMethod,
      scope,
      client_id_issued_at: Math.floor(Date.now() / 1000),
    };
    if (rawSecret) {
      response.client_secret = rawSecret;
    }
    return response;
  }

  static getClient(clientId: string): OAuthClientRecord | null {
    const row = db.prepare(`
      SELECT client_id, client_secret_hash, client_name, redirect_uris,
             grant_types, response_types, token_endpoint_auth_method, scope
      FROM oauth_clients
      WHERE client_id = ?
    `).get(clientId) as any;

    if (!row) return null;
    return {
      clientId: row.client_id,
      clientSecretHash: row.client_secret_hash,
      clientName: row.client_name || 'MCP Client',
      redirectUris: JSON.parse(row.redirect_uris),
      grantTypes: JSON.parse(row.grant_types),
      responseTypes: JSON.parse(row.response_types),
      tokenEndpointAuthMethod: row.token_endpoint_auth_method || 'none',
      scope: row.scope || MCP_SCOPE_READ,
    };
  }

  static authenticateUser(username: string, password: string): { id: string; username: string; name: string | null } | null {
    if (!username || !password) return null;
    const user = db.prepare(`
      SELECT id, username, password, name FROM users WHERE username = ?
    `).get(username) as any;
    if (!user) return null;
    const valid = bcrypt.compareSync(password, user.password);
    if (!valid) return null;
    return { id: user.id, username: user.username, name: user.name || null };
  }

  static createAuthorizationCode(params: {
    clientId: string;
    userId: string;
    redirectUri: string;
    codeChallenge: string;
    codeChallengeMethod: string;
    scope?: string;
    resource?: string | null;
  }): string {
    const code = generateOpaqueToken('mcp_code');
    const expiresAt = Date.now() + AUTH_CODE_TTL_SECONDS * 1000;
    const normalizedScope = MCP_SCOPE_READ;

    db.prepare(`
      INSERT INTO oauth_codes (
        code, client_id, user_id, redirect_uri, code_challenge,
        code_challenge_method, scope, resource, expires_at, used
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
    `).run(
      code,
      params.clientId,
      params.userId,
      params.redirectUri,
      params.codeChallenge,
      params.codeChallengeMethod,
      normalizedScope,
      params.resource || null,
      expiresAt
    );

    return code;
  }

  static verifyClientCredentials(client: OAuthClientRecord, clientSecret?: string): void {
    if (client.tokenEndpointAuthMethod === 'none') {
      return;
    }
    if (!clientSecret || !client.clientSecretHash || !safeEqual(hashToken(clientSecret), client.clientSecretHash)) {
      throw new OAuthError('invalid_client', 'Invalid client credentials', 401);
    }
  }

  private static issueTokenPair(params: {
    clientId: string;
    userId: string;
    scope: string;
    resource: string | null;
    familyId?: string;
  }): TokenResponse {
    const now = Date.now();
    const familyId = params.familyId || generateId();
    const accessToken = generateOpaqueToken('grf_at');
    const refreshToken = generateOpaqueToken('grf_rt');

    const insertToken = db.prepare(`
      INSERT INTO oauth_tokens (
        id, token_hash, token_type, client_id, user_id, scope, resource, family_id, expires_at, revoked
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
    `);

    const tx = db.transaction(() => {
      insertToken.run(
        generateId(),
        hashToken(accessToken),
        'access',
        params.clientId,
        params.userId,
        params.scope,
        params.resource,
        familyId,
        now + ACCESS_TOKEN_TTL_SECONDS * 1000
      );
      insertToken.run(
        generateId(),
        hashToken(refreshToken),
        'refresh',
        params.clientId,
        params.userId,
        params.scope,
        params.resource,
        familyId,
        now + REFRESH_TOKEN_TTL_SECONDS * 1000
      );
    });
    tx();

    return {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: refreshToken,
      scope: params.scope,
    };
  }

  static exchangeAuthorizationCode(params: {
    code: string;
    clientId: string;
    clientSecret?: string;
    redirectUri: string;
    codeVerifier: string;
  }): TokenResponse {
    const client = this.getClient(params.clientId);
    if (!client) {
      throw new OAuthError('invalid_client', 'Unknown client_id', 401);
    }
    this.verifyClientCredentials(client, params.clientSecret);

    const row = db.prepare(`
      SELECT code, client_id, user_id, redirect_uri, code_challenge,
             code_challenge_method, scope, resource, expires_at, used
      FROM oauth_codes
      WHERE code = ?
    `).get(params.code) as any;

    if (!row) {
      throw new OAuthError('invalid_grant', 'Invalid authorization code');
    }
    if (row.used === 1) {
      throw new OAuthError('invalid_grant', 'Authorization code already used');
    }
    if (row.expires_at < Date.now()) {
      throw new OAuthError('invalid_grant', 'Authorization code expired');
    }
    if (row.client_id !== params.clientId) {
      throw new OAuthError('invalid_grant', 'Authorization code does not belong to this client');
    }
    if (row.redirect_uri !== params.redirectUri) {
      throw new OAuthError('invalid_grant', 'redirect_uri mismatch');
    }
    if (row.code_challenge_method !== 'S256' || !verifyPkceS256(params.codeVerifier, row.code_challenge)) {
      throw new OAuthError('invalid_grant', 'PKCE verification failed');
    }

    const update = db.prepare(`UPDATE oauth_codes SET used = 1 WHERE code = ? AND used = 0`).run(params.code);
    if (update.changes === 0) {
      throw new OAuthError('invalid_grant', 'Authorization code already used');
    }

    return this.issueTokenPair({
      clientId: row.client_id,
      userId: row.user_id,
      scope: row.scope || MCP_SCOPE_READ,
      resource: row.resource || null,
    });
  }

  static refreshAccessToken(params: {
    refreshToken: string;
    clientId: string;
    clientSecret?: string;
  }): TokenResponse {
    const client = this.getClient(params.clientId);
    if (!client) {
      throw new OAuthError('invalid_client', 'Unknown client_id', 401);
    }
    this.verifyClientCredentials(client, params.clientSecret);

    const tokenHash = hashToken(params.refreshToken);
    const row = db.prepare(`
      SELECT id, client_id, user_id, scope, resource, family_id, expires_at, revoked
      FROM oauth_tokens
      WHERE token_hash = ? AND token_type = 'refresh'
    `).get(tokenHash) as any;

    if (!row) {
      throw new OAuthError('invalid_grant', 'Invalid refresh token');
    }
    if (row.client_id !== params.clientId) {
      throw new OAuthError('invalid_grant', 'Refresh token does not belong to this client');
    }
    if (row.revoked === 1) {
      // Refresh token reuse detection: revoke entire token family
      db.prepare(`UPDATE oauth_tokens SET revoked = 1 WHERE family_id = ?`).run(row.family_id);
      throw new OAuthError('invalid_grant', 'Refresh token has been revoked');
    }
    if (row.expires_at < Date.now()) {
      throw new OAuthError('invalid_grant', 'Refresh token expired');
    }

    // Rotate refresh token atomically
    db.prepare(`UPDATE oauth_tokens SET revoked = 1 WHERE id = ?`).run(row.id);

    return this.issueTokenPair({
      clientId: row.client_id,
      userId: row.user_id,
      scope: row.scope || MCP_SCOPE_READ,
      resource: row.resource || null,
      familyId: row.family_id,
    });
  }

  static verifyAccessToken(rawToken: string): VerifiedAccessToken | null {
    if (!rawToken) return null;
    const tokenHash = hashToken(rawToken);
    const row = db.prepare(`
      SELECT user_id, client_id, scope, resource, expires_at, revoked
      FROM oauth_tokens
      WHERE token_hash = ? AND token_type = 'access'
    `).get(tokenHash) as any;

    if (!row || row.revoked === 1 || row.expires_at < Date.now()) {
      return null;
    }

    return {
      userId: row.user_id,
      clientId: row.client_id,
      scope: row.scope || MCP_SCOPE_READ,
      resource: row.resource || null,
    };
  }

  static revokeToken(rawToken: string): void {
    if (!rawToken) return;
    const tokenHash = hashToken(rawToken);
    const row = db.prepare(`
      SELECT family_id FROM oauth_tokens WHERE token_hash = ?
    `).get(tokenHash) as any;
    if (row) {
      db.prepare(`UPDATE oauth_tokens SET revoked = 1 WHERE family_id = ?`).run(row.family_id);
    }
  }
}
