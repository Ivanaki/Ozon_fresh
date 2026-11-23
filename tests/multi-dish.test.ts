import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlan, PlanningError } from '../server/planner';
import { byId, catalog } from '../shared/catalog';
import {
  addDish,
  alternatives,
  planNotices,
  removeDish,
  replaceDish,
  totals,
} from '../shared/plan';
import { defaultSettings, meals, type Settings } from '../shared/types';

const settings: Settings = {
  ...defaultSettings,
  budget: 5000,
  wishes: 'Суп и второе на обед каждый день',
};
const response = () => ({
  days: Array.from({ length: 5 }, (_, i) => ({
    day: i + 1,
    breakfast: ['B08'],
    lunch: ['L08', 'L01'],
    dinner: ['D06'],
  })),
  comment: 'На обед суп и второе.',
});

test('AI selects soup and a main at the same lunch; every dish enters totals and nutrition', async () => {
  const plan = await createPlan(settings, async (request) => {
    const schema = request.schema as any;
    assert.equal(schema.properties.days.items.properties.lunch.type, 'array');
    assert(!request.system.includes('Формат содержит одно блюдо'));
    return response();
  });
  assert.deepEqual(plan.days[0].lunch, ['L08', 'L01']);
  assert.equal(totals(plan).count, 20);
  assert.equal(
    totals(plan).week,
    5 * ['B08', 'L08', 'L01', 'D06'].reduce((n, id) => n + byId[id].price, 0)
  );
  const nutrition = totals(plan).nutrition[0];
  for (const key of ['kcal', 'protein', 'fat', 'carbs'] as const)
    assert.equal(
      nutrition[key],
      ['B08', 'L08', 'L01', 'D06'].reduce((n, id) => n + byId[id].nutrition![key], 0)
    );
  assert(nutrition.complete);
});

test('an 8000 ₽ budget covers extra courses even when individual days exceed 1000 ₽', async () => {
  const plan = await createPlan({ ...settings, budget: 8000, wishes: 'По два блюда на обед и ужин' }, async () => {
    const result = response();
    for (const day of result.days) {
      day.breakfast = ['B04'];
      day.lunch = ['L08', 'L02'];
      day.dinner = ['D02', 'D04'];
    }
    return { ...result, portion_overrides: [{ day: 0, meal: 'dinner', count: 2 }] };
  });
  assert.equal(plan.source.attempts, 1);
  assert.deepEqual(plan.days[0].lunch, ['L08', 'L02']);
  assert.equal(totals(plan).week, 6775);
  assert.deepEqual(planNotices(plan), []);
});

test('the model gets a two-dish lunch constraint under affordable budgets and filtered catalogs', async () => {
  for (const budget of [4000, 5000, 8000, 10000]) {
    const plan = await createPlan(
      { ...settings, budget, wishes: '', exclusions: ['рыба', 'орехи'] },
      async ({ user }) => {
        assert.deepEqual((user as { default_portions: object }).default_portions,
          { breakfast: 1, lunch: 2, dinner: 1 });
        const result = response();
        for (const day of result.days) day.lunch = ['L08', 'L26'];
        return result;
      }
    );
    for (const day of plan.days) {
      assert.deepEqual(meals.map((meal) => day[meal].length), [1, 2, 1]);
      assert.equal(new Set(day.lunch).size, 2);
      assert(meals.flatMap((meal) => day[meal]).every(
        (id) => !byId[id].components.some((component) => plan.settings.exclusions.includes(component))
      ));
    }
    assert.equal(plan.source.attempts, 1);
    assert.deepEqual(planNotices(plan), []);
    const prices = totals(plan);
    if (budget === 4000) assert(prices.week >= 3800);
    assert(prices.week <= budget);
    assert(prices.nutrition.every(({ complete, kcal }) => complete && kcal >= 1000));
  }
});

test('when budget covers only one extra, it goes to the day with the lowest calories', async () => {
  const result = response();
  for (const day of result.days) {
    day.breakfast = ['B02'];
    day.lunch = ['L08'];
    day.dinner = ['D02'];
  }
  result.days[4].breakfast = ['B08'];
  result.days[4].dinner = ['D06'];
  const start = result.days
    .flatMap((day) => meals.flatMap((meal) => day[meal]))
    .reduce((sum, id) => sum + byId[id].price, 0);
  const budget = start + byId.D02.price;
  const plan = await createPlan(
    { ...defaultSettings, budget, wishes: 'На завтрак и обед по одному блюду, на ужин можно два' },
    async () => ({
      ...result,
      portion_overrides: [{ day: 0, meal: 'lunch', count: 1 }, { day: 5, meal: 'dinner', count: 2 }],
      replacements: [{ day: 5, meal: 'dinner', dishes: ['D06', 'D02'] }],
    })
  );
  assert.deepEqual(plan.days.slice(0, 4), result.days.slice(0, 4));
  assert.deepEqual(plan.days[4].dinner, ['D06', 'D02']);
  assert.equal(totals(plan).week, budget);
});

test('the model can leave all meals at one dish with a 4000 ₽ budget', async () => {
  const plan = await createPlan(
    { ...defaultSettings, wishes: 'Ровно одно блюдо на каждый приём пищи' },
    async ({ schema }) => {
      assert((schema as { required: string[] }).required.includes('portion_overrides'));
      const result = response();
      for (const day of result.days) day.lunch = ['L08'];
      return { ...result, portion_overrides: [{ day: 0, meal: 'lunch', count: 1 }] };
    }
  );
  assert.equal(totals(plan).count, 15);
});

