import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import { DEFAULT_LOCALE, LOCALE_CODES, isLocaleCode, matchLocale, parseAcceptLanguage } from '@gk/i18n';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Env } from '../env';

export interface StaticDirs {
  web: string | null;
  admin: string | null;
}

export function resolveStaticDirs(env: Pick<Env, 'STATIC_WEB_DIR' | 'STATIC_ADMIN_DIR'>, serverDir: string): StaticDirs {
  // serverDir is apps/server/src (tsx) or apps/server/dist (bundle); both are two levels below apps/.
  const web = resolve(env.STATIC_WEB_DIR ?? resolve(serverDir, '../../web/out'));
  const admin = resolve(env.STATIC_ADMIN_DIR ?? resolve(serverDir, '../../admin/out'));
  return {
    web: existsSync(resolve(web, 'index.html')) ? web : null,
    admin: existsSync(resolve(admin, 'index.html')) ? admin : null,
  };
}

function setCacheHeaders(reply: FastifyReply, servedPath: string): void {
  // A pre-compressed copy (index.html.br) follows the rules of the file it stands for.
  const path = servedPath.replace(/\.(br|gz)$/, '');
  // Next.js fingerprints everything under /_next/static, so it can be cached forever.
  if (path.includes('/_next/static/')) reply.header('Cache-Control', 'public, max-age=31536000, immutable');
  // Pages must be revalidated: after a deployment an old page would point at files that are gone.
  else if (path.endsWith('.html')) reply.header('Cache-Control', 'no-cache');
  else reply.header('Cache-Control', 'public, max-age=3600');
}

/**
 * Serve the exported web app (/) and admin app (/admin/). The API server is then the only
 * process needed in production; the same static files can also be put on any CDN.
 */
export async function registerStatic(app: FastifyInstance, dirs: StaticDirs): Promise<void> {
  if (dirs.admin) {
    app.get('/admin', async (_req, reply) => reply.redirect('/admin/', 301));
    await app.register(fastifyStatic, {
      root: dirs.admin,
      prefix: '/admin/',
      decorateReply: false,
      redirect: true,
      index: ['index.html'],
      preCompressed: true,
      setHeaders: (reply, path) => setCacheHeaders(reply, path),
    });
  }

  if (dirs.web) {
    await app.register(fastifyStatic, {
      root: dirs.web,
      prefix: '/',
      wildcard: true,
      redirect: true,
      index: ['index.html'],
      // scripts/build.mjs writes .br / .gz copies next to each text asset.
      preCompressed: true,
      setHeaders: (reply, path) => setCacheHeaders(reply, path),
    });

    // To the visitor's language. A saved choice (cookie) wins over the browser language.
    const toLocale = (page: '' | 'tv/') => async (req: FastifyRequest, reply: FastifyReply) => {
      const cookieLocale = (req.cookies as Record<string, string | undefined> | undefined)?.gk_locale;
      const locale = isLocaleCode(cookieLocale)
        ? cookieLocale
        : matchLocale(parseAcceptLanguage(req.headers['accept-language']), LOCALE_CODES, DEFAULT_LOCALE);
      const query = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
      return reply.header('Cache-Control', 'no-store').header('Vary', 'Accept-Language, Cookie').redirect(`/${locale}/${page}${query}`, 302);
    };
    app.get('/', toLocale(''));
    // The address people type on a TV or a laptop.
    app.get('/tv', toLocale('tv/'));
    app.get('/tv/', toLocale('tv/'));
  }

  app.setNotFoundHandler(async (req, reply) => {
    const path = req.url.split('?')[0] ?? '';
    if (path.startsWith('/api/') || path === '/api' || path.startsWith('/ws')) {
      return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Unknown API route' } });
    }
    if (dirs.web) return sendNotFoundPage(reply);
    return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Static web app is not built (run "pnpm build")' } });
  });
}

function sendNotFoundPage(reply: FastifyReply) {
  return reply.status(404).header('Cache-Control', 'no-cache').sendFile('404.html');
}
