import { describe, expect, it } from 'vitest';
import { loadEnv, MIN_ADMIN_PASSWORD_LENGTH } from './env';

const GOOD_PASSWORD = 'a-long-enough-password';

describe('M19 required configuration [F-M19-04]', () => {
  it('production has no start-up problems when the required settings are present', () => {
    const { env, fatal } = loadEnv({ NODE_ENV: 'production', ADMIN_PASSWORD: GOOD_PASSWORD, YOUTUBE_API_KEY: 'k', DATABASE_URL: 'postgres://db/app' });
    expect(fatal).toEqual([]);
    expect(env.NODE_ENV).toBe('production');
  });

  it('production refuses to start without an admin password — there is no default account', () => {
    const { fatal } = loadEnv({ NODE_ENV: 'production' });
    expect(fatal.join('\n')).toMatch(/ADMIN_PASSWORD/);
    // An empty value is the same as a missing one.
    expect(loadEnv({ NODE_ENV: 'production', ADMIN_PASSWORD: '  ' }).fatal.join('\n')).toMatch(/ADMIN_PASSWORD/);
    // A prepared hash is accepted instead of the plain password.
    expect(loadEnv({ NODE_ENV: 'production', ADMIN_PASSWORD_HASH: 'scrypt$abc$def' }).fatal).toEqual([]);
  });

  it('production refuses a short admin password', () => {
    const short = 'x'.repeat(MIN_ADMIN_PASSWORD_LENGTH - 1);
    expect(loadEnv({ NODE_ENV: 'production', ADMIN_PASSWORD: short }).fatal.join('\n')).toMatch(/at least 12/);
    expect(loadEnv({ NODE_ENV: 'production', ADMIN_PASSWORD: 'x'.repeat(MIN_ADMIN_PASSWORD_LENGTH) }).fatal).toEqual([]);
  });

  it('production refuses the fake search data used by the automated tests', () => {
    const { fatal } = loadEnv({ NODE_ENV: 'production', ADMIN_PASSWORD: GOOD_PASSWORD, SEARCH_PROVIDER: 'fixture' });
    expect(fatal.join('\n')).toMatch(/fixture/);
  });

  it('uses the address and the commit a hosting platform (Render) provides, unless the operator set them', () => {
    const base = { NODE_ENV: 'production', ADMIN_PASSWORD: GOOD_PASSWORD };
    const hosted = loadEnv({ ...base, RENDER_EXTERNAL_URL: 'https://sing.onrender.com', RENDER_GIT_COMMIT: 'abc1234', GIT_SHA: 'unknown' });
    expect(hosted.fatal).toEqual([]);
    expect(hosted.env.PUBLIC_BASE_URL).toBe('https://sing.onrender.com');
    expect(hosted.env.GIT_SHA).toBe('abc1234');
    expect(hosted.env.KEEP_AWAKE_URL).toBe('https://sing.onrender.com');
    const own = loadEnv({ ...base, PUBLIC_BASE_URL: 'https://sing.example.com', GIT_SHA: 'fedcba9', RENDER_EXTERNAL_URL: 'https://sing.onrender.com', RENDER_GIT_COMMIT: 'abc1234' });
    expect(own.env.PUBLIC_BASE_URL).toBe('https://sing.example.com');
    expect(own.env.GIT_SHA).toBe('fedcba9');
    expect(loadEnv(base).env.PUBLIC_BASE_URL).toBeUndefined();
    expect(loadEnv(base).env.KEEP_AWAKE_URL).toBeUndefined();
  });

  it('malformed values are reported instead of being silently replaced', () => {
    const { fatal } = loadEnv({ NODE_ENV: 'production', ADMIN_PASSWORD: GOOD_PASSWORD, PORT: 'not-a-number', PUBLIC_BASE_URL: 'nope' });
    expect(fatal.join('\n')).toMatch(/PORT/);
    expect(fatal.join('\n')).toMatch(/PUBLIC_BASE_URL/);
  });

  it('a missing search key is a warning, not a lie: search is reported as unavailable', () => {
    const { fatal, warnings } = loadEnv({ NODE_ENV: 'production', ADMIN_PASSWORD: GOOD_PASSWORD });
    expect(fatal).toEqual([]);
    expect(warnings.join('\n')).toMatch(/YOUTUBE_API_KEY/);
  });

  it('development starts without an admin password but says the dashboard is locked', () => {
    const { fatal, warnings } = loadEnv({ NODE_ENV: 'development' });
    expect(fatal).toEqual([]);
    expect(warnings.join('\n')).toMatch(/admin dashboard is disabled/);
  });
});
