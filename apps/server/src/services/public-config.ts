import type { PublicConfig } from '@gk/settings';
import type { FastifyRequest } from 'fastify';
import type { ServerContext } from '../context';

const GEO_HEADERS = ['cf-ipcountry', 'x-vercel-ip-country', 'cloudfront-viewer-country', 'x-appengine-country', 'x-country-code'];

/** Country hint from CDN / proxy headers. Only an estimate — used to pre-select the search country. */
export function geoCountryFromHeaders(headers: FastifyRequest['headers']): string | null {
  for (const name of GEO_HEADERS) {
    const raw = headers[name];
    const value = (Array.isArray(raw) ? raw[0] : raw)?.trim().toUpperCase();
    if (value && /^[A-Z]{2}$/.test(value) && value !== 'XX' && value !== 'T1' && value !== 'ZZ') return value;
  }
  return null;
}

export async function buildPublicConfig(ctx: ServerContext, req: FastifyRequest): Promise<PublicConfig> {
  const [features, themes, search, pronunciation, dance, ads, microphone] = await Promise.all([
    ctx.settings.get('features'),
    ctx.settings.get('themes.config'),
    ctx.search.publicStatus(),
    ctx.settings.get('pronunciation.config'),
    ctx.settings.get('dance.config'),
    ctx.settings.get('ads.config'),
    ctx.settings.get('microphone.config'),
  ]);
  return {
    version: ctx.build.version,
    features,
    themes,
    geo: { country: geoCountryFromHeaders(req.headers) },
    search,
    pronunciation,
    dance,
    ads,
    microphone,
  };
}
