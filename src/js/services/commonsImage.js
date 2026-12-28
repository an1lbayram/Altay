/**
 * Wikimedia Commons image helpers.
 *
 * OSM's `wikimedia_commons` tag holds either one file ("File:X.jpg") or a whole category
 * ("Category:X"). Only a file can be turned into an image URL directly; a category name is
 * not a file name, so its photo has to come from another source or from a category lookup.
 */

const COMMONS_FILE_URL = 'https://commons.wikimedia.org/wiki/Special:FilePath/';
const COMMONS_API_URL = 'https://commons.wikimedia.org/w/api.php';
const IMAGE_EXTENSION = /\.(jpe?g|png|gif|webp|svg|tiff?)$/i;
const CATEGORY_LOOKUP_TIMEOUT_MS = 5000;

const categoryCache = new Map();

/** Build an image URL from a Commons file name (without the "File:" prefix). */
export function commonsFileUrl(fileName) {
  return `${COMMONS_FILE_URL}${encodeURIComponent(fileName)}?width=800`;
}

/** Category name when the tag value is a category, otherwise an empty string. */
export function getCommonsCategory(value) {
  const match = /^\s*Category:\s*([^;]+)/i.exec(value || '');
  return match ? match[1].trim() : '';
}

/** Image URL for a tag value naming a single file; empty for categories and other text. */
export function getCommonsFileUrl(value) {
  const first = (value || '').split(/;\s*(?=File:|Category:)/i)[0].trim();
  if (getCommonsCategory(first)) return '';

  const fileName = first.replace(/^File:\s*/i, '');
  const isFile = fileName !== first || IMAGE_EXTENSION.test(fileName);
  return isFile && fileName ? commonsFileUrl(fileName) : '';
}

/**
 * Image URL for OSM's free-form `image` tag. Links to a Commons/Wikipedia *page* about a file
 * are pointed at the file itself; every other http(s) URL is kept as it is.
 */
export function getImageTagUrl(value) {
  const trimmed = (value || '').trim();
  if (!/^https?:\/\//i.test(trimmed)) return getCommonsFileUrl(trimmed);

  const page = /^https?:\/\/[^/]*\.wiki[mp]edia\.org\/wiki\/(?:.*#\/media\/)?(?:File|Dosya):([^?#]+)/i.exec(trimmed);
  if (!page) return trimmed;
  try {
    return commonsFileUrl(decodeURIComponent(page[1]));
  } catch {
    return trimmed;
  }
}

/** First photo in a Commons category, or an empty string when there is none. */
export async function getCategoryImageUrl(category) {
  if (!category) return '';
  if (categoryCache.has(category)) return categoryCache.get(category);

  const params = new URLSearchParams({
    action: 'query',
    generator: 'categorymembers',
    gcmtitle: `Category:${category}`,
    gcmtype: 'file',
    gcmlimit: '20',
    prop: 'imageinfo',
    iiprop: 'mime',
    format: 'json',
    formatversion: '2',
    origin: '*'
  });

  try {
    const response = await fetch(`${COMMONS_API_URL}?${params}`, {
      signal: AbortSignal.timeout(CATEGORY_LOOKUP_TIMEOUT_MS)
    });
    if (!response.ok) return '';

    const data = await response.json();
    // JPEG only: maps, plans and logos in a category are usually SVG/PNG/PDF.
    const photo = (data.query?.pages || []).find((page) => page.imageinfo?.[0]?.mime === 'image/jpeg');
    const url = photo ? getCommonsFileUrl(photo.title) : '';
    categoryCache.set(category, url);
    return url;
  } catch (err) {
    console.warn('Wikimedia Commons category fetch warning:', err);
    return '';
  }
}
