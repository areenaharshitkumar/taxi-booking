// Checks that the local services needed for development are installed and reachable.
// No extra dependencies: it talks to each service directly over localhost.
//
// Usage:
//   npm run doctor                  check everything
//   npm run doctor -- postgres      check one service: node | env | postgres | redis | mailpit
import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(repoRoot, '.env');
const envFound = existsSync(envPath);
if (envFound) process.loadEnvFile(envPath);

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const TIMEOUT_MS = 3000;

/** Opens a TCP connection, optionally sends bytes, and collects the reply until `done(reply)` is true. */
function tcpExchange(host, port, { send, done }) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let reply = Buffer.alloc(0);
    const finish = (error) => {
      socket.destroy();
      if (error) reject(error);
      else resolve(reply);
    };
    socket.setTimeout(TIMEOUT_MS, () =>
      finish(new Error(`no answer within ${TIMEOUT_MS / 1000}s`)),
    );
    socket.on('error', (error) => finish(error));
    socket.on('connect', () => {
      if (send) socket.write(send);
    });
    socket.on('data', (chunk) => {
      reply = Buffer.concat([reply, chunk]);
      if (done(reply)) finish();
    });
    socket.on('end', () => finish());
  });
}

function describeError(error) {
  if (error?.code === 'ECONNREFUSED') return 'connection refused - the service is not running';
  return error?.message ?? String(error);
}

function parseUrl(name, fallback) {
  const raw = process.env[name] ?? fallback;
  try {
    return new URL(raw);
  } catch {
    throw new Error(`${name} in .env is not a valid URL`);
  }
}

function assertLoopback(host, name) {
  if (!LOOPBACK.has(host)) {
    throw new Error(`${name} points to "${host}". Local development must use 127.0.0.1 only.`);
  }
}

function versionAtLeast(actual, minimum) {
  const a = actual.split('.').map(Number);
  const m = minimum.split('.').map(Number);
  for (let i = 0; i < m.length; i += 1) {
    if ((a[i] ?? 0) !== m[i]) return (a[i] ?? 0) > m[i];
  }
  return true;
}

