import express, { type RequestHandler } from 'express';
import fs from 'node:fs';
import path from 'node:path';

interface SeaModule {
  isSea(): boolean;
  getAsset(key: string): ArrayBuffer;
}

/** Present only on Node versions that can be built into a single executable. */
const sea = (
  process as { getBuiltinModule?: (id: string) => unknown }
).getBuiltinModule?.('node:sea') as SeaModule | undefined;

/** Running as the packaged executable rather than from a folder of files. */
export const isExecutable = Boolean(sea?.isSea());

/** The built page, from inside the executable or from `distDir`. */
export function serveFrontend(distDir: () => string): RequestHandler | null {
  if (isExecutable && sea) {
    // Written by scripts/build-exe.mjs. Looking names up in this list also
    // means a request path never reaches getAsset, which throws when unknown.
    const names = new Set<string>(
      JSON.parse(Buffer.from(sea.getAsset('index.json')).toString('utf8'))
    );
    return (req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      const requested = req.path.slice(1);
      const name = names.has(requested) ? requested : 'index.html';
      if (name.startsWith('assets/')) {
        res.set('Cache-Control', 'public, max-age=31536000, immutable');
      }
      res.type(path.extname(name)).send(Buffer.from(sea.getAsset(name)));
    };
  }

  const dir = distDir();
  if (!fs.existsSync(dir)) return null;
  const router = express.Router();
  router.use(express.static(dir));
  router.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(dir, 'index.html'));
  });
  return router;
}
