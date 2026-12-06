import express, { NextFunction, Request, Response } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { MCP_SCOPE_READ, getPublicBaseUrl } from './config';
import { OAuthService, VerifiedAccessToken } from './oauth.service';
import { createGriffinMcpServer } from './mcp.server';

export interface McpAuthRequest extends Request {
  mcpAuth?: VerifiedAccessToken;
}

export function mcpBearerAuthMiddleware(req: McpAuthRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  const rawToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const verified = rawToken ? OAuthService.verifyAccessToken(rawToken) : null;

  if (!verified) {
    const baseUrl = getPublicBaseUrl(req);
    res.setHeader(
      'WWW-Authenticate',
      `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource", scope="${MCP_SCOPE_READ}"`
    );
    return res.status(401).json({
      error: 'invalid_token',
      error_description: 'Valid OAuth 2.1 Bearer access token is required',
    });
  }

  req.mcpAuth = verified;
  next();
}

const router = express.Router();

router.use(mcpBearerAuthMiddleware);

router.post('/', async (req: McpAuthRequest, res: Response) => {
  const userId = req.mcpAuth!.userId;
  const server = createGriffinMcpServer(userId);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  res.on('close', () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error('MCP Streamable HTTP error:', err);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: {
          code: -32603,
          message: 'Internal server error',
        },
        id: null,
      });
    }
  }
});

router.get('/', (_req: Request, res: Response) => {
  res.setHeader('Allow', 'POST');
  res.status(405).json({
    jsonrpc: '2.0',
    error: {
      code: -32000,
      message: 'Method not allowed: stateless MCP endpoint only accepts POST',
    },
    id: null,
  });
});

router.delete('/', (_req: Request, res: Response) => {
  res.setHeader('Allow', 'POST');
  res.status(405).json({
    jsonrpc: '2.0',
    error: {
      code: -32000,
      message: 'Method not allowed: stateless MCP endpoint does not maintain server-side sessions',
    },
    id: null,
  });
});

export default router;
