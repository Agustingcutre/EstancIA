import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';

/**
 * Sirve la vista previa web de la app móvil y reenvía /v1 a la API.
 * expo-sqlite en navegador necesita los encabezados COOP y COEP.
 */
const root = new URL('../apps/mobile/dist/', import.meta.url).pathname;
const api = process.env.API_URL ?? 'http://localhost:8790';
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
};
createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url ?? '/', 'http://x');
    const common = {
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-embedder-policy': 'require-corp',
    };
    try {
      if (url.pathname.startsWith('/v1/')) {
        const parts: Buffer[] = [];
        for await (const c of req) parts.push(c as Buffer);
        const headers = new Headers();
        for (const h of ['authorization', 'content-type', 'x-estancia-client']) {
          const v = req.headers[h];
          if (typeof v === 'string') headers.set(h, v);
        }
        const r = await fetch(api + req.url, {
          method: req.method ?? 'GET',
          headers,
          body: parts.length ? Buffer.concat(parts) : null,
        });
        res
          .writeHead(r.status, { 'content-type': 'application/json' })
          .end(Buffer.from(await r.arrayBuffer()));
        return;
      }
      const path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
      const file = join(root, extname(path) ? path : 'index.html');
      const body = await readFile(file);
      res
        .writeHead(200, {
          ...common,
          'content-type': types[extname(file)] ?? 'application/octet-stream',
        })
        .end(body);
    } catch {
      res.writeHead(404, common).end();
    }
  })();
}).listen(3200);
