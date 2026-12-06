import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { imageRightsMarkup } from './ImageRightsModal.js';

test('rights view preserves source wording and creator/uploader distinction', () => {
  const html = imageRightsMarkup({
    imageId: 'image-1',
    title: 'Source title',
    phylopicUrl: 'https://www.phylopic.org/images/image-1',
    sourceSvgUrl: 'https://images.phylopic.org/image-1/source.svg',
    attribution: 'Verbatim artist wording',
    creator: {
      name: 'Artist Name',
      profileUrl: 'https://api.phylopic.org/contributors/artist',
    },
    uploader: {
      name: 'Uploader Name',
      profileUrl: 'https://api.phylopic.org/contributors/uploader',
    },
    licenseUrl: 'https://creativecommons.org/licenses/by-nc-sa/3.0/',
    sourceLicense: { title: 'CC BY-NC-SA 3.0' },
    rightsAssessment: {
      status: 'included_noncommercial_education',
      conditions: ['attribution', 'noncommercial', 'share_alike'],
      reason: 'Ad-free educational use.',
    },
    sourceMetadata: { build: 564 },
    specificNode: { scientificNames: ['Example species'] },
    retrievedAt: '2026-12-04T00:00:00Z',
    validation: { sha256: 'abc123' },
  });
  assert.match(html, /Verbatim artist wording/);
  assert.match(html, /Creator\/artist<\/dt><dd>Artist Name/);
  assert.match(html, /Uploader\/contributor<\/dt><dd>Uploader Name/);
  assert.match(html, /attribution, noncommercial, share_alike/);
  assert.match(html, /CC BY-NC-SA 3\.0/);
});

test('rights view states missing source metadata honestly', () => {
  const html = imageRightsMarkup({ imageId: 'image-2' });
  assert.match(html, /Creator\/artist<\/dt><dd>Not supplied by source/);
  assert.match(html, /Original artwork<\/dt><dd><span>Not supplied by source/);
  assert.match(html, /Correction\/withdrawal contact configuration is pending/);
});

test('modal exposes dialog semantics and keyboard dismissal/focus trapping', () => {
  const source = readFileSync(
    new URL('./ImageRightsModal.js', import.meta.url),
    'utf8'
  );
  assert.match(source, /role="dialog"/);
  assert.match(source, /aria-modal="true"/);
  assert.match(source, /event\.key === 'Escape'/);
  assert.match(source, /event\.key !== 'Tab'/);
  assert.match(source, /this\.previousFocus\?\.focus/);
});
