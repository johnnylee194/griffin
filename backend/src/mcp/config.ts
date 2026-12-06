import { Request } from 'express';

export const MCP_SCOPE_READ = 'mcp:read';
export const ACCESS_TOKEN_TTL_SECONDS = 3600; // 1 hour
export const REFRESH_TOKEN_TTL_SECONDS = 90 * 24 * 3600; // 90 days
export const AUTH_CODE_TTL_SECONDS = 300; // 5 minutes

export function isMcpEnabled(): boolean {
  return process.env.MCP_ENABLED === 'true';
}

export function getPublicBaseUrl(req?: Request): string {
  const configured = process.env.MCP_PUBLIC_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, '');
  }
  if (req) {
    const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol || 'http';
    const host = (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.get('host') || 'localhost:3000';
    return `${proto}://${host}`.replace(/\/+$/, '');
  }
  const port = process.env.PORT || 3000;
  return `http://localhost:${port}`;
}

export function getAllowedRedirectHosts(): string[] | null {
  const raw = process.env.MCP_ALLOWED_REDIRECT_HOSTS?.trim();
  if (!raw) return null;
  const hosts = raw
    .split(',')
    .map(h => h.trim().toLowerCase())
    .filter(Boolean);
  return hosts.length > 0 ? hosts : null;
}
