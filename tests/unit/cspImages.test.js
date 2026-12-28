import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';

const csp = JSON.parse(readFileSync('vercel.json', 'utf8'))
  .headers.flatMap((rule) => rule.headers)
  .find((header) => header.key === 'Content-Security-Policy').value;
const sources = (name) => csp.split(';').map((d) => d.trim().split(' ')).find(([key]) => key === name);

describe('Content-Security-Policy for place photos', () => {
  // Special:FilePath on commons redirects to thumb. or upload.wikimedia.org, and the CSP is
  // checked again for the redirect target.
  it.each(['commons', 'thumb', 'upload'])('allows images from %s.wikimedia.org', (host) => {
    expect(sources('img-src')).toContain(`https://${host}.wikimedia.org`);
  });

  it('allows the category lookup', () => {
    expect(sources('connect-src')).toContain('https://commons.wikimedia.org');
  });
});
