# ADR-0011: Repository layout and tooling

- **Status:** Accepted (Phase 2 plan approved by the owner, 2026-12-12)
- **Date:** 2026-12-12

## Context
Phase 2 sets up the repository so that every later phase builds on the same foundation.
The owner is a beginner on a Windows PC without Docker and possibly without administrator rights.
Tooling must be simple, free, reproducible in CI, and add as few dependencies as possible.

## Decision
- **Repository root = `taxi-saas-kit/`.** The git repository was moved from the parent folder
  (history kept; files show as renames). Default branch renamed to `main`.
- **npm workspaces** (`apps/*`, `packages/*`). No pnpm/Turborepo/Nx: npm is already installed and enough for 3 packages.
- **Packages:** `apps/api` (NestJS 12), `apps/web` (Next.js 16 App Router, React 19, Tailwind CSS 4),
  `packages/shared` (types/constants, compiled to CommonJS so both apps can use it). `prisma/` arrives in Phase 3.
- **TypeScript 6.0, strict**, plus `noUncheckedIndexedAccess`, `noImplicitOverride`, `noImplicitReturns`.
  TypeScript 7 is not used yet: typescript-eslint, ts-jest and Next.js lint do not support it.
- **API as a CommonJS TypeScript app** loading the ESM-only NestJS 12 packages (Node 24 `require(esm)`).
  This is the official NestJS starter layout. Tests run with Jest 30 + ts-jest + supertest.
- **Configuration:** one `.env` at the repository root, read with Node's built-in `process.loadEnvFile`
  (no dotenv / @nestjs/config). Validated at startup with **zod**; the API refuses to start on invalid
  config and never prints secret values. Swagger is refused in production.
- **ESLint 9** (flat config): type-aware `recommendedTypeChecked` for API/shared, `next/core-web-vitals`
  + `next/typescript` for the website, Prettier for formatting. ESLint 10 waits until the Next.js lint
  plugins support it (Dependabot ignores that major for now).
- **Helper scripts in plain Node (no dependencies):** `dev` (API + web together), `doctor` (checks
  services by talking their protocols on localhost), `services` (start/stop zip-installed services,
  localhost-only configs), `setup-env` (creates `.env` with random local passwords).
- **CI (GitHub Actions):** format check, lint, typecheck, build, tests; `npm audit` (fails on high/critical
  in production dependencies); gitleaks secret scan over full history; least-privilege permissions.
  Dependabot weekly, grouped.

### New dependencies (one line each)
| Package | Why |
|---|---|
| `@nestjs/core`, `@nestjs/common`, `@nestjs/platform-express`, `rxjs`, `reflect-metadata` | Backend framework (approved stack) |
| `@nestjs/swagger` | OpenAPI/Swagger documentation generated from code |
| `helmet` | Secure HTTP headers |
| `zod` | Startup configuration validation with clear error messages |
| `next`, `react`, `react-dom`, `tailwindcss`, `@tailwindcss/postcss`, `postcss` | Website (approved stack) |
| `typescript`, `eslint`, `@eslint/js`, `typescript-eslint`, `eslint-config-next`, `eslint-config-prettier`, `globals`, `prettier` | Code quality (dev only) |
| `jest`, `ts-jest`, `supertest`, `@nestjs/testing` (+ `@types/*`) | Tests (dev only) |
| `@nestjs/cli`, `@nestjs/schematics` | Build/watch the API, code generators (dev only) |

## Alternatives considered
- **pnpm / Turborepo:** faster for big monorepos, but another tool to install and learn. Can be added later without code changes.
- **ESM API (`"type": "module"`):** possible with NestJS 12, but the Jest/ts-jest setup becomes fragile. Revisit later.
- **@nestjs/config + dotenv:** more dependencies for what Node 24 already does; zod gives better validation messages.
- **Vitest instead of Jest:** fine choice too; Jest kept because it is NestJS's default and documented everywhere.

## Consequences
- `npm install` also builds `packages/shared` (postinstall), so both apps can import it immediately.
- `npm audit` shows moderate issues in development-only tools (Jest's `glob`/`minimatch`); production
  dependencies have 0 known vulnerabilities. CI blocks only on high/critical in production dependencies.
- The Nest CLI prints an engine warning on Node 24.14 (wants 24.15+). Harmless; updating Node to the
  latest 24.x removes it. CI uses the latest Node 24.
