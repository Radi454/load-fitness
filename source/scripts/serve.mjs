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
    '.webp': 'image/webp',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
};

export function startServer({ root: rootDir, port = 0 }) {
    const root = path.resolve(rootDir);
    const server = http.createServer(async (req, res) => {
        try {
            const url = new URL(req.url, 'http://localhost');
            let file = path.join(root, decodeURIComponent(url.pathname));
            if (!file.startsWith(root)) { res.writeHead(403).end('forbidden'); return; }
            const info = await stat(file).catch(() => null);
            if (!info || info.isDirectory()) file = path.join(root, 'index.html');
            const body = await readFile(file);
            res.writeHead(200, {
                'content-type': TYPES[path.extname(file)] || 'application/octet-stream',
                'cache-control': 'no-store',
            });
            res.end(body);
        } catch (err) {
            res.writeHead(500).end(String(err && err.message));
        }
    });
    return new Promise((resolve) => {
        server.listen(port, '127.0.0.1', () => {
            const { port: actual } = server.address();
            resolve({
                url: `http://127.0.0.1:${actual}/`,
                close: () => new Promise((done) => server.close(done)),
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
