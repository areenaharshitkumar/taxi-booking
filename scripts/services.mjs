// Starts / stops the local services that were installed WITHOUT an installer ("Plan B" in
// docs/LOCAL_SETUP_WINDOWS.md): PostgreSQL (zip), Redis (zip) and Mailpit (exe).
// Services installed with an installer (Windows services) start automatically and are skipped.
//
// Usage:
//   npm run services:start            start everything that is installed in the services folder
//   npm run services:stop             stop it again
//   npm run services:status           show what is running
//   npm run services:start -- redis   only one service: postgres | redis | mailpit
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(repoRoot, '.env');
if (existsSync(envPath)) process.loadEnvFile(envPath);

const servicesDir = process.env.LOCAL_SERVICES_DIR || path.join(os.homedir(), 'dev', 'taxi-dev');
const logsDir = path.join(servicesDir, 'logs');
const runDir = path.join(servicesDir, 'run');

function urlOrNull(value) {
  try {
    return value ? new URL(value) : null;
  } catch {
    return null;
  }
}

function portOpen(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    socket.setTimeout(1000, () => {
      socket.destroy();
      resolve(false);
    });
    socket.on('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.on('error', () => resolve(false));
  });
}

async function waitForPort(port, seconds = 15) {
  for (let i = 0; i < seconds * 2; i += 1) {
    if (await portOpen(port)) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

/** Finds an executable inside a folder (also one level deeper, as zip files often add a folder). */
function findExe(folder, exeName) {
  if (!existsSync(folder)) return null;
  const direct = path.join(folder, exeName);
  if (existsSync(direct)) return direct;
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const nested = path.join(folder, entry.name, exeName);
      if (existsSync(nested)) return nested;
    }
  }
  return null;
}

function startDetached(name, exe, args) {
  mkdirSync(logsDir, { recursive: true });
  mkdirSync(runDir, { recursive: true });
  const log = openSync(path.join(logsDir, `${name}.log`), 'a');
  const child = spawn(exe, args, {
    detached: true,
    windowsHide: true,
    stdio: ['ignore', log, log],
    cwd: path.dirname(exe),
  });
  child.unref();
  writeFileSync(path.join(runDir, `${name}.pid`), String(child.pid));
}

function stopByPidFile(name) {
  const pidFile = path.join(runDir, `${name}.pid`);
  if (!existsSync(pidFile)) return false;
  const pid = readFileSync(pidFile, 'utf8').trim();
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', pid, '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      process.kill(Number(pid), 'SIGTERM');
    } catch {
      // already stopped
    }
  }
  rmSync(pidFile, { force: true });
  return true;
}

