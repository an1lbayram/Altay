import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  getCategoryImageUrl,
  getCommonsCategory,
  getCommonsFileUrl,
  getImageTagUrl,
} from '../../src/js/services/commonsImage.js';

const filePath = (name) => `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(name)}?width=800`;

describe('wikimedia_commons tag', () => {
  it('recognises a category and never turns it into a file URL', () => {
    expect(getCommonsCategory('Category:Basilica Cistern')).toBe('Basilica Cistern');
    expect(getCommonsCategory('category: Basilica Cistern')).toBe('Basilica Cistern');
    expect(getCommonsFileUrl('Category:Basilica Cistern')).toBe('');
    expect(getCommonsFileUrl('Category:Odd name.jpg')).toBe('');
  });

  it('builds a file URL for "File:" values and bare file names', () => {
    expect(getCommonsCategory('File:Katip Şemseddin Mosque.jpg')).toBe('');
    expect(getCommonsFileUrl('File:Katip Şemseddin Mosque.jpg')).toBe(filePath('Katip Şemseddin Mosque.jpg'));
    expect(getCommonsFileUrl('Avcılar Merkez Cami.jpg')).toBe(filePath('Avcılar Merkez Cami.jpg'));
  });

  it('uses the first of several files', () => {
    expect(getCommonsFileUrl('File:A.jpg;File:B.jpg')).toBe(filePath('A.jpg'));
  });

  it.each([undefined, '', 'File:', '25 marca'])('returns nothing for %j', (value) => {
    expect(getCommonsCategory(value)).toBe('');
    expect(getCommonsFileUrl(value)).toBe('');
  });
});

describe('image tag', () => {
  it('keeps direct URLs unchanged', () => {
    const url = 'https://upload.wikimedia.org/wikipedia/commons/0/0e/Deydinler_Mahallesi_Camii_%28Mart_2025%29.jpg';
    expect(getImageTagUrl(url)).toBe(url);
  });

  it('points a Commons or Wikipedia page about a file at the file', () => {
    expect(getImageTagUrl('https://commons.wikimedia.org/wiki/File:Alibeyk%C3%B6y_Mosque.jpg')).toBe(filePath('Alibeyköy_Mosque.jpg'));
    expect(getImageTagUrl('https://tr.wikipedia.org/wiki/Hereke_Kalesi#/media/Dosya:Hereke_kalesi_(1)_01.jpg')).toBe(filePath('Hereke_kalesi_(1)_01.jpg'));
  });

  it('accepts file names and drops text that is not an image', () => {
    expect(getImageTagUrl('File:TCG Uluçalireis (S 338).jpg')).toBe(filePath('TCG Uluçalireis (S 338).jpg'));
    expect(getImageTagUrl('41.025636375873965, 28.974171693853222')).toBe('');
    expect(getImageTagUrl(undefined)).toBe('');
  });
});

describe('getCategoryImageUrl', () => {
  const page = (title, mime) => ({ title, imageinfo: [{ mime }] });
  const respond = (pages) => fetch.mockResolvedValue({ ok: true, json: async () => ({ query: pages && { pages } }) });

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('returns the first photo, skipping plans and drawings, and asks only once', async () => {
    respond([page('File:Plan.svg', 'image/svg+xml'), page('File:Plan.png', 'image/png'), page('File:Sarnıç.jpg', 'image/jpeg')]);

    expect(await getCategoryImageUrl('With photo')).toBe(filePath('Sarnıç.jpg'));
    expect(await getCategoryImageUrl('With photo')).toBe(filePath('Sarnıç.jpg'));

    expect(fetch).toHaveBeenCalledTimes(1);
    const url = new URL(fetch.mock.calls[0][0]);
    expect(url.origin).toBe('https://commons.wikimedia.org');
    expect(url.searchParams.get('gcmtitle')).toBe('Category:With photo');
  });

  it('returns nothing for an empty category, a failed request or no category', async () => {
    respond(undefined);
    expect(await getCategoryImageUrl('Empty')).toBe('');
    fetch.mockRejectedValue(new Error('offline'));
    expect(await getCategoryImageUrl('Offline')).toBe('');
    fetch.mockClear();
    expect(await getCategoryImageUrl('')).toBe('');
    expect(fetch).not.toHaveBeenCalled();
  });
});
