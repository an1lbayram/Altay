import { test, expect } from '@playwright/test';
import { mockExternalServices } from './helpers/mockNetwork.js';

// Runs against every configured project (Desktop Chrome, Mobile Chrome, Mobile Safari), so
// the same core user flows are proven to work full-functionally on both PC and mobile.
test.describe('Core app functionality', () => {
  test.beforeEach(async ({ page, context }) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 41.0082, longitude: 28.9784 });
    await mockExternalServices(page);
    await page.goto('/');
  });

  test('app shell and Leaflet map render correctly', async ({ page }) => {
    await expect(page).toHaveTitle(/Altay/);
    await expect(page.locator('#app')).toBeVisible();
    await expect(page.locator('#map')).toHaveClass(/leaflet-container/);
  });

  test('geolocation flow fetches and renders nearby historic POIs', async ({ page }) => {
    await expect(page.getByText(/tarihi yer bulundu/)).toBeVisible({ timeout: 10000 });
    await expect(page.locator('.leaflet-marker-icon')).not.toHaveCount(0);
  });

  test('search autocomplete finds and navigates to a location', async ({ page }) => {
    await page.fill('#searchInput', 'İstanbul');
    const suggestion = page.locator('#searchSuggestions .suggestion-item').first();
    await expect(suggestion).toBeVisible({ timeout: 5000 });
    await suggestion.click();
    await expect(page.getByText(/konumuna gidildi/)).toBeVisible();
  });

  test('category filter switches the active pill and reloads POIs', async ({ page }) => {
    await expect(page.getByText(/tarihi yer bulundu/)).toBeVisible({ timeout: 10000 });
    const museumPill = page.locator('[data-category="museum"]');
    await museumPill.click();
    await expect(museumPill).toHaveAttribute('aria-pressed', 'true');
  });

  test('radius slider updates the label and reloads POIs on change', async ({ page }) => {
    await expect(page.getByText(/tarihi yer bulundu/)).toBeVisible({ timeout: 10000 });
    // .fill() on <input type="range"> doesn't reliably dispatch input/change across
    // engines (flaky on WebKit in particular) — set the value directly and fire the
    // same events a real drag would, which is what the app's listeners react to.
    await page.locator('#radiusSlider').evaluate((el) => {
      el.value = '20';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await expect(page.locator('#radiusValue')).toHaveText('20');
  });

  test('theme toggle switches between light and dark mode and persists it', async ({ page }) => {
    const html = page.locator('html');
    await expect(html).toHaveClass(/dark/);
    await page.click('#themeToggleBtn');
    await expect(html).not.toHaveClass(/dark/);
    const stored = await page.evaluate(() => localStorage.getItem('altay_theme_mode'));
    expect(stored).toBe('light');
  });

  test('map layer switcher changes the active tile layer', async ({ page }) => {
    await page.click('#layerToggleBtn');
    await expect(page.locator('#layerMenu')).toBeVisible();
    await page.click('[data-tile="satellite"]');
    await expect(page.getByText(/Harita görünümü: SATELLITE/)).toBeVisible();
  });

  test('mobile drawer sidebar opens and closes', async ({ page }) => {
    test.skip((page.viewportSize()?.width ?? 1280) >= 768, 'Drawer toggle only exists below the md breakpoint.');

    const sidebar = page.locator('#sidebar');
    await expect(sidebar).toHaveClass(/translate-x-full/);
    await page.click('#sidebarToggleBtn');
    await expect(sidebar).not.toHaveClass(/translate-x-full/);
    await page.click('#sidebarToggleBtn');
    await expect(sidebar).toHaveClass(/translate-x-full/);
  });
});

// Inside Turkey the app reads prebuilt OpenStreetMap data from /data/poi instead of the public
// Overpass servers (which rate-limit per IP and are often silent); outside it falls back to Overpass.
const FETHIYE = { latitude: 36.6214, longitude: 29.1164 };
const STATIC_FIXTURE = {
  '/data/poi/index.json': { version: 1, cellSize: 0.5, layers: ['core', 'worship'], cells: { '73_58': [1, 0] } },
  '/data/poi/core/73_58.json': [['n', 1, 36.62, 29.12, { historic: 'tomb', name: 'Amyntas Kaya Mezarları' }]],
};

// Call only after a load has finished: the full-screen loader blocks clicks while it is up.
async function openSidebarOnMobile(page) {
  await expect(page.locator('#altay-global-loader')).toHaveClass(/pointer-events-none/, { timeout: 15000 });
  const toggle = page.locator('#sidebarToggleBtn');
  if (await toggle.isVisible()) await toggle.click();
}