test('a menu with wishes uses only compatible replacements from the model and allowed catalog', async () => {
  const plan = await createPlan(
    { ...settings, budget: 8000, wishes: 'Два блюда на ужин в понедельник', exclusions: ['рыба'] },
    async (request) => {
      assert('replacements' in (request.schema as { properties: object }).properties);
      return {
        ...response(),
        portion_overrides: [{ day: 1, meal: 'dinner', count: 2 }],
        replacements: [
          { day: 1, meal: 'dinner', dishes: ['D06', 'D04'] },
          { day: 1, meal: 'dinner', dishes: ['D06', 'D02'] },
        ],
      };
    }
  );
  for (const day of plan.days) {
    assert.deepEqual(day.breakfast, ['B08']);
    assert.deepEqual(day.lunch, ['L08', 'L01']);
    assert.deepEqual(day.dinner, day.day === 1 ? ['D06', 'D02'] : ['D06']);
  }
  assert.deepEqual(planNotices(plan), []);
});

test('two breakfasts and three lunches survive adding, replacing and removing independently', async () => {
  const original = await createPlan(settings, async () => response());
  const snapshot = JSON.stringify(original);
  const next = addDish(addDish(original, 0, 'breakfast', 'B02'), 0, 'lunch', 'L02');
  assert.deepEqual(next.days[0].breakfast, ['B08', 'B02']);
  assert.deepEqual(next.days[0].lunch, ['L08', 'L01', 'L02']);
  const replaced = replaceDish(next, 0, 'lunch', 'L03', 1);
  assert.deepEqual(replaced.days[0].lunch, ['L08', 'L03', 'L02']);
  const removed = removeDish(replaced, 0, 'lunch', 0);
  assert.deepEqual(removed.days[0].lunch, ['L03', 'L02']);
  assert.deepEqual(removed.days.slice(1), original.days.slice(1));
  assert.equal(JSON.stringify(original), snapshot);
  assert.equal(removed.changes, 4);
  assert.equal(
    totals(removed).week,
    totals(original).week +
      byId.B02.price +
      byId.L02.price +
      byId.L03.price -
      byId.L01.price -
      byId.L08.price
  );
  assert.throws(() => removeDish(original, 0, 'breakfast', 0));
  assert.throws(() => removeDish(original, 0, 'lunch', -1));
  assert.throws(() => replaceDish(original, 0, 'lunch', 'L03', 99));
});

test('add and replacement options exclude all selected dishes and price the exact operation', async () => {
  const plan = await createPlan(settings, async () => response());
  const addition = alternatives(plan, 0, 'lunch', null);
  const replacement = alternatives(plan, 0, 'lunch', 1);
  assert(addition.every((o) => !plan.days[0].lunch.includes(o.dish.id)));
  assert(replacement.every((o) => !plan.days[0].lunch.includes(o.dish.id)));
  for (const option of addition) {
    assert.equal(option.week, totals(plan).week + option.dish.price);
    assert.equal(option.day, totals(plan).days[0] + option.dish.price);
  }
  for (const option of replacement)
    assert.equal(option.week, totals(plan).week - byId.L01.price + option.dish.price);
  for (const id of ['L08', 'B01', 'X03', '__proto__'])
    assert.throws(() => addDish(plan, 0, 'lunch', id));
  const excluded = { ...plan, settings: { ...settings, exclusions: ['рыба' as const] } };
  assert.throws(() => addDish(excluded, 0, 'lunch', 'L04'));
});

test('AI cannot hide an invalid or duplicate second dish in an otherwise valid meal', async () => {
  for (const lunch of [
    [],
    ['L08', 'L08'],
    ['L08', 'unknown'],
    ['L08', 'B01'],
    ['L08', 'X03'],
    ['L08', 'L04'],
  ]) {
    let calls = 0;
    await assert.rejects(
      () =>
        createPlan({ ...settings, exclusions: ['рыба'] }, async () => {
          calls++;
          const result = response();
          result.days[0].lunch = lunch;
          return result;
        }),
      (error) => error instanceof PlanningError && error.code === 'INVALID_MODEL_RESULT'
    );
    assert.equal(calls, 2);
  }
});

test('price limits include additional dishes in model replies and manual changes', async () => {
  await assert.rejects(
    () => createPlan({ ...settings, budget: 3000 }, async () => response()),
    (error) => error instanceof PlanningError && error.message.includes('выше бюджета')
  );
  const plan = await createPlan(settings, async () => response());
  let next = { ...plan, settings: { ...settings, budget: totals(plan).week } };
  for (const dish of catalog.filter(
    (d) => d.meal === 'lunch' && !d.demoOnly && !next.days[0].lunch.includes(d.id)
  ))
    next = addDish(next, 0, 'lunch', dish.id);
  assert(totals(next).days[0] > 1000);
  assert.deepEqual(planNotices(next).map((n) => n.code), ['budget']);
});

test('warnings point to a problematic extra dish; missing nutrition stays explicitly partial', async () => {
  const plan = await createPlan(settings, async () => response());
  plan.days[0].dinner.push('X01');
  plan.days[0].lunch.push('X02');
  assert(
    planNotices(plan).some(
      (n) => n.code === 'nutrition' && n.meal === 'dinner' && n.dishIndex === 1
    )
  );
  assert(
    planNotices(plan).some(
      (n) => n.code === 'composition' && n.meal === 'lunch' && n.dishIndex === 2
    )
  );
  assert.equal(totals(plan).nutrition[0].complete, false);
  assert.equal(meals.flatMap((m) => plan.days[0][m]).length, 6);
});
