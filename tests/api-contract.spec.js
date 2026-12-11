import { test, expect } from '@playwright/test';
import { OVERPASS_ENDPOINTS } from '../src/js/services/overpass.js';

// Contract tests against the REAL, live third-party APIs the app depends on (Overpass,
// Nominatim, Wikipedia) — everywhere else in this suite these are mocked for determinism,
// but that means a silent upstream response-shape change would never be caught. This file
// is the deliberate exception: it verifies our assumptions about their response shape still
// hold. Deliberately NOT part of `npm test` / the main CI job — these are public, shared-use,
// rate-limited services, and hitting them on every push would be both unfriendly and flaky.
// Run manually via `npm run test:api`, e.g. on a periodic schedule or before a release.
const USER_AGENT = 'AltayApp/1.0 (https://an1lbayram-github-io.vercel.app/)';

// Bu dosyanin amaci ucuncu taraf servislerin YANIT SEKLINI dogrulamak, ayakta
// olup olmadiklarini izlemek degil. Overpass gibi paylasimli ornekler duzenli
// olarak 429/5xx donuyor (haftalik zamanlanmis is bu yuzden "Overpass HTTP
// 504" ile dusuyordu). Gecici durum kodlarinda birkac kez tekrar deniyoruz;
// servis hala musait degilse testi basarisiz saymak yerine atliyoruz - boylece
// sadece gercek sozlesme degisiklikleri kirmiziya dusuruyor.
//
// 406: overpass-api.de 2026'dan beri yuk altindayken ve yogun istemcileri
// (GitHub Actions gibi paylasimli bulut IP'leri dahil) keserken 406 Not
// Acceptable donuyor - 26 Ekim calistirmasi buna takildi. Zaman asimi /
// baglanti hatalari da istek nesnesi yerine istisna firlattigi icin eskiden
// tekrar denenmeden testi dusuruyordu; artik onlar da gecici sayiliyor.
// src/js/services/overpass.js ile ayni: Overpass sorgu basarisiz olunca HTTP 200 + remark donuyor.
const OVERPASS_RUNTIME_ERROR = /runtime error|timed out|out of memory/i;

const TRANSIENT_STATUSES =new Set([406, 408, 425, 429, 500, 502, 503, 504]);
const RETRY_DELAYS_MS = [2000, 5000];

// Tek bir deneme: ya { res } ya da { reason } (gecici hata aciklamasi) doner.
async function attempt(send) {
  try {
    const res = await send();
    if (TRANSIENT_STATUSES.has(res.status())) return { reason: `HTTP ${res.status()}` };
    return { res };
  } catch (err) {
    // request.get/post zaman asiminda veya ag hatasinda istisna firlatir.
    return { reason: String(err?.message || err).split('\n')[0] };
  }
}

async function fetchWithRetry(send) {
  let result = await attempt(send);
  for (const delay of RETRY_DELAYS_MS) {
    if (result.res) return result;
    await new Promise((resolve) => setTimeout(resolve, delay));
    result = await attempt(send);
  }
  return result;
}

async function fetchOrSkip(send, label) {
  const { res, reason } = await fetchWithRetry(send);
  test.skip(!res, `${label} gecici olarak musait degil (${reason}); sozlesme bu calistirmada dogrulanamadi.`);
  return res;
}