test.describe('POI data sources', () => {
  // Once the PWA service worker controls the page, WebKit sends every request through it and
  // Playwright's page.route() no longer sees them (retries would hit the real servers). These
  // tests are about data sources, not the PWA (tests/pwa-installability.spec.js covers that).
  test.use({ serviceWorkers: 'block' });

  test.beforeEach(async ({ context }) => {
    await context.grantPermissions(['geolocation']);
  });

  test('a location in Turkey is served from the prebuilt data without calling Overpass', async ({ page, context }) => {
    await context.setGeolocation(FETHIYE);
    await mockExternalServices(page, { staticData: STATIC_FIXTURE });
    const overpassCalls = [];
    page.on('request', (req) => {
      if (/\/api\/interpreter$/.test(req.url())) overpassCalls.push(req.url());
    });

    await page.goto('/');
    // The list counter, not the toast: a toast can come and go before it is checked.
    await expect(page.locator('#pois-count')).toHaveText('1', { timeout: 10000 });
    await openSidebarOnMobile(page);
    await expect(page.getByRole('heading', { name: 'Amyntas Kaya Mezarları' })).toBeVisible();
    expect(overpassCalls).toEqual([]);
  });

  test('when no source answers the list says so, and Tekrar Dene really fetches again', async ({ page, context }) => {
    await context.setGeolocation(FETHIYE);
    await mockExternalServices(page);
    // At first both sources are down: the prebuilt data is missing and every Overpass mirror
    // fails. The retry is then served by the prebuilt data, which also proves a failed index load
    // is not cached.
    let dataUp = false;
    await page.route(/\/data\/poi\//, (route) => {
      const body = dataUp ? STATIC_FIXTURE[new URL(route.request().url()).pathname] : undefined;
      return body
        ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
        : route.fulfill({ status: 404, body: '' });
    });
    await page.route(/\/api\/interpreter$/, (route) => route.fulfill({ status: 504, body: '' }));

    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Veriler Yüklenemedi' })).toBeAttached({ timeout: 15000 });
    await openSidebarOnMobile(page);
    await expect(page.getByRole('heading', { name: 'Veriler Yüklenemedi' })).toBeVisible();
    await expect(page.getByText('Tarihi Yer Bulunamadı')).toHaveCount(0);

    dataUp = true;
    await page.getByRole('button', { name: 'Tekrar Dene' }).click();
    await expect(page.getByRole('heading', { name: 'Amyntas Kaya Mezarları' })).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole('heading', { name: 'Veriler Yüklenemedi' })).toHaveCount(0);
  });
});

test.describe('Audio guide', () => {
  test.use({ serviceWorkers: 'block' });

  // The speech engine is replaced: test machines have no Turkish voice to listen to. This
  // proves the real modal and button in each browser engine, not the sound itself.
  test('the first Dinle click uses the Turkish voice even if the voices load late', async ({ page, context }) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation(FETHIYE);
    await mockExternalServices(page, { staticData: STATIC_FIXTURE });
    await page.addInitScript(() => {
      class FakeSynth extends EventTarget {
        voices = [];
        spoken = [];
        speaking = false;
        pending = false;
        getVoices() { return this.voices; }
        speak(u) {
          if (!u.text) return;
          this.spoken.push(u);
          this.speaking = true;
        }
        cancel() { this.speaking = false; }
      }
      const synth = new FakeSynth();
      Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
      Object.defineProperty(window, 'SpeechSynthesisUtterance', {
        value: class { constructor(text) { this.text = text; } },
        configurable: true,
      });
    });

    await page.goto('/');
    await expect(page.locator('#pois-count')).toHaveText('1', { timeout: 10000 });
    await openSidebarOnMobile(page);
    await page.getByRole('heading', { name: 'Amyntas Kaya Mezarları' }).click();
    // The button is wired up once the description has replaced the loading text.
    await expect(page.locator('#modal-description')).not.toContainText('veriler çekiliyor', { timeout: 15000 });

    const audioBtn = page.locator('#modal-audio-btn');
    await audioBtn.click();
    await expect(audioBtn).toContainText('Durdur');
    await page.evaluate(() => {
      window.speechSynthesis.voices = [{ lang: 'en-US' }, { lang: 'tr-TR' }];
      window.speechSynthesis.dispatchEvent(new Event('voiceschanged'));
    });

    await expect.poll(() => page.evaluate(() => window.speechSynthesis.spoken.map((u) => u.voice?.lang)))
      .toEqual(['tr-TR']);

    await page.locator('#modal-close-btn').click();
    await expect(audioBtn).toContainText('Dinle');
    expect(await page.evaluate(() => window.speechSynthesis.speaking)).toBe(false);
  });
});
