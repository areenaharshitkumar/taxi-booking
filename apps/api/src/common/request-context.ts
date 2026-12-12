import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

/** Who made a request, as recorded in sessions and the audit log. */
export interface ClientInfo {
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
}

/**
 * Gives every request an id (header X-Request-Id) so a user's error report can be matched with the
 * server log. An id sent by the client is ignored, so it cannot be forged into the logs.
 */
export function requestIdMiddleware(
  request: Request,
  response: Response,
  next: NextFunction,
): void {
  request.requestId = `req_${randomUUID().replace(/-/g, '')}`;
  response.setHeader('X-Request-Id', request.requestId);
  next();
}

export function clientInfo(request: Request): ClientInfo {
  const userAgent = request.get('user-agent');
  return {
    ip: request.ip ?? null,
    userAgent: userAgent ? userAgent.slice(0, 512) : null,
    requestId: request.requestId ?? null,
  };
}
