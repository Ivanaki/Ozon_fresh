import assert from 'node:assert/strict';
import test from 'node:test';
import { createInteractivePlan } from '../server/planner';
import { byId } from '../shared/catalog';
import { restorePlan } from '../shared/checkout';
import { addDish, allowedDish, alternatives, dishNotices, planNotices, replaceDish } from '../shared/plan';
import { defaultSettings, meals, type Settings } from '../shared/types';

test('mushrooms and greens are independent exclusions, including in sauces and fillings', () => {
  const mushrooms: Settings = { ...defaultSettings, exclusions: ['грибы'] };
  const greens: Settings = { ...defaultSettings, exclusions: ['зелень'] };
  const cases = [
    ['B28', false, true], // Mushrooms in the julienne filling.
    ['L43', false, false], // Mushrooms in the sauce and dill in the meatballs.
    ['B33', true, false], // Cilantro and dried dill in the satsebeli sauce.
    ['D25', true, false], // Dill in the eggplant rolls.
    ['D23', true, true], // Green peas.
    ['D34', true, true], // Broccoli.
    ['D39', true, true], // Ground coriander.
    ['B49', true, true], // Rosemary extract.
    ['X02', false, false], // No composition or allergen information.
  ] as const;
  for (const [id, withoutMushrooms, withoutGreens] of cases) {
    assert.equal(allowedDish(byId[id], mushrooms), withoutMushrooms, `${id}: грибы`);
    assert.equal(allowedDish(byId[id], greens), withoutGreens, `${id}: зелень`);
  }
});

test('planning, restoration and editing honor both exclusions alongside fish exclusions and soy allergies', async () => {
  const settings: Settings = {
    ...defaultSettings,
    budget: 6500,
    exclusions: ['грибы', 'зелень', 'рыба'],
    allergens: ['соя'],
  };
  const blocked = ['L24', 'L43', 'L03', 'L04', 'D28'];
  const generated = await createInteractivePlan(settings, async ({ user }) => {
    const { weeks } = user as { weeks: { id: number }[] };
    assert(weeks.length > 0);
    return { selected_week: weeks[0].id, comment: 'Рацион на неделю.' };
  });
  const restored = restorePlan(JSON.parse(JSON.stringify(generated)));
  assert(restored);
  assert.deepEqual(restored.settings, settings);
  for (const day of restored.days) {
    for (const meal of meals) {
      assert(day[meal].every((id) => !blocked.includes(id) && allowedDish(byId[id], settings)));
    }
  }

  for (const dishIndex of [0, null]) {
    const lunch = alternatives(restored, 0, 'lunch', dishIndex).map(({ dish }) => dish.id);
    assert(lunch.length > 0);
    assert(lunch.every((id) => !blocked.includes(id) && allowedDish(byId[id], settings)));
  }
  const dinner = alternatives(restored, 0, 'dinner', null).map(({ dish }) => dish.id);
  assert(!dinner.includes('D28'));
  for (const id of blocked) {
    const { meal } = byId[id];
    assert.throws(() => replaceDish(restored, 0, meal, id), /не соответствует условиям/);
    assert.throws(() => addDish(restored, 0, meal, id), /не соответствует условиям/);
  }

  const storedConflict = structuredClone(restored);
  storedConflict.days[0].lunch[0] = 'L43';
  const restoredConflict = restorePlan(storedConflict);
  assert(restoredConflict);
  const warning = planNotices(restoredConflict).find(({ code }) => code === 'conflict');
  assert.equal(warning?.dishIndex, 0);
  assert.match(warning.message, /грибы, зелень/);
  assert.deepEqual(dishNotices(byId.D28, settings).map(({ code }) => code), ['allergy']);
  assert.match(dishNotices(byId.X02, { ...settings, allergens: null })[0].message, /грибы.*зелень/);
});
