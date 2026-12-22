#!/usr/bin/env node
/**
 * Smoke test for a running dashboard: run it right after a deploy, from a machine that can reach the site.
 *
 *   node scripts/ops/smoke-test.mjs https://opmthredds.gem.spc.int/partner2
 *   EXPECT_BUILD_ID=abc123 node scripts/ops/smoke-test.mjs https://opmthredds.gem.spc.int/partner2
 *
 * Options (environment): EXPECT_BUILD_ID (the build id the deploy printed), COUNTRY (default cook-islands),
 * INSECURE=1 (ignore TLS errors; for a machine whose browser lacks the site's CA; leave it off for a real check:
 * the point of running over normal TLS is to prove the basemap and the hazard store load for a real user).
 *
 * Behind a TLS-inspecting proxy (Zscaler re-signs every site), the test browser has its own certificate store and
 * rejects the proxy's certificates, though the machine trusts them. When NODE_EXTRA_CA_CERTS names the proxy's
 * root (as on the SPC laptops), the browser's requests are made by Node instead, which trusts that root as well
 * as the public ones and still refuses a bad certificate, so INSECURE=1 is not needed. NODE_TRUST=0 turns it off.
 *
 * It exits 0 when every check passes, 1 when any fails. A WARN does not fail the run; it names something to look at.
 * It reads the site only: no uploads, no clicks that change data. Exports are checked from the on-screen preview and
 * a download that is discarded.
 */
import { chromium } from '@playwright/test';

const BASE = (process.argv[2] || process.env.BASE_URL || '').replace(/\/$/, '');
if (!BASE) {
  console.error('usage: node scripts/ops/smoke-test.mjs <base url, e.g. https://host/partner2>');
  process.exit(2);
}
const COUNTRY = process.env.COUNTRY || 'cook-islands';
const results = [];
const record = (status, name, detail = '') => {
  results.push({ status, name });
  console.log(`${status.padEnd(4)} ${name}${detail ? ` - ${detail}` : ''}`);
};
const check = (ok, name, detail) => record(ok ? 'PASS' : 'FAIL', name, detail);
const warn = (name, detail) => record('WARN', name, detail);

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  ignoreHTTPSErrors: process.env.INSECURE === '1',
  acceptDownloads: true,
});
const failedTls = [];
const viaNode =
  process.env.INSECURE !== '1' &&
  !!process.env.NODE_EXTRA_CA_CERTS &&
  process.env.NODE_TRUST !== '0';
if (viaNode) {
  console.log(
    `TLS: requests made by Node, trusting ${process.env.NODE_EXTRA_CA_CERTS} and the public roots`
  );
  await context.route('**/*', async route => {
    try {
      await route.fulfill({ response: await route.fetch() });
    } catch (error) {
      // A refused certificate or an unreachable host: fail the request as the browser would
      await route.abort('failed').catch(() => {});
      failedTls.push(
        `${route.request().url().replace(/\?.*/, '')}: ${String(error).split('\n')[0]}`
      );
    }
  });
}
const page = await context.newPage();
const failedRequests = new Map();
const consoleErrors = [];
page.on('requestfailed', r =>
  failedRequests.set(r.url().replace(/\?.*/, ''), r.failure()?.errorText ?? 'failed')
);
page.on(
  'response',
  r => r.status() >= 400 && failedRequests.set(r.url().replace(/\?.*/, ''), `HTTP ${r.status()}`)
);
page.on('console', m => m.type() === 'error' && consoleErrors.push(m.text().slice(0, 160)));
page.on('pageerror', e => consoleErrors.push(`pageerror: ${String(e).slice(0, 160)}`));

const ready = async () => {
  await page
    .waitForFunction(
      () => !/Loading /.test(document.body.innerText) && /advisor/i.test(document.body.innerText),
      null,
      {
        timeout: 120000,
      }
    )
    .catch(() => {});
  await page.waitForTimeout(5000);
};

