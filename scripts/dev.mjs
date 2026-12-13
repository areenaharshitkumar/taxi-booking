// Starts the API, the background worker and the website together in one terminal (no extra dependencies).
// Usage: npm run dev        Stop: Ctrl + C
import { spawn } from 'node:child_process';

const apps = [
  { name: 'api', script: 'dev:api', color: '\x1b[36m' },
  { name: 'worker', script: 'dev:worker', color: '\x1b[33m' },
  { name: 'web', script: 'dev:web', color: '\x1b[35m' },
];
const reset = '\x1b[0m';
const children = [];
// Keep coloured output through the pipes; NO_COLOR would conflict with FORCE_COLOR.
const { NO_COLOR: _ignored, ...inheritedEnv } = process.env;
const childEnv = { ...inheritedEnv, FORCE_COLOR: '1' };
let shuttingDown = false;

function prefixLines(prefix, stream, target) {
  let buffered = '';
  stream.on('data', (chunk) => {
    buffered += chunk.toString();
    const lines = buffered.split(/\r?\n/);
    buffered = lines.pop() ?? '';
    for (const line of lines) target.write(`${prefix} ${line}\n`);
  });
  stream.on('end', () => {
    if (buffered) target.write(`${prefix} ${buffered}\n`);
  });
}

function stopAll(exitCode) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (child.exitCode === null) {
      if (process.platform === 'win32') {
        // Kill the whole process tree (npm -> node) on Windows.
        spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      } else {
        child.kill('SIGTERM');
      }
    }
  }
  setTimeout(() => process.exit(exitCode), 500);
}

for (const app of apps) {
  // One command string (not separate args) with shell: true, so npm.cmd is found on Windows.
  const child = spawn(`npm run ${app.script}`, {
    shell: true,
    env: childEnv,
  });
  const prefix = `${app.color}[${app.name}]${reset}`;
  prefixLines(prefix, child.stdout, process.stdout);
  prefixLines(prefix, child.stderr, process.stderr);
  child.on('exit', (code) => {
    if (!shuttingDown) {
      console.error(
        `${prefix} stopped (exit code ${code ?? 'unknown'}). Stopping the other app too.`,
      );
      stopAll(code ?? 1);
    }
  });
  children.push(child);
}

process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));
