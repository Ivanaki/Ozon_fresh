import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { planningContext } from '../server/planner';
import { catalog } from '../shared/catalog';
import { defaultSettings, type Settings } from '../shared/types';

test('212 distinct dishes are available for normal weekly planning', () => {
  const { allowed } = planningContext(defaultSettings);
  assert.equal(allowed.length, 212);
  assert.equal(new Set(catalog.map(dish => dish.id)).size, catalog.length);
  assert.deepEqual(catalog.filter(dish => dish.demoOnly).map(dish => dish.id), ['X01', 'X02', 'X03']);
  assert.equal(new Set(allowed.map(dish => dish.id)).size, allowed.length);
  assert.equal(new Set(allowed.map(dish => dish.name)).size, allowed.length);
});

test('at least seven different breakfasts meet the milk, egg and gluten exclusions', () => {
  const exclusions: Settings['exclusions'] = ['молоко', 'яйца', 'глютен'];
  const { groups } = planningContext({ ...defaultSettings, exclusions });
  const compatibleIds = new Set(groups.breakfast.map(dish => dish.id));
  for (const id of ['B06', 'B13', 'B33', 'B34', 'B35', 'B55', 'B56']) {
    assert(compatibleIds.has(id), id);
  }
  for (const dish of groups.breakfast) {
    assert(!dish.allergens?.some(allergen =>
      ['молоко и продукты его переработки', 'яйца', 'злаки, содержащие глютен'].includes(allergen)
    ), dish.id);
  }
});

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
