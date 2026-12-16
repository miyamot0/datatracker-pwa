import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';

const root = path.resolve('dist');
const origin = 'https://datatracker.smallnstats.com';
const vercel = JSON.parse(await readFile('vercel.json', 'utf8'));
const headers = Object.fromEntries(vercel.headers[0].headers.map(({ key, value }) => [key.toLowerCase(), value]));
const html = await readFile(path.join(root, 'index.html'), 'utf8');
assert.match(html, /<meta\s+http-equiv="Content-Security-Policy"/i);
assert.match(html, /<script[^>]+integrity=/i);
assert.ok(headers['content-security-policy'], 'Missing Vercel CSP response header');

const mime = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.ico': 'image/x-icon',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};
const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
try {
  const context = await browser.newContext();
  const failures = [];
  const scripts = new Set();
  const styles = new Set();
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      failures.push(`Unexpected network request: ${url.href}`);
      await route.abort();
      return;
    }
    const pathname = url.pathname === '/' ? '/index.html' : url.pathname;
    const file = path.resolve(root, `.${decodeURIComponent(pathname)}`);
    if (!file.startsWith(`${root}${path.sep}`)) {
      throw new Error(`Invalid asset path: ${pathname}`);
    }
    try {
      const body = await readFile(file);
      if (pathname.endsWith('.js')) scripts.add(pathname);
      if (pathname.endsWith('.css')) styles.add(pathname);
      await route.fulfill({
        status: 200,
        headers: {
          ...(pathname === '/index.html' ? headers : {}),
          'content-type': mime[path.extname(file)] ?? 'application/octet-stream',
        },
        body,
      });
    } catch (error) {
      failures.push(`Failed to serve ${pathname}: ${error}`);
      await route.abort();
    }
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__cspViolations.push(`${event.effectiveDirective}: ${event.blockedURI}`);
    });
  });
  page.on('pageerror', (error) => failures.push(`Page error: ${error.message}`));
  await page.goto(`${origin}/`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'DataTracker', exact: true }).waitFor();
  assert.ok(await page.locator('img').evaluateAll((images) => images.some((image) => image.complete && image.naturalWidth > 0)),
    'Expected at least one image to load');
  await page.getByRole('link', { name: 'Program Documentation' }).click();
  await page.waitForURL(/#\/documentation/);
  await page.waitForLoadState('networkidle');
  assert.ok(scripts.size > 2, 'Expected application and dynamically imported scripts to load');
  assert.ok(styles.size > 0, 'Expected the application stylesheet to load');
  await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated', null, { timeout: 15000 });
  assert.deepEqual(await page.evaluate(() => window.__cspViolations), [], 'Unexpected CSP violations during startup and navigation');
  assert.deepEqual(failures, [], 'Unexpected request or runtime failures');

  await page.evaluate(() => {
    const script = document.createElement('script');
    script.textContent = 'window.__unexpectedInlineExecution = true';
    document.head.appendChild(script);
  });
  await page.waitForFunction(() => window.__cspViolations.some((entry) => entry.startsWith('script-src-elem:')));
  assert.equal(await page.evaluate(() => window.__unexpectedInlineExecution), undefined, 'CSP allowed an inline script');
  console.log('Hosted production CSP smoke test passed.');
} finally {
  await browser.close();
}
