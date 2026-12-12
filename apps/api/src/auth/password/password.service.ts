import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import argon2 from 'argon2';
import { AppError } from '../../common/app-error';
import { APP_CONFIG, type AppConfig } from '../../config/env';

/**
 * argon2id settings. Production values are the OWASP recommendation with extra memory (about
 * 100–300 ms per hash on a small server; ADR-0006 asks to tune to 250–500 ms on the real server in
 * Phase 14). Tests use cheap settings so the suite stays fast; they never reach a real database.
 */
type Argon2Options = {
  type: typeof argon2.argon2id;
  memoryCost: number;
  timeCost: number;
  parallelism: number;
};
export const ARGON2_PRODUCTION: Argon2Options = {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 1,
};
export const ARGON2_TEST: Argon2Options = {
  type: argon2.argon2id,
  memoryCost: 1024,
  timeCost: 1,
  parallelism: 1,
};

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

let commonPasswords: Set<string> | undefined;

/**
 * Most common passwords from the UK NCSC list (via SecLists, MIT licence; see docs/ASSET_LICENSES.md),
 * keeping only those of 8+ characters. Loaded once, offline: no password ever leaves the server.
 */
function loadCommonPasswords(): Set<string> {
  commonPasswords ??= new Set(
    readFileSync(join(__dirname, 'common-passwords.txt'), 'utf8')
      .split('\n')
      .filter((line) => line.length > 0),
  );
  return commonPasswords;
}

export type PasswordProblem = 'TOO_SHORT' | 'TOO_LONG' | 'TOO_COMMON' | 'CONTAINS_EMAIL';

/**
 * NIST 800-63B rules (07 §4): length 8–128, no forced symbols, reject common passwords and the
 * user's own email. Returns the list of problems (empty = acceptable).
 */
export function checkPasswordPolicy(
  password: string,
  context: { email?: string } = {},
): PasswordProblem[] {
  const problems: PasswordProblem[] = [];
  const length = [...password].length; // counts characters, not UTF-16 units
  if (length < PASSWORD_MIN_LENGTH) problems.push('TOO_SHORT');
  if (length > PASSWORD_MAX_LENGTH) problems.push('TOO_LONG');
  const lower = password.toLowerCase();
  if (loadCommonPasswords().has(lower)) problems.push('TOO_COMMON');
  const email = context.email?.toLowerCase();
  const localPart = email?.split('@')[0];
  if (
    email &&
    (lower === email || (localPart && localPart.length >= 4 && lower.includes(localPart)))
  ) {
    problems.push('CONTAINS_EMAIL');
  }
  return problems;
}

const PROBLEM_MESSAGES: Record<PasswordProblem, string> = {
  TOO_SHORT: `Use at least ${PASSWORD_MIN_LENGTH} characters.`,
  TOO_LONG: `Use at most ${PASSWORD_MAX_LENGTH} characters.`,
  TOO_COMMON: 'This password is too common. Choose something harder to guess.',
  CONTAINS_EMAIL: 'Do not use your email address in your password.',
};

@Injectable()
export class PasswordService {
  private readonly options: Argon2Options;
  /** A real hash of a random value: used so a login for an unknown email takes as long as a real one. */
  private dummyHash: Promise<string> | undefined;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.options = config.NODE_ENV === 'test' ? ARGON2_TEST : ARGON2_PRODUCTION;
  }

  /** Throws 400 PASSWORD_TOO_WEAK with the reasons if the password breaks the policy. */
  assertAcceptable(password: string, context: { email?: string } = {}): void {
    const problems = checkPasswordPolicy(password, context);
    if (problems.length > 0) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        'PASSWORD_TOO_WEAK',
        PROBLEM_MESSAGES[problems[0]!],
        {
          problems: problems.map((code) => ({ code, message: PROBLEM_MESSAGES[code] })),
        },
      );
    }
  }

  hash(password: string): Promise<string> {
    return argon2.hash(password, this.options);
  }

  /** False for a wrong password or a malformed stored hash; never throws for a wrong password. */
  async verify(hash: string, password: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, password);
    } catch {
      return false;
    }
  }

  /** Spends the same time as verify() without an account, so response time does not reveal accounts. */
  async verifyDummy(password: string): Promise<void> {
    this.dummyHash ??= argon2.hash(`dummy-${Math.random()}`, this.options);
    await this.verify(await this.dummyHash, password);
  }
}
