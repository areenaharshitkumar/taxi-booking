// Creates the local databases and the two database roles the app uses.
// Safe to run again: existing roles get their password re-synced from .env, existing databases are kept.
//
//   taxi_migrator  owns the tables and runs migrations (no superuser, cannot create databases)
//   taxi_app       used by the running API (no superuser, no BYPASSRLS, cannot change tables)
//
// Databases (all owned by taxi_migrator):
//   <dev db from DATABASE_URL>   e.g. taxi_dev    - your local data
//   <dev db>_test  -> taxi_test                    - automated tests (wiped by the tests)
//   <dev db>_shadow -> taxi_shadow                 - scratch database Prisma uses to check migrations
//
// Connects as the local "postgres" superuser (POSTGRES_SUPERUSER_PASSWORD in .env). Passwords are never printed.
// Usage: npm run db:setup
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(repoRoot, '.env');
if (existsSync(envPath)) process.loadEnvFile(envPath);

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
const IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/;

function fail(message) {
  console.error(`db:setup failed: ${message}`);
  process.exit(1);
}

function readDbUrl(name) {
  const raw = process.env[name];
  if (!raw) fail(`${name} is not set in .env (run: npm run setup:env)`);
  let url;
  try {
    url = new URL(raw);
  } catch {
    fail(`${name} in .env is not a valid URL`);
  }
  const user = decodeURIComponent(url.username);
  const password = decodeURIComponent(url.password);
  const database = url.pathname.replace(/^\//, '');
  if (!IDENTIFIER.test(user)) fail(`${name}: user name must be lowercase letters, digits or _`);
  if (!IDENTIFIER.test(database))
    fail(`${name}: database name must be lowercase letters, digits or _`);
  if (!password || password === 'CHANGE_ME')
    fail(`${name} has no real password (run: npm run setup:env)`);
  // CI may point at a service container hostname; on a developer PC only localhost is allowed.
  if (!process.env.CI && !LOOPBACK.has(url.hostname)) {
    fail(`${name} points to "${url.hostname}". Local development must use 127.0.0.1 only.`);
  }
  return { user, password, database, host: url.hostname, port: Number(url.port || 5432) };
}

const app = readDbUrl('DATABASE_URL');
const migrator = readDbUrl('MIGRATION_DATABASE_URL');
if (app.database !== migrator.database) {
  fail('DATABASE_URL and MIGRATION_DATABASE_URL must point to the same database');
}
if (app.user === migrator.user) fail('the app and migrator roles must be different users');
const superPassword = process.env.POSTGRES_SUPERUSER_PASSWORD;
if (!superPassword || superPassword === 'CHANGE_ME') {
  fail('POSTGRES_SUPERUSER_PASSWORD is not set in .env');
}

const devDb = app.database;
const baseName = devDb.replace(/_dev$/, '');
const databases = [devDb, `${baseName}_test`, `${baseName}_shadow`];

async function connect(database) {
  const client = new pg.Client({
    host: app.host,
    port: app.port,
    user: process.env.POSTGRES_SUPERUSER ?? 'postgres',
    password: superPassword,
    database,
  });
  await client.connect();
  return client;
}

const root = await connect('postgres').catch((error) =>
  fail(`cannot log in as the postgres superuser: ${error.message}`),
);

try {
  // ---- Roles ----
  for (const role of [migrator, app]) {
    const exists = await root.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role.user]);
    const options =
      'LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS ' +
      `PASSWORD ${root.escapeLiteral(role.password)}`;
    await root.query(
      exists.rowCount === 0
        ? `CREATE ROLE ${role.user} WITH ${options}`
        : `ALTER ROLE ${role.user} WITH ${options}`,
    );
    console.log(
      `  role      ${role.user.padEnd(14)} ${exists.rowCount === 0 ? 'created' : 'updated'}`,
    );
  }

  // ---- Databases ----
  for (const database of databases) {
    const exists = await root.query('SELECT 1 FROM pg_database WHERE datname = $1', [database]);
    if (exists.rowCount === 0) {
      await root.query(`CREATE DATABASE ${database} OWNER ${migrator.user} ENCODING 'UTF8'`);
    } else {
      await root.query(`ALTER DATABASE ${database} OWNER TO ${migrator.user}`);
    }
    // Nobody but the two roles may connect; the app role may not create schemas.
    await root.query(`REVOKE ALL ON DATABASE ${database} FROM PUBLIC`);
    await root.query(`GRANT CONNECT, TEMPORARY ON DATABASE ${database} TO ${app.user}`);

    const db = await connect(database);
    try {
      await db.query(`ALTER SCHEMA public OWNER TO ${migrator.user}`);
      await db.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
      await db.query(`GRANT USAGE ON SCHEMA public TO ${app.user}`);
    } finally {
      await db.end();
    }
    console.log(`  database  ${database.padEnd(14)} ${exists.rowCount === 0 ? 'created' : 'ok'}`);
  }
  console.log('\nDatabase setup complete. Next: npm run db:migrate');
} catch (error) {
  fail(error.message);
} finally {
  await root.end();
}
