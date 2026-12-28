import { readFileSync } from 'node:fs';
import { describe, it, expect, vi } from 'vitest';

const ORIGIN = 'https://altay.test';

/** Runs public/sw.js against a stand-in worker scope and reports whether it handles a request. */
function isHandled(url, destination) {
  const listeners = {};
  const scope = { location: { origin: ORIGIN }, addEventListener: (type, fn) => { listeners[type] = fn; } };
  const caches = { match: async () => undefined, open: async () => ({ put: () => {} }) };
  const source = readFileSync('public/sw.js', 'utf8');
  new Function('self', 'caches', 'fetch', source)(scope, caches, async () => ({ status: 0 }));

  const respondWith = vi.fn();
  listeners.fetch({ request: { method: 'GET', url, destination, mode: 'no-cors' }, respondWith });
  return respondWith.mock.calls.length > 0;
}

describe('service worker', () => {
  // Fetched from the worker, these would be blocked by the CSP's connect-src.
  it.each([
    ['https://upload.wikimedia.org/wikipedia/commons/a/aa/Photo.jpg', 'image'],
    ['https://commons.wikimedia.org/wiki/Special:FilePath/Photo.jpg?width=800', 'image'],
    ['https://images.unsplash.com/photo-1', 'image'],
    ['https://fonts.gstatic.com/s/font.woff2', 'font'],
  ])('leaves %s to the browser', (url, destination) => {
    expect(isHandled(url, destination)).toBe(false);
  });

  it.each([
    [`${ORIGIN}/favicon.svg`, 'image'],
    [`${ORIGIN}/assets/index.js`, 'script'],
    ['https://www.wikidata.org/wiki/Special:EntityData/Q216511.json', ''],
  ])('still handles %s', (url, destination) => {
    expect(isHandled(url, destination)).toBe(true);
  });
});
