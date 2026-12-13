import { request as httpRequest } from 'node:http';

/**
 * DEVELOPMENT ONLY (ADR-0014 §9): forwards /api/v1/* to the API on this computer, KEEPING the browser's Host
 * header (admin.localhost, bareilly.localhost, ...). The API therefore sees the same address as it will behind
 * Nginx in production, and the website and the API share one origin (cookies, CSRF), with no CORS.
 * In production Nginx sends /api/ to the API before Next.js is reached; this route then answers 404.
 */
export const dynamic = 'force-dynamic';

const apiTarget = new URL(
  process.env.API_INTERNAL_URL?.trim() ||
    `http://127.0.0.1:${process.env.API_PORT?.trim() || '4000'}`,
);

/** Headers that belong to one connection and must not be forwarded. */
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'proxy-connection',
  'te',
  'trailer',
  'content-length',
]);

async function forward(request: Request): Promise<Response> {
  if (process.env.NODE_ENV === 'production') return new Response(null, { status: 404 });

  const url = new URL(request.url);
  const headers: Record<string, string> = {};
  request.headers.forEach((value, key) => {
    if (!HOP_BY_HOP.has(key)) headers[key] = value;
  });
  const body =
    request.method === 'GET' || request.method === 'HEAD'
      ? undefined
      : Buffer.from(await request.arrayBuffer());
  if (body) headers['content-length'] = String(body.length);

  return new Promise<Response>((resolve) => {
    const upstream = httpRequest(
      {
        hostname: apiTarget.hostname,
        port: apiTarget.port,
        path: `${url.pathname}${url.search}`,
        method: request.method,
        headers, // includes the original "host"
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => {
          const out = new Headers();
          for (const [key, value] of Object.entries(response.headers)) {
            if (value === undefined || HOP_BY_HOP.has(key)) continue;
            for (const item of Array.isArray(value) ? value : [value]) out.append(key, item);
          }
          const status = response.statusCode ?? 502;
          const noBody = status === 204 || status === 304 || request.method === 'HEAD';
          resolve(new Response(noBody ? null : Buffer.concat(chunks), { status, headers: out }));
        });
      },
    );
    upstream.on('error', () =>
      resolve(
        Response.json(
          {
            error: {
              code: 'INTERNAL_ERROR',
              message: 'The API is not reachable. Start it with "npm run dev".',
            },
          },
          { status: 502 },
        ),
      ),
    );
    upstream.end(body);
  });
}

export const GET = forward;
export const HEAD = forward;
export const POST = forward;
export const PUT = forward;
export const PATCH = forward;
export const DELETE = forward;
