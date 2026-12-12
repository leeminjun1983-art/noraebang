import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { AppError } from '@gk/shared-types';
import type { Db } from '../db';

const scrypt = promisify(scryptCb) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;
const KEY_LENGTH = 32;

export const ADMIN_ERRORS = {
  NOT_CONFIGURED: 'ADMIN_NOT_CONFIGURED',
  LOGIN_FAILED: 'ADMIN_LOGIN_FAILED',
  LOCKED: 'ADMIN_LOCKED',
  UNAUTHORIZED: 'UNAUTHORIZED',
} as const;

/** Create a storable hash: `scrypt$<salt b64url>$<hash b64url>`. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, KEY_LENGTH);
  return `scrypt$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, saltB64, hashB64] = stored.split('$');
  if (scheme !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64url');
  const actual = await scrypt(password, Buffer.from(saltB64, 'base64url'), expected.length || KEY_LENGTH);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export interface AdminAuthOptions {
  password?: string;
  passwordHash?: string;
  now?: () => number;
  sessionTtlMs?: number;
  maxFailures?: number;
  lockMs?: number;
  failureWindowMs?: number;
}

interface FailureRecord {
  count: number;
  firstAt: number;
  lockedUntil: number;
}

/**
 * Single-operator admin authentication.
 *  - the password comes from the environment (never from the repository);
 *  - sessions are random opaque tokens, stored only as SHA-256 hashes, revocable and time-limited;
 *  - repeated failures from one address lock further attempts for a while.
 */
export class AdminAuthService {
  private storedHash: string | null = null;
  private readonly ready: Promise<void>;
  private readonly failures = new Map<string, FailureRecord>();
  private readonly now: () => number;
  private readonly sessionTtlMs: number;
  private readonly maxFailures: number;
  private readonly lockMs: number;
  private readonly failureWindowMs: number;

  constructor(
    private readonly db: Db,
    options: AdminAuthOptions,
  ) {
    this.now = options.now ?? Date.now;
    this.sessionTtlMs = options.sessionTtlMs ?? 12 * 60 * 60 * 1000;
    this.maxFailures = options.maxFailures ?? 5;
    this.lockMs = options.lockMs ?? 15 * 60 * 1000;
    this.failureWindowMs = options.failureWindowMs ?? 15 * 60 * 1000;
    this.ready = (async () => {
      if (options.passwordHash) this.storedHash = options.passwordHash;
      else if (options.password) this.storedHash = await hashPassword(options.password);
    })();
  }

  async isConfigured(): Promise<boolean> {
    await this.ready;
    return this.storedHash !== null;
  }

  get sessionMaxAgeSec(): number {
    return Math.floor(this.sessionTtlMs / 1000);
  }

  async login(password: unknown, ip: string, userAgent = ''): Promise<{ token: string; expiresAt: string }> {
    await this.ready;
    if (!this.storedHash) {
      throw new AppError(ADMIN_ERRORS.NOT_CONFIGURED, 'Admin password is not configured on the server', { module: 'M14', status: 503 });
    }
    const now = this.now();
    const record = this.failures.get(ip);
    if (record && record.lockedUntil > now) {
      throw new AppError(ADMIN_ERRORS.LOCKED, 'Too many failed attempts. Try again later.', {
        module: 'M14',
        status: 429,
        retryable: true,
        details: { retryAfterSec: Math.ceil((record.lockedUntil - now) / 1000) },
      });
    }
    const ok = typeof password === 'string' && password.length > 0 && password.length <= 256 && (await verifyPassword(password, this.storedHash));
    if (!ok) {
      const fresh = !record || now - record.firstAt > this.failureWindowMs;
      const next: FailureRecord = fresh ? { count: 1, firstAt: now, lockedUntil: 0 } : { ...record, count: record.count + 1 };
      if (next.count >= this.maxFailures) next.lockedUntil = now + this.lockMs;
      this.failures.set(ip, next);
      throw new AppError(ADMIN_ERRORS.LOGIN_FAILED, 'Wrong password', { module: 'M14', status: 401 });
    }
    this.failures.delete(ip);

    const token = randomBytes(32).toString('base64url');
    const expires = new Date(now + this.sessionTtlMs);
    await this.db.query('DELETE FROM admin_sessions WHERE expires_at < $1', [new Date(now)]);
    await this.db.query(
      'INSERT INTO admin_sessions (token_hash, expires_at, ip, user_agent) VALUES ($1, $2, $3, $4)',
      [sha256(token), expires, ip.slice(0, 64), userAgent.slice(0, 256)],
    );
    return { token, expiresAt: expires.toISOString() };
  }

  async verify(token: unknown): Promise<boolean> {
    if (typeof token !== 'string' || token.length < 20 || token.length > 128) return false;
    try {
      const rows = await this.db.query<{ expires_at: Date }>('SELECT expires_at FROM admin_sessions WHERE token_hash = $1', [sha256(token)]);
      const row = rows[0];
      return !!row && new Date(row.expires_at).getTime() > this.now();
    } catch {
      return false;
    }
  }

  async logout(token: unknown): Promise<void> {
    if (typeof token !== 'string') return;
    await this.db.query('DELETE FROM admin_sessions WHERE token_hash = $1', [sha256(token)]);
  }

  /** Revoke every session (used after a suspected leak). */
  async logoutAll(): Promise<void> {
    await this.db.query('DELETE FROM admin_sessions');
  }
}
