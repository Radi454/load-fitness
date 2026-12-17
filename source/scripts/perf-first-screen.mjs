/* First-screen timing on the built site, under the conditions Ibrahim measured.
 *
 *   npm run build:preview && node scripts/perf-first-screen.mjs
 *
 * What it does, and why each part is here:
 *   - serves the repository root the way the e2e suite does (scripts/serve.mjs):
 *     no compression, `cache-control: no-store`, so every run reads the real
 *     bytes off the wire;
 *   - a fresh browser profile per run, so nothing is in the HTTP cache or in a
 *     service worker from an earlier run. "First load, no cache" is a property of
 *     the run, not of the harness's good intentions;
 *   - 10 Mbps down, 80 ms latency, 4x CPU throttle over CDP: the numbers are
 *     measured on the same throttles Ibrahim used;
 *   - the clock is the page's own performance.now(), read at the moment the
 *     Today screen is in the document, so the number starts at navigation start;
 *   - median of three runs, with all three printed.
 *
 * The last line is machine-readable (PERF line, JSON) so a CI job or another
 * script can read it without parsing prose.
 */
import { chromium } from 'playwright-core';
import path from 'node:path';
import { startServer } from './serve.mjs';

const repoDir = path.resolve(import.meta.dirname, '..', '..');

/* The moment the app opens on. `.ld-boot` is the mark drawn before the store is
   read; the Today screen is the first card of the tab the app starts on. */
const READY = '.ld-app:not(.ld-boot) .ld-main .gb-card';

const RUNS = Number(process.env.PERF_RUNS || 3);
const DOWNLOAD = 1250000; /* bytes/s: 10 Mbps */
const UPLOAD = 625000;
const LATENCY_MS = 80;
const CPU_RATE = 4;

const median = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const server = await startServer({ root: repoDir, port: 0 });
const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
    args: ['--no-sandbox'],
});

const runs = [];
try {
    for (let i = 0; i < RUNS; i += 1) {
        const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
        const page = await context.newPage();
        const cdp = await context.newCDPSession(page);
        await cdp.send('Network.enable');
        await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
        await cdp.send('Network.emulateNetworkConditions', {
            offline: false,
            latency: LATENCY_MS,
            downloadThroughput: DOWNLOAD,
            uploadThroughput: UPLOAD,
            connectionType: 'cellular3g',
        });
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_RATE });

        await page.goto(server.url, { waitUntil: 'commit', timeout: 120000 });
        await page.waitForSelector(READY, { state: 'attached', timeout: 120000 });
        const measured = await page.evaluate(() => {
            const nav = performance.getEntriesByType('navigation')[0];
            const resources = performance.getEntriesByType('resource');
            const bytes = resources.reduce((sum, r) => sum + (r.transferSize || r.encodedBodySize || 0), 0);
            const byType = {};
            for (const r of resources) {
                const kind = r.initiatorType || 'other';
                byType[kind] = (byType[kind] || 0) + (r.transferSize || r.encodedBodySize || 0);
            }
            return {
                firstScreenMs: performance.now(),
                domContentLoadedMs: nav ? nav.domContentLoadedEventEnd : null,
                loadEventMs: nav ? nav.loadEventEnd : null,
                htmlBytes: nav ? nav.transferSize : null,
                resourceBytes: bytes,
                bytesByInitiator: byType,
                requests: resources.length,
                blocking: resources
                    .filter((r) => r.renderBlockingStatus === 'blocking')
                    .map((r) => new URL(r.name).pathname),
            };
        });
        runs.push(measured);
        await context.close();
    }
} finally {
    await browser.close();
    await server.close();
}

const times = runs.map((r) => r.firstScreenMs);
const result = {
    runs: times.map((t) => Math.round(t)),
    medianMs: Math.round(median(times)),
    medianSeconds: Number((median(times) / 1000).toFixed(2)),
    resourceBytesMedian: Math.round(median(runs.map((r) => r.resourceBytes))),
    htmlBytes: runs[0].htmlBytes,
    requestsMedian: Math.round(median(runs.map((r) => r.requests))),
    bytesByInitiator: runs[0].bytesByInitiator,
    renderBlocking: runs[0].blocking,
    conditions: { downloadBps: DOWNLOAD, latencyMs: LATENCY_MS, cpuRate: CPU_RATE, runs: RUNS, cache: 'disabled', compression: 'none' },
};

for (const [index, run] of runs.entries()) {
    console.log(`run ${index + 1}: first screen ${(run.firstScreenMs / 1000).toFixed(2)} s`
        + `  (DCL ${run.domContentLoadedMs === null ? '-' : (run.domContentLoadedMs / 1000).toFixed(2)} s,`
        + ` load ${run.loadEventMs === null ? '-' : (run.loadEventMs / 1000).toFixed(2)} s,`
        + ` ${(run.resourceBytes / 1048576).toFixed(2)} MB in ${run.requests} requests)`);
}
console.log(`median of ${RUNS}: ${result.medianSeconds} s`);
console.log(`render-blocking: ${result.renderBlocking.length ? result.renderBlocking.join(', ') : 'none reported'}`);
console.log(`bytes by initiator: ${JSON.stringify(result.bytesByInitiator)}`);
console.log(`PERF ${JSON.stringify(result)}`);