const services = {
  postgres: {
    port: () => Number(urlOrNull(process.env.DATABASE_URL)?.port || 5432),
    installed: () =>
      findExe(path.join(servicesDir, 'pgsql', 'bin'), 'pg_ctl.exe') ??
      findExe(path.join(servicesDir, 'pgsql', 'bin'), 'pg_ctl'),
    async start(pgCtl) {
      const dataDir = path.join(servicesDir, 'pgdata');
      if (!existsSync(dataDir)) {
        throw new Error(
          `database folder not found: ${dataDir}. Run the "initdb" step in docs/LOCAL_SETUP_WINDOWS.md first.`,
        );
      }
      mkdirSync(logsDir, { recursive: true });
      const result = spawnSync(
        pgCtl,
        [
          '-D',
          dataDir,
          '-l',
          path.join(logsDir, 'postgres.log'),
          '-o',
          `-p ${this.port()} -c listen_addresses=127.0.0.1`,
          '-w',
          'start',
        ],
        { encoding: 'utf8', windowsHide: true },
      );
      if (result.status !== 0)
        throw new Error((result.stderr || result.stdout || 'pg_ctl failed').trim());
    },
    stop(pgCtl) {
      const result = spawnSync(
        pgCtl,
        ['-D', path.join(servicesDir, 'pgdata'), '-m', 'fast', 'stop'],
        {
          encoding: 'utf8',
          windowsHide: true,
        },
      );
      return result.status === 0;
    },
  },

  redis: {
    port: () => Number(urlOrNull(process.env.REDIS_URL)?.port || 6379),
    installed: () =>
      findExe(path.join(servicesDir, 'redis'), 'redis-server.exe') ??
      findExe(path.join(servicesDir, 'redis'), 'redis-server'),
    async start(exe) {
      const password = decodeURIComponent(urlOrNull(process.env.REDIS_URL)?.password ?? '');
      if (!password || password === 'CHANGE_ME') {
        throw new Error('set a password in REDIS_URL in .env first (npm run setup:env does this).');
      }
      const dataDir = path.join(servicesDir, 'redis-data');
      mkdirSync(dataDir, { recursive: true });
      // Config is written to the services folder (outside the repository) on every start,
      // so the password always matches .env and never ends up in git.
      const confPath = path.join(servicesDir, 'redis', 'redis.local.conf');
      const toPosix = (p) => p.replaceAll('\\', '/');
      writeFileSync(
        confPath,
        [
          '# Generated by scripts/services.mjs - do not edit, it is rewritten on every start.',
          'bind 127.0.0.1',
          'protected-mode yes',
          `port ${this.port()}`,
          `requirepass "${password}"`,
          `dir "${toPosix(dataDir)}"`,
          'maxmemory-policy noeviction',
          'appendonly no',
          '',
        ].join('\n'),
      );
      startDetached('redis', exe, [toPosix(confPath)]);
    },
    stop: () => stopByPidFile('redis'),
  },

  mailpit: {
    port: () => Number(process.env.SMTP_PORT || 1025),
    installed: () =>
      findExe(path.join(servicesDir, 'mailpit'), 'mailpit.exe') ??
      findExe(path.join(servicesDir, 'mailpit'), 'mailpit'),
    async start(exe) {
      const ui = urlOrNull(process.env.MAILPIT_UI_URL);
      startDetached('mailpit', exe, [
        '--listen',
        `127.0.0.1:${ui?.port || 8025}`,
        '--smtp',
        `127.0.0.1:${this.port()}`,
        '--database',
        path.join(servicesDir, 'mailpit', 'mailpit.db'),
      ]);
    },
    stop: () => stopByPidFile('mailpit'),
  },
};

const [action = 'status', ...names] = process.argv.slice(2);
const unknown = names.filter((n) => !(n in services));
if (!['start', 'stop', 'status'].includes(action) || unknown.length > 0) {
  console.error('Usage: node scripts/services.mjs <start|stop|status> [postgres|redis|mailpit]');
  process.exit(2);
}
const selected = names.length > 0 ? names : Object.keys(services);

console.log(`Services folder: ${servicesDir}\n`);
let failures = 0;
for (const name of selected) {
  const service = services[name];
  const exe = service.installed();
  const port = service.port();
  const running = await portOpen(port);
  const label = name.padEnd(9);
  try {
    if (action === 'status') {
      const where = exe
        ? 'zip install'
        : 'not in services folder (installer version, or not installed)';
      console.log(`  ${running ? 'RUNNING' : 'stopped'}  ${label} port ${port} - ${where}`);
    } else if (action === 'start') {
      if (running) console.log(`  OK       ${label} already running on port ${port}`);
      else if (!exe)
        console.log(
          `  SKIP     ${label} not in services folder (installer version starts by itself)`,
        );
      else {
        await service.start(exe);
        if (!(await waitForPort(port))) {
          throw new Error(`did not start; see ${path.join(logsDir, `${name}.log`)}`);
        }
        console.log(`  STARTED  ${label} on 127.0.0.1:${port}`);
      }
    } else if (action === 'stop') {
      if (!exe) console.log(`  SKIP     ${label} not managed by this script`);
      else if (service.stop(exe)) console.log(`  STOPPED  ${label}`);
      else console.log(`  -        ${label} was not started by this script`);
    }
  } catch (error) {
    failures += 1;
    console.log(`  FAIL     ${label} ${error instanceof Error ? error.message : error}`);
  }
}
process.exit(failures === 0 ? 0 : 1);