try {
  // 1. Landing page
  const landing = await page.goto(`${BASE}/`, { waitUntil: 'networkidle', timeout: 60000 });
  check(landing?.ok(), 'landing page loads', `HTTP ${landing?.status()}`);
  check(
    (await page.title()) === 'Pacific Disaster Impact & Exposure',
    'landing title',
    await page.title()
  );
  const html = await landing.text();
  if (process.env.EXPECT_BUILD_ID) {
    check(
      html.includes(process.env.EXPECT_BUILD_ID),
      'serves the expected build id',
      process.env.EXPECT_BUILD_ID
    );
  } else {
    warn('build id not checked', 'set EXPECT_BUILD_ID to the id the deploy printed');
  }
  const cards = await page.locator('main a').allInnerTexts();
  check(cards.length === 4, 'four country cards', `${cards.length}`);
  check(
    !cards.some(c => /Republic of|Kingdom of|Independent State/.test(c)),
    'cards show short country names only'
  );
  const forecastCards = cards.filter(c => /Forecast/.test(c));
  check(
    forecastCards.every(c => /Latest advisory (issued|received) .*\(.*(ago|today)\)/s.test(c)),
    'forecast cards say what the date is and how old it is'
  );

  // 2. Country page: title, load, basemap, hazard store
  failedRequests.clear();
  await page.goto(`${BASE}/${COUNTRY}`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await ready();
  const wantTitle = /^.+ \| Pacific Disaster Impact & Exposure$/;
  check(wantTitle.test(await page.title()), 'country title', await page.title());
  // A tile request the map cancels while panning (ERR_ABORTED) is normal; a style or tile that fails or answers 4xx/5xx is not
  const basemapFailures = [...failedRequests].filter(
    ([u, why]) => /basemaps\.cartocdn\.com/.test(u) && why !== 'net::ERR_ABORTED'
  );
  check(
    basemapFailures.length === 0,
    'basemap style loads over normal TLS',
    JSON.stringify(basemapFailures)
  );
  const zarrFailures = [...failedRequests].filter(([u]) => /\.zarr\//.test(u));
  if (zarrFailures.length) {
    warn(
      'hazard store objects failed to load',
      zarrFailures.map(([u, why]) => `${u.split('.zarr/')[1]} (${why})`).join('; ')
    );
  } else {
    check(true, 'hazard store objects load');
  }

  // 3. Advisory selection keeps the URL in step
  const advisoryParam = () => new URL(page.url()).searchParams.get('advisory');
  const before = advisoryParam();
  const previous = page.getByRole('button', { name: 'Previous advisory' });
  if (await previous.count()) {
    await previous.click();
    await page.waitForTimeout(4000);
    check(
      advisoryParam() !== before,
      'timeline moves the advisory in the URL',
      `${before} -> ${advisoryParam()}`
    );
  } else {
    warn('no timeline to test', 'this country may have fewer than two advisories');
  }

  // 4. Keyboard: no stop lands on a hidden control
  await page.evaluate(() => document.activeElement?.blur());
  const hidden = [];
  for (let i = 1; i <= 40; i++) {
    await page.keyboard.press('Tab');
    const stop = await page.evaluate(() => {
      const e = document.activeElement;
      if (!e || e === document.body) return null;
      const r = e.getBoundingClientRect();
      return {
        name: (e.getAttribute('aria-label') || e.innerText || e.tagName)
          .replace(/\s+/g, ' ')
          .slice(0, 30),
        inert: !!e.closest('[inert]'),
        invisible: r.width === 0 || r.height === 0,
        portal: e.tagName === 'NEXTJS-PORTAL',
      };
    });
    if (stop && !stop.portal && (stop.inert || stop.invisible)) hidden.push(`${i}:${stop.name}`);
  }
  check(
    hidden.length === 0,
    'keyboard focus never lands on a hidden control (40 stops)',
    hidden.join(', ')
  );

  // 5. Exports
  await page.getByRole('button', { name: 'Export' }).first().click();
  await page.waitForTimeout(600);
  const png = page.waitForEvent('download', { timeout: 90000 }).catch(() => null);
  await page
    .getByRole('menuitem')
    .filter({ hasText: /Map image/ })
    .click();
  const download = await png;
  if (download) {
    const stream = await download.createReadStream();
    let bytes = 0;
    for await (const chunk of stream) bytes += chunk.length;
    check(
      bytes > 50_000,
      'map image (PNG) downloads',
      `${download.suggestedFilename()}, ${bytes} bytes`
    );
  } else {
    check(false, 'map image (PNG) downloads');
  }
  await page.waitForTimeout(1500);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Export' }).first().click();
  await page.waitForTimeout(600);
  await page
    .getByRole('menuitem')
    .filter({ hasText: /Forecast brief/ })
    .click();
  await page.waitForTimeout(8000);
  const preview = await page
    .locator('div.fixed.inset-0')
    .first()
    .innerText()
    .catch(() => '');
  check(/Advisory issued: .*UTC/.test(preview), 'brief states the advisory issue time');
  check(
    /Forecast window: .*UTC/.test(preview) || /Forecast window: not recorded/.test(preview),
    'brief states the forecast window'
  );
  check(
    /ADVISORY ISSUED .* AGO|Latest advisory known|SUPERSEDED|ADVISORY TIME NOT RECORDED/.test(
      preview
    ),
    'brief states how old the advisory is'
  );
  check(!/Forecast-track issue time/.test(preview), 'brief uses "Advisory issue time" wording');

  // 6. Console
  const unexpected = consoleErrors.filter(
    e => !/Failed to load resource|zarr|Access to fetch/i.test(e)
  );
  if (unexpected.length) warn('console errors', [...new Set(unexpected)].slice(0, 4).join(' | '));
  else check(true, 'no unexpected console errors');
} catch (error) {
  check(false, 'smoke test ran to the end', String(error).split('\n')[0]);
} finally {
  await browser.close();
}

if (failedTls.length) {
  console.log(`\nRequests Node refused (${failedTls.length}), first few:`);
  for (const line of [...new Set(failedTls)].slice(0, 5)) console.log(`  ${line}`);
}
const failed = results.filter(r => r.status === 'FAIL').length;
const warned = results.filter(r => r.status === 'WARN').length;
console.log(`\n${results.length - failed - warned} passed, ${failed} failed, ${warned} warnings`);
process.exit(failed ? 1 : 0);
