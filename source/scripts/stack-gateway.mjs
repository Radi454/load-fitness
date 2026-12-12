/* The gateway the stack harness puts in front of the two servers.
 *
 * A Supabase project answers on one origin: /auth/v1 goes to the Auth server,
 * /rest/v1 goes to PostgREST, and a request that carries only `apikey` is given
 * that key as its bearer token. That last part is Kong's job in a hosted project,
 * and it is the only thing standing between this repository and a client that
 * sends exactly what a browser will send.
 *
 * It runs as its own process so `--keep` can leave the whole stack up for a
 * browser or a second shell.
 *
 *   node scripts/stack-gateway.mjs --port 54321 --auth 9999 --rest 3000
 */
import { createServer, request as httpRequest } from 'node:http';

const arg = (name, fallback) => {
    const at = process.argv.indexOf(`--${name}`);
    return at === -1 ? fallback : Number(process.argv[at + 1]);
};

const port = arg('port', 54321);
const authPort = arg('auth', 9999);
const restPort = arg('rest', 3000);

/* The project's publishable key, which Kong checks on every request. PostgREST
   never sees it and never checks it: a request with a valid bearer token and a
   wrong `apikey` is answered normally by PostgREST, which is why the check has to
   live here to be the check a hosted project does. Passed on the command line so
   the harness can leave the stack up for a browser. */
const anonAt = process.argv.indexOf('--anon');
const anonKey = anonAt === -1 ? null : process.argv[anonAt + 1];

/* Kong answers CORS for a Supabase project: any origin, the headers the client
 * sends, and a preflight that never reaches the upstream. Without this a browser
 * refuses every call, which is what a project's own gateway provides. */
const CORS = (origin) => ({
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, prefer, accept, x-client-info, range',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
    'Access-Control-Expose-Headers': 'content-range, content-location, location, sb-auth-refresh-token-reuse-cause',
    'Access-Control-Max-Age': '86400',
});

const server = createServer((req, res) => {
    const origin = req.headers.origin;
    if (req.method === 'OPTIONS') {
        res.writeHead(204, CORS(origin));
        res.end();
        return;
    }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
        const body = Buffer.concat(chunks);
        const url = req.url || '/';
        let target = null;
        let path = '';
        if (url.startsWith('/auth/v1/')) {
            target = authPort;
            path = url.slice('/auth/v1'.length);
        } else if (url.startsWith('/rest/v1')) {
            target = restPort;
            path = url.slice('/rest/v1'.length) || '/';
        }
        if (target === null) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ message: 'not found' }));
            return;
        }
        if (anonKey && req.headers.apikey !== anonKey) {
            /* The two routes a browser reaches by navigating, not by calling: the Auth
               server's own redirect to the provider and the provider's way back. Kong
               does not ask for a key on either one, and this was measured against a
               hosted project rather than assumed: a GET of
               /auth/v1/authorize with no key and no Authorization header is answered by
               the Auth server (400 "Unsupported provider" when the provider is off),
               not by the gateway (401 "No API key found in request"). Asking for a key
               here would refuse a navigation the real project allows, and the browser
               has no way to add a header to one. */
            const navigated = url.startsWith('/auth/v1/authorize') || url.startsWith('/auth/v1/callback');
            if (!navigated) {
                /* Kong's answer, and the one a person sees when the key typed into
                   Settings does not belong to the project. */
                res.writeHead(401, { ...CORS(origin), 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ message: 'Invalid API key' }));
                return;
            }
        }
        const headers = { ...req.headers };
        if (!headers.authorization && headers.apikey) headers.authorization = `Bearer ${headers.apikey}`;
        headers.host = `127.0.0.1:${target}`;
        const upstream = httpRequest({ host: '127.0.0.1', port: target, path, method: req.method, headers }, (answer) => {
            /* The Auth server answers CORS itself; drop its headers so the browser sees
               one set, not two. */
            const carried = {};
            for (const [name, value] of Object.entries(answer.headers)) {
                if (!name.toLowerCase().startsWith('access-control-')) carried[name] = value;
            }
            res.writeHead(answer.statusCode || 502, { ...carried, ...CORS(origin) });
            answer.pipe(res);
        });
        upstream.on('error', (err) => {
            res.writeHead(502, { 'Content-Type': 'application/json', ...CORS(origin) });
            res.end(JSON.stringify({ message: String(err) }));
        });
        if (body.length) upstream.write(body);
        upstream.end();
    });
});

server.listen(port, '127.0.0.1', () => {
    console.log(`gateway on http://127.0.0.1:${port} -> auth ${authPort}, rest ${restPort}`);
});
