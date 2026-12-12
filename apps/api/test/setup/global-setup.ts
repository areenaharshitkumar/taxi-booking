import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { applyTestEnv } from './test-env';

/**
 * Before the whole test run: bring the TEST database to the latest migration (as taxi_migrator).
 * If PostgreSQL is not running, this fails with a clear hint.
 */
export default function globalSetup(): void {
  applyTestEnv();
  const repoRoot = resolve(__dirname, '..', '..', '..', '..');
  try {
    execFileSync(
      process.execPath,
      [resolve(repoRoot, 'node_modules', 'prisma', 'build', 'index.js'), 'migrate', 'deploy'],
      { cwd: repoRoot, env: { ...process.env, PRISMA_HIDE_UPDATE_MESSAGE: '1' }, stdio: 'pipe' },
    );
  } catch (error) {
    const output = (error as { stderr?: Buffer; stdout?: Buffer }).stderr?.toString() ?? '';
    throw new Error(
      'Could not prepare the test database. Is PostgreSQL running (npm run services:start) and was ' +
        `"npm run db:setup" run once?\n${output}`,
    );
  }
}
