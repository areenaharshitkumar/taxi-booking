// Starts / stops the local services that were installed WITHOUT an installer ("Plan B" in
// docs/LOCAL_SETUP_WINDOWS.md): PostgreSQL (zip), Redis (zip) and Mailpit (exe).
// Services installed with an installer (Windows services) start automatically and are skipped.
//
// Usage:
//   npm run services:start            start everything that is installed in the services folder
//   npm run services:stop             stop it again
//   npm run services:status           show what is running
//   npm run services:start -- redis   only one service: postgres | redis | mailpit
//   npm run services:init -- postgres one-time: create the PostgreSQL database folder
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  closeSync,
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

function startDetached(name, exe, args, logName = name) {
  mkdirSync(logsDir, { recursive: true });
  mkdirSync(runDir, { recursive: true });
  const log = openSync(path.join(logsDir, `${logName}.log`), 'a');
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
    /** One-time: creates the database folder with the superuser password from .env. */
    init(pgCtl) {
      const dataDir = path.join(servicesDir, 'pgdata');
      if (existsSync(dataDir)) return 'already initialised (database folder exists)';
      const password = process.env.POSTGRES_SUPERUSER_PASSWORD ?? '';
      if (!password || password === 'CHANGE_ME') {
        throw new Error(
          'set POSTGRES_SUPERUSER_PASSWORD in .env first (npm run setup:env does this).',
        );
      }
      // initdb reads the password from a file; it is written privately and deleted right after.
      const pwFile = path.join(os.tmpdir(), `taxi-pg-${randomBytes(8).toString('hex')}.txt`);
      writeFileSync(pwFile, password, { mode: 0o600, flag: 'wx' });
      try {
        const initdb = path.join(
          path.dirname(pgCtl),
          path.basename(pgCtl).replace('pg_ctl', 'initdb'),
        );
        const result = spawnSync(
          initdb,
          [
            '-D',
            dataDir,
            '-U',
            'postgres',
            '-A',
            'scram-sha-256',
            '-E',
            'UTF8',
            '--no-locale',
            `--pwfile=${pwFile}`,
          ],
          { encoding: 'utf8', windowsHide: true },
        );
        if (result.status !== 0) {
          rmSync(dataDir, { recursive: true, force: true }); // do not leave a half-created folder
          throw new Error((result.stderr || result.stdout || 'initdb failed').trim());
        }
      } finally {
        rmSync(pwFile, { force: true });
      }
      return `database folder created: ${dataDir} (superuser "postgres", password from .env)`;
    },
    async start(pgCtl) {
      const dataDir = path.join(servicesDir, 'pgdata');
      if (!existsSync(dataDir)) {
        throw new Error(
          `database folder not found: ${dataDir}. Run "npm run services:init -- postgres" first.`,
        );
      }
      mkdirSync(logsDir, { recursive: true });
      // pg_ctl's output goes to a FILE, not a pipe: on Windows the started server inherits the
      // handles, and a pipe would make this script wait forever.
      const pgCtlLogPath = path.join(logsDir, 'pg_ctl.log');
      const pgCtlLog = openSync(pgCtlLogPath, 'w');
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
        { stdio: ['ignore', pgCtlLog, pgCtlLog], windowsHide: true },
      );
      closeSync(pgCtlLog);
      if (result.status !== 0) {
        const detail = readFileSync(pgCtlLogPath, 'utf8').trim();
        throw new Error(`${detail || 'pg_ctl failed'} (logs: ${logsDir})`);
      }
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
      const exeDir = path.dirname(exe);
      const dataDir = path.join(servicesDir, 'redis-data');
      mkdirSync(dataDir, { recursive: true });
      mkdirSync(logsDir, { recursive: true });
      // The Windows (msys2/cygwin) Redis build misreads "C:/..." paths, so every path is given
      // relative to the Redis folder, which is the working directory of the process.
      const rel = (target) => path.relative(exeDir, target).replaceAll('\\', '/');
      // Config is written to the services folder (outside the repository) on every start,
      // so the password always matches .env and never ends up in git.
      writeFileSync(
        path.join(exeDir, 'redis.local.conf'),
        [
          '# Generated by scripts/services.mjs - do not edit, it is rewritten on every start.',
          'bind 127.0.0.1',
          'protected-mode yes',
          `port ${this.port()}`,
          `requirepass "${password}"`,
          `dir "${rel(dataDir)}"`,
          `logfile "${rel(path.join(logsDir, 'redis.log'))}"`,
          'maxmemory-policy noeviction',
          'appendonly no',
          '',
        ].join('\n'),
      );
      startDetached('redis', exe, ['redis.local.conf'], 'redis-console');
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
if (!['init', 'start', 'stop', 'status'].includes(action) || unknown.length > 0) {
  console.error(
    'Usage: node scripts/services.mjs <init|start|stop|status> [postgres|redis|mailpit]',
  );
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
    if (action === 'init') {
      if (!service.init) console.log(`  -        ${label} nothing to initialise`);
      else if (!exe) console.log(`  SKIP     ${label} not in services folder`);
      else console.log(`  OK       ${label} ${service.init(exe)}`);
    } else if (action === 'status') {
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
