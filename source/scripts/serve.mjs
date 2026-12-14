/* Static server for the built site (repo root: index.html + assets/).
   Used by the e2e tests and handy for a local check:
     npm run build && npm run serve   ->  http://127.0.0.1:8080/
*/
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
    '.webp': 'image/webp',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
};

/* `gate` lets a test stand in for the network: it is asked about every request
   before it is answered and may hold it (`delayMs`) or refuse it (`status`). The
   offline run uses it to reproduce a document that is slower than the worker's
   navigation wait, and a host that answers 503. Every request is recorded, so a
   test can prove a retry happened instead of assuming it. */
export function startServer({ root: rootDir, port = 0, gate = null }) {
    const root = path.resolve(rootDir);
    const requests = [];
    const server = http.createServer(async (req, res) => {
        try {
            const url = new URL(req.url, 'http://localhost');
            /* The row records what the gate did to this request, so a failing run
               can say which request was held or refused instead of guessing. */
            const row = { method: req.method, path: url.pathname, mode: req.headers['sec-fetch-mode'] || '', at: Date.now(), delayedMs: 0, status: 0 };
            requests.push(row);
            const plan = gate ? await gate(req, url) : null;
            if (plan && plan.delayMs) {
                row.delayedMs = plan.delayMs;
                await new Promise((done) => setTimeout(done, plan.delayMs));
            }
            if (res.destroyed || res.writableEnded) return;
            if (plan && plan.status) {
                row.status = plan.status;
                res.writeHead(plan.status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
                res.end('unavailable');
                return;
            }
            let file = path.join(root, decodeURIComponent(url.pathname));
            if (!file.startsWith(root)) { res.writeHead(403).end('forbidden'); return; }
            const info = await stat(file).catch(() => null);
            /* A directory answers with its own index.html, the way a static host
               does: the app is also served from a subpath (…/load-fitness-preview/),
               and that request must not fall back to the parent's page. */
            if (info && info.isDirectory()) file = path.join(file, 'index.html');
            /* An unknown path is a 404, the way a real host answers it. Answering
               it with the root page and a 200 would let a case depend on a
               document no real host would serve. */
            else if (!info) {
                res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
                res.end('not found');
                return;
            }
            const body = await readFile(file);
            res.writeHead(200, {
                'content-type': TYPES[path.extname(file)] || 'application/octet-stream',
                'cache-control': 'no-store',
            });
            res.end(body);
        } catch (err) {
            /* The client may have gone away while the gate held the request. */
            try { res.writeHead(500).end(String(err && err.message)); } catch { /* nothing left to answer */ }
        }
    });
    return new Promise((resolve) => {
        server.listen(port, '127.0.0.1', () => {
            const { port: actual } = server.address();
            resolve({
                url: `http://127.0.0.1:${actual}/`,
                requests,
                close: () => new Promise((done) => {
                    server.closeAllConnections?.();
                    server.close(() => done());
                }),
            });
        });
    });
}

if (process.argv[1] && process.argv[1].endsWith('serve.mjs')) {
    const root = path.resolve(import.meta.dirname, '..', '..');
    const port = Number(process.env.PORT || 8080);
    const { url } = await startServer({ root, port });
    console.log(`serving ${root} at ${url}`);
}