test.describe('Real API contracts', () => {
  // Playwright ilk argumanin mutlaka nesne cozumlemesi (destructuring) ile
  // yazilmasini istiyor; `(_fixtures, testInfo)` yazildiginda dosya daha
  // toplanma asamasinda "First argument must use the object destructuring
  // pattern" hatasi verip cikiyordu - bu yuzden zamanlanmis is her hafta
  // tek satirlik "exit code 1" ile dusuyordu.
  // eslint-disable-next-line no-empty-pattern
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'Desktop Chrome (PC)', 'One project is enough — these hit real, rate-limited public services.');
  });

  test('Nominatim /search returns the shape nominatim.js expects', async ({ request }) => {
    const res = await fetchOrSkip(
      () =>
        request.get('https://nominatim.openstreetmap.org/search', {
          params: { format: 'json', q: 'İstanbul', addressdetails: 1, limit: 5, 'accept-language': 'tr,en' },
          headers: { 'User-Agent': USER_AGENT },
        }),
      'Nominatim /search'
    );
    expect(res.ok(), `Nominatim search HTTP ${res.status()}`).toBeTruthy();

    const data = await res.json();
    expect(Array.isArray(data)).toBeTruthy();
    expect(data.length).toBeGreaterThan(0);

    const first = data[0];
    expect(typeof first.display_name).toBe('string');
    expect(Number.isFinite(parseFloat(first.lat))).toBeTruthy();
    expect(Number.isFinite(parseFloat(first.lon))).toBeTruthy();
    // nominatim.js reads item.address?.city/town/province/state/county as a fallback chain —
    // at least one of those should exist for a well-known city query.
    const address = first.address || {};
    const hasCityLikeField = ['city', 'town', 'province', 'state', 'county'].some((k) => address[k]);
    expect(hasCityLikeField).toBeTruthy();
  });

  test('Nominatim /reverse returns the shape nominatim.js expects', async ({ request }) => {
    const res = await fetchOrSkip(
      () =>
        request.get('https://nominatim.openstreetmap.org/reverse', {
          params: { format: 'json', lat: 41.0082, lon: 28.9784, zoom: 10, 'accept-language': 'tr,en' },
          headers: { 'User-Agent': USER_AGENT },
        }),
      'Nominatim /reverse'
    );
    expect(res.ok(), `Nominatim reverse HTTP ${res.status()}`).toBeTruthy();

    const data = await res.json();
    expect(data.address).toBeTruthy();
    const hasCityLikeField = ['city', 'town', 'province', 'state', 'county'].some((k) => data.address[k]);
    expect(hasCityLikeField).toBeTruthy();
  });

  test('Overpass /interpreter returns the shape overpass.js expects', async ({ request }) => {
    // Her ayna en fazla bir kez, uygulamadaki 15 sn'lik sinirla deneniyor.
    test.setTimeout(30000 + OVERPASS_ENDPOINTS.length * 20000);

    // Small radius, single well-known historic landmark (Hagia Sophia) — keeps the query
    // (and load on the shared public instance) minimal.
    const query = '[out:json][timeout:25];(nwr["historic"](around:300,41.0086,28.9802););out center;';

    // Uygulama gibi aynalari sirayla dene. Ayni sunucuya hemen tekrar
    // vurmuyoruz: OSM wiki'si 406/429 sonrasi en az 30 sn beklenmesini, tekrar
    // tekrar 406/429 alan istemcilerin daha hizli banlandigini soyluyor.
    const failures = [];
    let data = null;

    for (const endpoint of OVERPASS_ENDPOINTS) {
      const host = new URL(endpoint).host;
      const result = await attempt(() =>
        request.post(endpoint, {
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'User-Agent': USER_AGENT,
            // overpass-api.de Referer/Origin'i olmayan istekleri zaman zaman 406 ile reddediyor;
            // tarayicidaki uygulama bunu zaten otomatik gonderiyor.
            Referer: 'https://an1lbayram-github-io.vercel.app/',
          },
          data: `data=${encodeURIComponent(query)}`,
          timeout: 15000,
        })
      );

      if (!result.res?.ok()) {
        failures.push({
          host,
          // 403: aynalar paylasimli bulut IP'lerini (CI runner'lari dahil) toptan engelleyebiliyor.
          transient: !result.res || result.res.status() === 403,
          detail: result.reason ?? `HTTP ${result.res.status()}`,
        });
        continue;
      }

      // Some Overpass mirrors or intermediaries return an HTML/XML error page with HTTP 200.
      // Treat an unparsable body as a temporary mirror failure and try the next endpoint.
      // A valid JSON response with an unexpected shape remains a contract failure below.
      let parsed;
      try {
        parsed = JSON.parse(await result.res.text());
      } catch {
        failures.push({
          host,
          transient: true,
          detail: 'HTTP 200, yanit gecerli JSON degil (HTML/XML veya bozuk govde)',
        });
        continue;
      }

      // overpass.js ile ayni kural: sorgu sunucuda hata verdiyse (remark ile) ya da
      // `elements` dizisi yoksa uygulama bir sonraki aynaya geciyor. Test de oyle yapmali;
      // tek bir aynanin hatali cevabi tum sozlesmeyi kirmizi yapmasin. Hicbir ayna
      // gecerli sonuc vermezse asagidaki expect, her aynanin ne dondurdugunu yazarak duser.
      if (parsed?.remark && OVERPASS_RUNTIME_ERROR.test(parsed.remark)) {
        failures.push({ host, transient: true, detail: `HTTP 200, sorgu hatasi: ${parsed.remark}` });
        continue;
      }
      // overpass-api.de yuk altindayken ya da paylasimli bulut IP'lerini keserken HTTP 200 ile
      // yalnizca { "error": "..." } donduruyor. Bu bir erisim sorunu, sozlesme degisikligi degil.
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed.elements) && 'error' in parsed) {
        failures.push({ host, transient: true, detail: `HTTP 200, sunucu hatasi: ${String(parsed.error).slice(0, 200)}` });
        continue;
      }
      if (!parsed || !Array.isArray(parsed.elements)) {
        const keys = parsed && typeof parsed === 'object' ? Object.keys(parsed).join(',') : typeof parsed;
        const remark = parsed?.remark ? `; remark: ${String(parsed.remark).slice(0, 200)}` : '';
        failures.push({ host, transient: false, detail: `HTTP 200, JSON'da elements dizisi yok (anahtarlar: ${keys}${remark})` });
        continue;
      }

      data = parsed;
      break;
    }

    const summary = failures.map((f) => `${f.host}: ${f.detail}`).join(' | ');
    // No usable mirror and only availability/transport failures: skip rather than report a
    // false contract regression. A valid JSON payload with the wrong shape still fails below.
    test.skip(!data && failures.every((f) => f.transient), `Tum Overpass aynalari gecici olarak kullanilamiyor (${summary}).`);
    expect(data, `Gecerli JSON donduren Overpass aynasi yok: ${summary}`).toBeTruthy();
    expect(Array.isArray(data.elements)).toBeTruthy();
    expect(data.elements.length).toBeGreaterThan(0);

    const el = data.elements[0];
    expect(['node', 'way', 'relation']).toContain(el.type);
    expect(typeof el.id).toBe('number');
    // overpass.js reads el.lat/el.lon directly for nodes, or el.center.lat/lon for way/relation.
    const hasCoords = (typeof el.lat === 'number' && typeof el.lon === 'number') ||
      (el.center && typeof el.center.lat === 'number' && typeof el.center.lon === 'number');
    expect(hasCoords).toBeTruthy();
    expect(el.tags).toBeTruthy();
  });

  test('Wikipedia REST summary endpoint returns the shape wikipedia.js expects', async ({ request }) => {
    const res = await fetchOrSkip(
      () =>
        request.get('https://tr.wikipedia.org/api/rest_v1/page/summary/Ayasofya', {
          // Wikimedia'nin User-Agent politikasi: varsayilan istemci UA'si yerine iletisim bilgili UA.
          headers: { 'User-Agent': USER_AGENT },
        }),
      'Wikipedia /page/summary'
    );
    expect(res.ok(), `Wikipedia summary HTTP ${res.status()}`).toBeTruthy();

    const data = await res.json();
    expect(typeof data.title).toBe('string');
    expect(typeof data.extract).toBe('string');
    expect(data.extract.length).toBeGreaterThan(0);
  });
});