const checks = {
  async node() {
    const version = process.versions.node;
    if (!versionAtLeast(version, '24.0.0')) throw new Error(`Node.js ${version} found, 24+ needed`);
    return `Node.js ${version}`;
  },

  async env() {
    if (!envFound) throw new Error('.env not found. Copy .env.example to .env (see README).');
    return '.env found';
  },

  async postgres() {
    const url = parseUrl('DATABASE_URL', 'postgresql://127.0.0.1:5432/postgres');
    assertLoopback(url.hostname, 'DATABASE_URL');
    const port = Number(url.port || 5432);
    // PostgreSQL "SSLRequest" packet: a real Postgres server always answers with one byte, S or N.
    const sslRequest = Buffer.alloc(8);
    sslRequest.writeInt32BE(8, 0);
    sslRequest.writeInt32BE(80877103, 4);
    const reply = await tcpExchange(url.hostname, port, {
      send: sslRequest,
      done: (r) => r.length >= 1,
    });
    const answer = reply.subarray(0, 1).toString();
    if (answer !== 'S' && answer !== 'N') {
      throw new Error(`something answered on port ${port}, but it is not PostgreSQL`);
    }
    // Log in as the app role and check the migrations were applied.
    const { default: pg } = await import('pg');
    const client = new pg.Client({
      connectionString: url.toString(),
      connectionTimeoutMillis: TIMEOUT_MS,
    });
    try {
      await client.connect();
    } catch (error) {
      if (/does not exist|password authentication failed/i.test(error.message)) {
        throw new Error(
          `cannot log in as ${url.username} (${error.message}). Run: npm run db:setup`,
        );
      }
      throw error;
    }
    try {
      const { rows } = await client.query(
        "SELECT to_regclass('public.users') IS NOT NULL AS ready, " +
          "to_regclass('public.tenant_settings') IS NOT NULL AS phase4",
      );
      if (!rows[0]?.ready)
        throw new Error('logged in, but the tables are missing. Run: npm run db:migrate');
      if (!rows[0]?.phase4)
        throw new Error('logged in, but newer migrations are missing. Run: npm run db:migrate');
    } finally {
      await client.end();
    }
    // The platform role (tenant lookup, Super Admin) must be able to log in too (ADR-0013).
    if (!process.env.PLATFORM_DATABASE_URL) {
      throw new Error(
        'PLATFORM_DATABASE_URL is missing in .env. Run: npm run setup:env, then npm run db:setup',
      );
    }
    const platformUrl = parseUrl('PLATFORM_DATABASE_URL', '');
    assertLoopback(platformUrl.hostname, 'PLATFORM_DATABASE_URL');
    const platform = new pg.Client({
      connectionString: platformUrl.toString(),
      connectionTimeoutMillis: TIMEOUT_MS,
    });
    try {
      await platform.connect();
    } catch (error) {
      if (/does not exist|password authentication failed/i.test(error.message)) {
        throw new Error(
          `cannot log in as ${platformUrl.username} (${error.message}). Run: npm run db:setup`,
        );
      }
      throw error;
    } finally {
      await platform.end().catch(() => {});
    }
    return (
      `PostgreSQL on ${url.hostname}:${port}: login as ${url.username} and ` +
      `${platformUrl.username} OK, tables present`
    );
  },

  async redis() {
    const url = parseUrl('REDIS_URL', 'redis://127.0.0.1:6379');
    assertLoopback(url.hostname, 'REDIS_URL');
    const port = Number(url.port || 6379);
    const resp = (...parts) =>
      `*${parts.length}\r\n${parts.map((p) => `$${Buffer.byteLength(p)}\r\n${p}\r\n`).join('')}`;
    const username = decodeURIComponent(url.username);
    const password = decodeURIComponent(url.password);
    let commands = '';
    if (password && password !== 'CHANGE_ME') {
      commands += username ? resp('AUTH', username, password) : resp('AUTH', password);
    }
    commands += resp('INFO', 'server');
    const reply = (
      await tcpExchange(url.hostname, port, {
        send: commands,
        done: (r) => /redis_version:|^-|\r\n-/.test(r.toString()),
      })
    ).toString();
    if (/NOAUTH/.test(reply))
      throw new Error('Redis needs a password: set it in REDIS_URL in .env');
    if (/WRONGPASS|invalid password|invalid username/i.test(reply)) {
      throw new Error('Redis rejected the password in REDIS_URL');
    }
    const version = /redis_version:([\d.]+)/.exec(reply)?.[1];
    if (!version) throw new Error(`unexpected answer from port ${port}: ${reply.slice(0, 80)}`);
    if (!versionAtLeast(version, '6.2.0')) {
      throw new Error(`Redis-compatible version ${version} found, 6.2+ needed for BullMQ`);
    }
    const flavour = /memurai/i.test(reply) ? 'Memurai' : 'Redis';
    return `${flavour} (Redis ${version}) is answering on ${url.hostname}:${port}`;
  },

  async mailpit() {
    const host = process.env.SMTP_HOST ?? '127.0.0.1';
    const port = Number(process.env.SMTP_PORT ?? 1025);
    assertLoopback(host, 'SMTP_HOST');
    const banner = (
      await tcpExchange(host, port, { send: undefined, done: (r) => r.includes('\n') })
    ).toString();
    if (!banner.startsWith('220'))
      throw new Error(`port ${port} did not answer like an SMTP server`);

    const ui = parseUrl('MAILPIT_UI_URL', 'http://127.0.0.1:8025');
    assertLoopback(ui.hostname, 'MAILPIT_UI_URL');
    const response = await fetch(new URL('/api/v1/info', ui), {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Mailpit inbox page answered HTTP ${response.status}`);
    const info = await response.json();
    return `Mailpit ${info.Version ?? ''} - SMTP ${host}:${port}, inbox ${ui.origin}`.replace(
      '  ',
      ' ',
    );
  },
};

const requested = process.argv.slice(2);
const unknown = requested.filter((name) => !(name in checks));
if (unknown.length > 0) {
  console.error(`Unknown check: ${unknown.join(', ')}. Use: ${Object.keys(checks).join(' | ')}`);
  process.exit(2);
}
const selected = requested.length > 0 ? requested : Object.keys(checks);

let failures = 0;
console.log('Checking local development services...\n');
for (const name of selected) {
  try {
    const detail = await checks[name]();
    console.log(`  OK    ${name.padEnd(9)} ${detail}`);
  } catch (error) {
    failures += 1;
    console.log(`  FAIL  ${name.padEnd(9)} ${describeError(error)}`);
  }
}
console.log(
  failures === 0
    ? '\nAll checks passed.'
    : `\n${failures} check(s) failed. See docs/LOCAL_SETUP_WINDOWS.md for help.`,
);
process.exit(failures === 0 ? 0 : 1);
