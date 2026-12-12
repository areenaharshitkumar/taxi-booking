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

if (existsSync(envPath)) {
  console.log(
    '.env already exists - left unchanged (delete it yourself first if you really want a new one).',
  );
  process.exit(0);
}

// Letters and digits only, so the password is safe inside a URL without escaping.
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
function randomPassword(length = 24) {
  const bytes = randomBytes(length);
  let result = '';
  for (const byte of bytes) result += alphabet[byte % alphabet.length];
  return result;
}

let replaced = 0;
const content = readFileSync(examplePath, 'utf8').replace(/CHANGE_ME/g, () => {
  replaced += 1;
  return randomPassword();
});
writeFileSync(envPath, content, { encoding: 'utf8', flag: 'wx' });
console.log(`.env created with ${replaced} generated local password(s) (not shown).`);
console.log('It is git-ignored. Never paste it in chat or upload it anywhere.');
