import assert from 'node:assert/strict';
import test from 'node:test';
import { createInteractivePlan, type ModelRequest } from '../server/planner';
import { byId } from '../shared/catalog';
import { restorePlan } from '../shared/checkout';
import { addDish, allowedDish, alternatives, rationMinimumIssue, replaceDish, totals } from '../shared/plan';
import { allergens, defaultSettings, exclusions, meals, minimumRationPrice, type PlanDay, type Settings } from '../shared/types';

const selectFirst = async () => ({ selected_week: 1, comment: 'Рацион на пять дней.' });

test('selected meals determine all five days, budget, nutrition and variety', async () => {
  const cases: { includedMeals: NonNullable<Settings['includedMeals']>; count: number }[] = [
    { includedMeals: ['lunch', 'dinner'], count: 15 },
    { includedMeals: ['breakfast', 'dinner'], count: 10 },
    { includedMeals: ['breakfast', 'lunch'], count: 10 },
  ];
  for (const { includedMeals, count } of cases) {
    const settings: Settings = { ...defaultSettings, includedMeals, exclusions: ['рыба'], allergens: ['соя'] };
    const plan = await createInteractivePlan(settings, async ({ user }) => {
      assert.deepEqual((user as { included_meals: string[] }).included_meals, includedMeals);
      return selectFirst();
    });
    const summary = totals(plan);
    assert.deepEqual(plan.settings.includedMeals, includedMeals);
    assert.deepEqual(plan.days.map(day => day.day), [1, 2, 3, 4, 5]);
    const dishes = plan.days.map(day => meals.flatMap(meal => {
      assert.equal(day[meal].length > 0, includedMeals.includes(meal));
      return day[meal].map(id => {
        const dish = byId[id];
        assert(dish && dish.meal === meal && allowedDish(dish, settings));
        return dish;
      });
    }));
    assert(summary.count >= count);
    assert.equal(summary.distinctDishes, summary.count);
    assert(summary.week >= 3840);
    assert(summary.week <= settings.budget);
    assert.equal(summary.week, dishes.flat().reduce((sum, dish) => sum + dish.price, 0));
    assert.deepEqual(summary.nutrition.map(day => day.kcal),
      dishes.map(day => day.reduce((sum, dish) => sum + dish.nutrition!.kcal, 0)));
  }
});

test('each pair of meals can be booked at the exact minimum budget', async () => {
  for (const disabled of meals) {
    const includedMeals = meals.filter(meal => meal !== disabled);
    const plan = await createInteractivePlan({ ...defaultSettings, budget: minimumRationPrice, includedMeals }, selectFirst);
    const summary = totals(plan);
    assert.equal(summary.week, minimumRationPrice);
    assert.equal(summary.distinctDishes, summary.count);
    assert(plan.days.every(day => day[disabled].length === 0 && includedMeals.every(meal => day[meal].length > 0)));
    const replaceable = plan.days.flatMap((_, day) => includedMeals.flatMap(meal =>
      alternatives(plan, day, meal).filter(option => option.week < minimumRationPrice).map(option => ({ day, meal, option }))
    ))[0];
    const edited = replaceDish(plan, replaceable.day, replaceable.meal, replaceable.option.dish.id);
    assert(rationMinimumIssue(edited)?.includes('2\u00a0105'));
  }
});

test('two-meal planning can add dishes while respecting portions, calories and savings', async () => {
  const settings: Settings = { ...defaultSettings, budget: 8000, includedMeals: ['lunch', 'dinner'] };
  const make = async (overrides: Partial<Settings>) =>
    createInteractivePlan({ ...settings, ...overrides }, selectFirst);

  const expanded = await make({});
  assert(totals(expanded).week >= 7680 && totals(expanded).week <= settings.budget);
  assert(expanded.days.some(day => day.lunch.length > 2 || day.dinner.length > 1));
  assert(expanded.days.every(day => !day.breakfast.length && day.lunch.length && day.dinner.length));
  assert.equal(totals(expanded).distinctDishes, totals(expanded).count);

  const single = await make({ wishes: 'По одному блюду на каждый приём.' });
  assert(single.days.every(day => day.lunch.length === 1 && day.dinner.length === 1));
  assert(totals(single).week < totals(expanded).week);
  const calories = await make({ dailyKcal: 800 });
  assert(totals(calories).nutrition.every(({ kcal }) => Math.abs(kcal - 800) <= 50));
  const savings = await make({ wishes: 'Хочу сэкономить.' });
  assert(savings.days.every(day => day.dinner.length === 1));
  assert(totals(savings).week < totals(expanded).week);
});

