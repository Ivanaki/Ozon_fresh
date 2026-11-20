import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { catalog } from '../shared/catalog';

test('each dish has a distinct local WebP photo', () => {
  const photos = new Map<string, string>();
  for (const dish of catalog) {
    assert.match(dish.image, /^\/images\/(?:dishes\/)?[a-z0-9-]+\.webp$/, dish.id);
    const photo = readFileSync(new URL('../public' + dish.image, import.meta.url));
    assert.equal(photo.toString('ascii', 0, 4), 'RIFF', dish.image);
    assert.equal(photo.toString('ascii', 8, 12), 'WEBP', dish.image);
    const digest = createHash('sha256').update(photo).digest('hex');
    assert.equal(photos.get(digest), undefined, `${dish.id} shares a photo with ${photos.get(digest)}`);
    photos.set(digest, dish.id);
  }
});
