import { createReadStream, type ReadStream } from 'node:fs';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { randomBytes } from 'node:crypto';

/**
 * Where uploaded files live (ADR-0015 §6). Local disk now; an S3-compatible implementation can replace it in
 * Phase 14 without changing the callers. Keys are relative paths built by the API itself, e.g.
 * "tenants/<tenantId>/branding/logo-<hex>.png" (never from user input).
 */
export interface FileStorage {
  /** Writes the whole file atomically (readers never see half a file). */
  write(key: string, data: Buffer): Promise<void>;
  /** The file as a stream with its size, or null if it does not exist. */
  open(key: string): Promise<{ stream: ReadStream; size: number } | null>;
  /** Deletes the file; a missing file is not an error. */
  remove(key: string): Promise<void>;
}

export const FILE_STORAGE = Symbol('FILE_STORAGE');

const SAFE_KEY = /^[a-z0-9][a-z0-9/_.-]*$/;

/** Stores files under one root folder, outside the web root. */
export class LocalDiskStorage implements FileStorage {
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  /** Absolute path of a key; refuses anything that could leave the root folder. */
  private pathOf(key: string): string {
    if (!SAFE_KEY.test(key) || key.split('/').some((part) => part === '' || part === '..'))
      throw new Error('Unsafe storage key');
    const path = resolve(this.root, ...key.split('/'));
    if (!path.startsWith(this.root + sep)) throw new Error('Unsafe storage key');
    return path;
  }

  async write(key: string, data: Buffer): Promise<void> {
    const path = this.pathOf(key);
    await mkdir(dirname(path), { recursive: true });
    const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      await writeFile(temporary, data, { flag: 'wx' });
      await rename(temporary, path);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  }

  async open(key: string): Promise<{ stream: ReadStream; size: number } | null> {
    const path = this.pathOf(key);
    try {
      const info = await stat(path);
      if (!info.isFile()) return null;
      return { stream: createReadStream(path), size: info.size };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  async remove(key: string): Promise<void> {
    await rm(this.pathOf(key), { force: true });
  }
}
