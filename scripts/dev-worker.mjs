// Development runner for the background worker (ADR-0014 §8). No extra dependencies.
// The API's "nest start --watch" compiles everything (also src/worker.ts) into apps/api/dist. This script waits
// for that fresh build, then runs the worker with "node --watch", which restarts it whenever dist changes.
// If the worker stops with an error (e.g. while a rebuild is half written), it is started again.
// Usage: started by "npm run dev"; alone: npm run dev:worker (after "npm run build -w @taxi/api").
import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const apiDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'api');
const entry = resolve(apiDir, 'dist', 'worker.js');
const startedAt = Date.now();
const FRESH_BUILD_WAIT_MS = 90_000;
let child = null;
let stopping = false;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function waitForBuild() {
  for (;;) {
    if (existsSync(entry)) {
      const fresh = statSync(entry).mtimeMs >= startedAt - 1000;
      if (fresh) return;
      if (Date.now() - startedAt > FRESH_BUILD_WAIT_MS) {
        console.log('No fresh API build seen; starting the worker from the existing build.');
        return;
      }
    }
    await sleep(1000);
  }
}

function start() {
  child = spawn(process.execPath, ['--watch', entry], { cwd: apiDir, stdio: 'inherit' });
  child.on('exit', (code) => {
    child = null;
    if (stopping) return;
    console.log(`Worker stopped (exit code ${code ?? 'unknown'}); starting it again in 3 seconds.`);
    setTimeout(start, 3000);
  });
}

function stop() {
  stopping = true;
  if (child) child.kill();
  setTimeout(() => process.exit(0), 300);
}

process.on('SIGINT', stop);
process.on('SIGTERM', stop);

console.log('Waiting for the API build...');
await waitForBuild();
start();
