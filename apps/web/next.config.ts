import { existsSync } from 'node:fs';
import path from 'node:path';
import type { NextConfig } from 'next';

// Scripts run from apps/web, so the repository root is two folders up.
const repoRoot = path.resolve(process.cwd(), '..', '..');

// One shared ".env" at the repository root for API and website (see .env.example).
const rootEnv = path.join(repoRoot, '.env');
if (existsSync(rootEnv)) {
  process.loadEnvFile(rootEnv);
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  outputFileTracingRoot: repoRoot,
  turbopack: { root: repoRoot },
  // Do not let `next dev` / `next build` write AGENTS.md files into the repository.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
