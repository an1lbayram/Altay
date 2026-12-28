import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getWikidataDetails } from '../../src/js/services/wikidata.js';
import { getWikipediaInfo } from '../../src/js/services/wikipedia.js';
import { fetchEnrichedPoiDetails } from '../../src/js/services/dataFusion.js';

vi.mock('../../src/js/services/wikidata.js', () => ({ getWikidataDetails: vi.fn() }));
vi.mock('../../src/js/services/wikipedia.js', () => ({ getWikipediaInfo: vi.fn() }));
vi.mock('../../src/js/services/freeApis.js', () => ({
  getLiveWeather: vi.fn(async () => null),
  getElevation: vi.fn(async () => null),
  isUnescoWorldHeritage: () => false,
}));

const filePath = (name) => `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(name)}?width=800`;
const WIKIDATA = filePath('Wikidata.jpg');
const WIKIPEDIA = 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/aa/Wikipedia.jpg/320px-Wikipedia.jpg';
const CATEGORY = filePath('Category photo.jpg');

let lookups = 0;
// Each lookup gets its own category because the service remembers its answers.
const newCategory = () => `Category:Place ${++lookups}`;
const imagesFor = async (tags) =>
  (await fetchEnrichedPoiDetails({ name: 'Test Yeri', lat: 41, lng: 29, tags })).images;

beforeEach(() => {
  getWikidataDetails.mockResolvedValue(null);
  getWikipediaInfo.mockResolvedValue({ extract: 'Metin', thumbnail: '', pageUrl: '' });
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    json: async () => ({ query: { pages: [{ title: 'File:Category photo.jpg', imageinfo: [{ mime: 'image/jpeg' }] }] } }),
  })));
});

describe('place photo sources', () => {
  it('uses the already loaded Wikidata and Wikipedia photos for a category, without a lookup', async () => {
    getWikidataDetails.mockResolvedValue({ imageUrl: WIKIDATA });
    getWikipediaInfo.mockResolvedValue({ extract: 'Metin', thumbnail: WIKIPEDIA });

    expect(await imagesFor({ wikidata: 'Q216511', wikipedia: 'tr:Yerebatan Sarnıcı', wikimedia_commons: 'Category:Basilica Cistern' }))
      .toEqual([WIKIDATA, WIKIPEDIA]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('looks the category up when nothing else has a photo', async () => {
    expect(await imagesFor({ wikimedia_commons: newCategory() })).toEqual([CATEGORY]);
  });

  it('prefers the category over a Wikipedia article that was only matched by name', async () => {
    getWikipediaInfo.mockResolvedValue({ extract: 'Metin', thumbnail: WIKIPEDIA });
    expect(await imagesFor({ wikimedia_commons: newCategory() })).toEqual([CATEGORY, WIKIPEDIA]);
  });

  it('returns no photo when the category lookup fails too', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetch.mockRejectedValue(new Error('offline'));
    expect(await imagesFor({ wikimedia_commons: newCategory() })).toEqual([]);
  });

  it('puts a file or a direct URL first', async () => {
    getWikidataDetails.mockResolvedValue({ imageUrl: WIKIDATA });
    const direct = 'https://example.com/photo.jpg';
    expect(await imagesFor({ wikidata: 'Q1', wikimedia_commons: 'File:Cami.jpg' })).toEqual([filePath('Cami.jpg'), WIKIDATA]);
    expect(await imagesFor({ wikidata: 'Q1', image: direct, wikimedia_commons: 'Category:Cami' })).toEqual([direct, WIKIDATA]);
  });

  it('returns no photo and makes no lookup for a place without image tags', async () => {
    expect(await imagesFor({})).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });
});
