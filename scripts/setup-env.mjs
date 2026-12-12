// Creates ".env" from ".env.example" and replaces every CHANGE_ME with a random password.
// The passwords are never printed. An existing ".env" is never overwritten.
// Usage: npm run setup:env
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const examplePath = path.join(repoRoot, '.env.example');
const envPath = path.join(repoRoot, '.env');

// Letters and digits only, so the password is safe inside a URL without escaping.
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
function randomPassword(length = 24) {
  const bytes = randomBytes(length);
  let result = '';
  for (const byte of bytes) result += alphabet[byte % alphabet.length];
  return result;
}

/** Name of the variable set on a .env line, or undefined for comments / empty lines. */
const variableName = (line) => /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)?.[1];

if (existsSync(envPath)) {
  // Never overwrite: only ADD variables that are new in .env.example (e.g. after an update).
  const current = readFileSync(envPath, 'utf8');
  const existing = new Set(current.split(/\r?\n/).map(variableName).filter(Boolean));
  const missing = readFileSync(examplePath, 'utf8')
    .split(/\r?\n/)
    .filter((line) => {
      const name = variableName(line);
      return name && !existing.has(name);
    });
  if (missing.length === 0) {
    console.log('.env already exists and is complete - left unchanged.');
    process.exit(0);
  }
  const added = missing.map((line) => line.replace(/CHANGE_ME/g, () => randomPassword()));
  const separator = current.endsWith('\n') ? '' : '\n';
  writeFileSync(envPath, `${current}${separator}${added.join('\n')}\n`, 'utf8');
  console.log(
    `.env already existed: added ${added.length} new setting(s) from .env.example ` +
      `(${added.map((l) => l.split('=')[0]).join(', ')}). Existing values unchanged.`,
  );
  process.exit(0);
}

let replaced = 0;
const content = readFileSync(examplePath, 'utf8').replace(/CHANGE_ME/g, () => {
  replaced += 1;
  return randomPassword();
});
writeFileSync(envPath, content, { encoding: 'utf8', flag: 'wx' });
console.log(`.env created with ${replaced} generated local password(s) (not shown).`);
console.log('It is git-ignored. Never paste it in chat or upload it anywhere.');
