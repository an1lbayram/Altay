import { getWikipediaInfo } from './wikipedia.js';
import { getWikidataDetails } from './wikidata.js';
import { getLiveWeather, getElevation, isUnescoWorldHeritage } from './freeApis.js';
import { getCategoryImageUrl, getCommonsCategory, getCommonsFileUrl, getImageTagUrl } from './commonsImage.js';

/**
 * Extracts the fulfilled value from a Promise.allSettled() result, logging the
 * source name on rejection so one failing API never blocks the others.
 */
function settledOrFallback(result, sourceName, fallback = null) {
  if (result.status === 'fulfilled') return result.value;
  console.warn(`Data fusion: "${sourceName}" kaynağı başarısız oldu, diğer kaynaklarla devam ediliyor.`, result.reason);
  return fallback;
}

/**
 * Photo URLs to try for a place, best first. The caller moves on to the next one when a URL
 * fails to load (dead link, web page instead of an image, host outside the CSP).
 * A Commons category is looked up only when no source loaded for this place has its photo.
 */
async function resolveImages(tags, wikidataInfo, wikiInfo) {
  const wikipediaImage = wikiInfo.thumbnail || '';
  const images = [
    getImageTagUrl(tags.image),
    getCommonsFileUrl(tags.wikimedia_commons),
    wikidataInfo?.imageUrl || ''
  ];

  // Without a wikipedia tag the article was matched by name, so the tagged category wins.
  const category = getCommonsCategory(tags.wikimedia_commons);
  const hasTrustedPhoto = wikidataInfo?.imageUrl || (tags.wikipedia && wikipediaImage);
  if (category && !hasTrustedPhoto) images.push(await getCategoryImageUrl(category));

  images.push(wikipediaImage);
  return [...new Set(images.filter(Boolean))];
}

/**
 * Multi-Source Data Fusion Engine (OSM + Wikidata + Wikipedia + Wikimedia + Open-Meteo + Open-Elevation + UNESCO)
 * Her kaynak birbirinden bağımsız çözümlenir: biri başarısız olsa/throw etse bile
 * diğer kaynaklar bloklanmaz ve sonuç güvenli varsayılan değerlerle doldurulur.
 */
export async function fetchEnrichedPoiDetails(poi, regionContext = '') {
  const poiCoords = { lat: poi.lat, lng: poi.lng };
  const tags = poi.tags || {};

  // 1. Independent, fault-tolerant parallel API fetches (one failure never blocks the rest)
  const wikidataId = tags.wikidata || tags['subject:wikidata'];

  const [wikidataResult, weatherResult, elevationResult] = await Promise.allSettled([
    wikidataId ? getWikidataDetails(wikidataId) : Promise.resolve(null),
    getLiveWeather(poi.lat, poi.lng),
    getElevation(poi.lat, poi.lng)
  ]);

  const wikidataInfo = settledOrFallback(wikidataResult, 'Wikidata', null);
  const weatherData = settledOrFallback(weatherResult, 'Open-Meteo', null);
  const elevationMeters = settledOrFallback(elevationResult, 'Open-Elevation', null);

  // 2. Fetch Wikipedia summary with strict region & coordinate validation (isolated failure)
  const wikipediaTag = tags.wikipedia || (wikidataInfo?.label ? `tr:${wikidataInfo.label}` : '');
  const [wikiResult] = await Promise.allSettled([
    getWikipediaInfo(wikipediaTag, poi.name, regionContext, poiCoords)
  ]);
  const wikiInfo = settledOrFallback(wikiResult, 'Wikipedia', {
    title: poi.name,
    extract: 'Bu tarihi mekan için bilgi hazırlanmaktadır.',
    thumbnail: '',
    pageUrl: '',
    description: ''
  });

  // 3. Check UNESCO World Heritage status
  const isUnesco = isUnescoWorldHeritage(poi.name, tags);

  // 4. Fused Image Resolution Priority
  const images = await resolveImages(tags, wikidataInfo, wikiInfo);

  // 5. Fused Text Description Resolution
  let finalExtract = wikiInfo.extract;
  if (!finalExtract || finalExtract === 'Bu tarihi mekan için bilgi hazırlanmaktadır.') {
    if (wikidataInfo?.description) {
      finalExtract = `${poi.name}, ${wikidataInfo.description}.`;
    } else if (poi.description) {
      finalExtract = poi.description;
    } else {
      finalExtract = 'Bu tarihi mekan için detaylı arşiv araştırması devam etmektedir.';
    }
  }

  // 6. Fused Historical & Geographic Specs
  const specs = [];
  const inceptionVal = wikidataInfo?.inception || tags.start_date || tags['building:year'];
  if (inceptionVal) specs.push({ label: 'Dönem / Yapım Yılı', val: inceptionVal });

  const architectVal = wikidataInfo?.architect || tags.architect;
  if (architectVal) specs.push({ label: 'Mimarı / Ustası', val: architectVal });

  const civilizationVal = wikidataInfo?.civilization;
  if (civilizationVal) specs.push({ label: 'Uygarlık / Kültür', val: civilizationVal });

  if (elevationMeters !== null) specs.push({ label: 'Rakım (Deniz Seviyesi)', val: `${elevationMeters} m` });
  if (tags.historic) specs.push({ label: 'Tarihi Sınıfı', val: tags.historic.toUpperCase() });
  if (tags.heritage) specs.push({ label: 'Tescil Statüsü', val: `Tescilli Kültür Varlığı (${tags.heritage})` });

  return {
    title: poi.name,
    extract: finalExtract,
    images,
    pageUrl: wikiInfo.pageUrl || (wikidataId ? `https://www.wikidata.org/wiki/${wikidataId}` : ''),
    specs,
    weather: weatherData,
    elevation: elevationMeters,
    isUnesco,
    wikidataInfo,
    isVerified: !!(wikidataId || tags.wikipedia || tags.heritage || isUnesco)
  };
}