test('legacy settings default to all meals, and invalid selections or budgets fail early', async () => {
  const { includedMeals: _, ...legacy } = defaultSettings;
  const full = await createInteractivePlan(legacy, selectFirst);
  assert.deepEqual(full.settings.includedMeals, [...meals]);
  assert.equal(totals(full).count, 20);

  const unexpectedCall = async () => assert.fail('Unexpected model call');
  await assert.rejects(createInteractivePlan({ ...legacy, includedMeals: [] }, unexpectedCall),
    { status: 400, code: 'INVALID_SETTINGS', message: 'Выберите хотя бы два приёма пищи.' });
  await assert.rejects(createInteractivePlan({ ...legacy, includedMeals: ['dinner'] }, unexpectedCall),
    { status: 400, code: 'INVALID_SETTINGS', message: 'Выберите хотя бы два приёма пищи.' });
  await assert.rejects(createInteractivePlan({ ...legacy, budget: 2104 }, unexpectedCall),
    { status: 400, code: 'INVALID_SETTINGS', message: /2\s105/ });
  await assert.rejects(createInteractivePlan({ ...legacy, includedMeals: ['snack'] }, unexpectedCall),
    { status: 400, code: 'INVALID_SETTINGS' });
  await assert.rejects(createInteractivePlan({
    ...legacy, includedMeals: ['lunch', 'dinner'], exclusions: [...exclusions], allergens: [...allergens],
  }, unexpectedCall), { status: 422, code: 'NO_COMPATIBLE_DISHES', message: /недостаточно разных блюд/ });
});

test('portion wishes never enable a deselected meal, including the free-text model path', async () => {
  const settings: Settings = { ...defaultSettings, budget: 4000, includedMeals: ['lunch', 'dinner'] };
  const partial = await createInteractivePlan({
    ...settings, wishes: 'Два блюда на завтрак в среду.',
  }, selectFirst);
  assert.deepEqual(partial.days.map(day => day.breakfast), [[], [], [], [], []]);
  assert(partial.days.every(day => day.lunch.length && day.dinner.length));

  let calls = 0;
  const plan = await createInteractivePlan({
    ...settings, wishes: 'Завтрак в среду нужен из двух блюд. Ужины попроще.',
  }, async ({ user }: ModelRequest) => {
    const request = user as { default_week: PlanDay[]; catalog: { meal: string }[]; correction?: string };
    assert(request.catalog.every(dish => dish.meal === 'lunch' || dish.meal === 'dinner'));
    if (++calls === 1) {
      const wrong = structuredClone(request.default_week);
      wrong[0].breakfast = ['B08'];
      return { days: wrong, comment: 'Рацион.' };
    }
    assert.match(request.correction ?? '', /приём отключён/);
    return {
      days: request.default_week,
      portion_overrides: [{ day: 3, meal: 'breakfast', count: 2 }],
      replacements: [{ day: 1, meal: 'breakfast', dishes: ['B08'] }],
      comment: 'Рацион.',
    };
  });
  assert.equal(calls, 2);
  assert(plan.days.every(day => !day.breakfast.length && day.lunch.length && day.dinner.length));
});

test('saved partial plans restore and manual edits cannot add a disabled meal', async () => {
  const plan = await createInteractivePlan({ ...defaultSettings, includedMeals: ['lunch', 'dinner'] }, selectFirst);
  assert.deepEqual(restorePlan(plan), plan);
  assert.deepEqual(alternatives(plan, 0, 'breakfast', null), []);
  assert.throws(() => addDish(plan, 0, 'breakfast', 'B08'));
  assert.throws(() => replaceDish(plan, 0, 'breakfast', 'B08'));
  const [replacement] = alternatives(plan, 0, 'dinner');
  const edited = replaceDish(plan, 0, 'dinner', replacement.dish.id);
  assert.equal(totals(edited).week, replacement.week);
  assert.deepEqual(restorePlan(edited), edited);

  const invalid = structuredClone(plan);
  invalid.days[0].breakfast = ['B08'];
  assert.equal(restorePlan(invalid), null);
  invalid.days[0].breakfast = [];
  invalid.days[0].dinner = [];
  assert.equal(restorePlan(invalid), null);

  const legacy = await createInteractivePlan(defaultSettings, selectFirst);
  delete legacy.settings.includedMeals;
  assert.deepEqual(restorePlan(legacy)?.settings.includedMeals, [...meals]);
});
