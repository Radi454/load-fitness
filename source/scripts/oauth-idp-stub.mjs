/* A stand-in for the identity provider, for the Google sign-in suite.
 *
 * Google itself cannot be part of an automated run: its authorize page belongs to
 * Google, and the Auth server's Google provider has Google's endpoints compiled in.
 * So this speaks the one protocol the Auth server's generic provider speaks
 * (Keycloak's shape: /protocol/openid-connect/{auth,token,userinfo}) and stands in
 * for the part of the world that is not ours. Everything on our side is real: the
 * Auth server, its flow state, the PKCE challenge it stores, the code it mints, the
 * session it issues, and the database the session reaches.
 *
 * What it can do, switched by the suite between sign-ins:
 *   POST /__control {"behavior":"approve","email":"...","name":"..."}
 *   POST /__control {"behavior":"deny"}     the person closed the Google window
 *
 * Nothing here is part of the app or of a deployment.
 */
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';

const CLIENT_ID = process.env.LOAD_STACK_OAUTH_CLIENT_ID || 'load-test-client';
const CLIENT_SECRET = process.env.LOAD_STACK_OAUTH_CLIENT_SECRET || 'load-test-client-secret';

let mode = { behavior: 'approve', email: 'load-google-a@example.test', name: 'LOAD Google A' };
/** code -> the person who consented. One use each. */
const codes = new Map();
/** access token -> that person, for the userinfo call the Auth server makes. */
const tokens = new Map();
const log = [];

const json = (res, status, body) => {
    const text = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) });
    res.end(text);
};

const readBody = (req) => new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => resolve(raw));
});

const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${server.address().port}`);
    log.push(`${req.method} ${url.pathname}`);

    if (url.pathname === '/__control' && req.method === 'POST') {
        const body = JSON.parse((await readBody(req)) || '{}');
        mode = { ...mode, ...body };
        return json(res, 200, { mode });
    }
    if (url.pathname === '/__state') return json(res, 200, { mode, log: log.slice(-20) });

    /* The page the browser is sent to: consent is granted (or refused) at once. */
    if (url.pathname === '/protocol/openid-connect/auth') {
        const redirect = url.searchParams.get('redirect_uri');
        const state = url.searchParams.get('state') ?? '';
        if (!redirect) return json(res, 400, { error: 'invalid_request', error_description: 'no redirect_uri' });
        if (url.searchParams.get('client_id') !== CLIENT_ID) {
            return json(res, 400, { error: 'invalid_client', error_description: 'unknown client' });
        }
        if (mode.behavior === 'deny') {
            const back = new URL(redirect);
            back.searchParams.set('error', 'access_denied');
            back.searchParams.set('error_description', 'The user denied the request');
            if (state) back.searchParams.set('state', state);
            res.writeHead(302, { Location: back.toString() });
            return res.end();
        }
        const code = randomBytes(16).toString('hex');
        codes.set(code, { email: mode.email, name: mode.name });
        const back = new URL(redirect);
        back.searchParams.set('code', code);
        if (state) back.searchParams.set('state', state);
        res.writeHead(302, { Location: back.toString() });
        return res.end();
    }

    if (url.pathname === '/protocol/openid-connect/token' && req.method === 'POST') {
        const raw = await readBody(req);
        const form = new URLSearchParams(raw);
        const code = form.get('code') ?? '';
        const person = codes.get(code);
        if (!person) return json(res, 400, { error: 'invalid_grant', error_description: 'code not found or already used' });
        codes.delete(code);
        const access = randomBytes(24).toString('hex');
        tokens.set(access, person);
        return json(res, 200, {
            access_token: access,
            token_type: 'Bearer',
            expires_in: 300,
            scope: 'openid profile email',
        });
    }

    if (url.pathname === '/protocol/openid-connect/userinfo') {
        const auth = req.headers.authorization ?? '';
        const access = auth.replace(/^Bearer\s+/i, '');
        const person = tokens.get(access);
        if (!person) return json(res, 401, { error: 'invalid_token' });
        return json(res, 200, {
            sub: person.email,
            email: person.email,
            email_verified: true,
            name: person.name,
            preferred_username: person.email.split('@')[0],
        });
    }

    return json(res, 404, { error: 'not_found', path: url.pathname });
});

server.listen(Number(process.env.PORT ?? 0), '127.0.0.1', () => {
    console.log(JSON.stringify({ url: `http://127.0.0.1:${server.address().port}`, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET }));
});
