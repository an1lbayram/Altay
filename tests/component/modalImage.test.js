import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fetchEnrichedPoiDetails } from '../../src/js/services/dataFusion.js';
import { openPoiModal } from '../../src/js/components/modal.js';

vi.mock('../../src/js/services/dataFusion.js', () => ({ fetchEnrichedPoiDetails: vi.fn() }));
vi.mock('../../src/js/components/map.js', () => ({ centerMap: vi.fn() }));

const POI = { id: 'node-1', name: 'Yerebatan Sarnıcı', lat: 41, lng: 29, distance: 0.1, tags: {} };
const open = async (images) => {
  fetchEnrichedPoiDetails.mockResolvedValue({ images, extract: 'Metin', specs: [] });
  await openPoiModal(POI);
  return document.getElementById('modal-image');
};
const fail = (img) => img.dispatchEvent(new Event('error'));

describe('place photo in the detail window', () => {
  beforeEach(() => vi.clearAllMocks());

  it('moves to the next photo when one does not load, then to the default, then hides', async () => {
    const img = await open(['https://a.test/1.jpg', 'javascript:alert(1)', 'https://b.test/2.jpg']);
    expect(img.src).toBe('https://a.test/1.jpg');
    fail(img);
    expect(img.src).toBe('https://b.test/2.jpg');
    fail(img);
    expect(img.src).toContain('images.unsplash.com');
    expect(img.classList.contains('invisible')).toBe(false);
    fail(img);
    expect(img.classList.contains('invisible')).toBe(true);
  });

  it('shows the photo area again for the next place and keeps the default when there is no photo', async () => {
    const img = await open([]);
    expect(img.classList.contains('invisible')).toBe(false);
    expect(img.src).toContain('images.unsplash.com');
  });
});
