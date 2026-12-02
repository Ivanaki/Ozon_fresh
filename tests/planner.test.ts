import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlan, PlanningError, planningContext, type ModelCall } from '../server/planner';
import { byId } from '../shared/catalog';
import { restorePlan } from '../shared/checkout';
import { addDish, alternatives, dishNotices, planNotices, replaceDish, totals } from '../shared/plan';
import { defaultSettings, meals, type Settings } from '../shared/types';

const varied = () => ({
  days: [
    ['B01', 'L01', 'D01'],
    ['B02', 'L02', 'D02'],
    ['B03', 'L03', 'D03'],
    ['B04', 'L05', 'D05'],
    ['B05', 'L06', 'D06'],
  ].map(([breakfast, lunch, dinner], i) => ({ day: i + 1, breakfast, lunch, dinner })),
  comment: 'Разные блюда на пять дней.',
});
const repeat = (breakfast: string, lunch: string | string[], dinner: string) => ({
  days: Array.from({ length: 5 }, (_, i) => ({ day: i + 1, breakfast, lunch, dinner })),
  comment: 'Меню с повторами.',
});

test('known exclusions, unknown composition and unavailable dishes never enter the AI catalog', async () => {
  const settings: Settings = {
    ...defaultSettings,
    exclusions: ['яйца', 'молоко', 'рыба', 'орехи', 'глютен', 'мясо', 'морепродукты'],
    wishes: 'По одному блюду на приём. Повторы разрешены',
  };
  const model: ModelCall = async (request) => {
    const allowed = (request.user as { catalog: { id: string }[] }).catalog;
    assert(allowed.length > 0);
    for (const d of allowed) {
      assert(!byId[d.id].demoOnly);
      assert(byId[d.id].available);
      assert(byId[d.id].ingredients);
      assert(byId[d.id].allergens);
      assert(!byId[d.id].components.some((c) => settings.exclusions.includes(c)));
    }
    return {
      ...repeat('B06', 'L05', 'D02'),
      portion_overrides: [{ day: 0, meal: 'lunch', count: 1 }],
    };
  };
  const plan = await createPlan(settings, model);
  assert.equal(planNotices(plan).length, 0);
});
test('invalid settings are rejected before any paid call', async () => {
  let calls = 0;
  const model: ModelCall = async () => {
    calls++;
    return varied();
  };
  await assert.rejects(
    () => createPlan({ ...defaultSettings, wishes: 'x'.repeat(801) }, model),
    (e) => e instanceof PlanningError && e.status === 400
  );
  await assert.rejects(() =>
    createPlan({ ...defaultSettings, exclusions: ['несуществующее'] }, model)
  );
  for (const preferences of [{ allergens: [] }, { allergens: ['неизвестный'] }, { dailyKcal: 0 }]) {
    await assert.rejects(
      () => createPlan({ ...defaultSettings, ...preferences }, model),
      (e) => e instanceof PlanningError && e.status === 400
    );
  }
  assert.equal(calls, 0);
});

test('catalog allergens are enforced in the model response and in dish changes', async () => {
  const settings: Settings = { ...defaultSettings, budget: 4500, allergens: ['соя', 'ракообразные'] };
  let calls = 0;
  const plan = await createPlan(settings, async ({ user }) => {
    const { catalog } = user as { catalog: { id: string }[] };
    assert(!catalog.some(({ id }) => ['L05', 'L10', 'D10', 'X02'].includes(id)));
    return repeat('B08', [++calls === 1 ? 'L05' : 'L07', 'L26'], 'D06');
  });
  assert.equal(calls, 2);
  assert.deepEqual(plan.settings.allergens, settings.allergens);
  for (const index of [0, null]) {
    assert(!alternatives(plan, 0, 'lunch', index).some(({ dish }) => dish.id === 'L05'));
  }
  assert.throws(() => replaceDish(plan, 0, 'lunch', 'L05'));
  assert.throws(() => addDish(plan, 0, 'dinner', 'D10'));
});

test('daily calorie goals reach the model with catalog calories and survive restoring a plan', async () => {
  const plan = await createPlan({ ...defaultSettings, budget: 8000, dailyKcal: 1100 }, async ({ user }) => {
    const request = user as { daily_kcal_target: number; catalog: { id: string; kcal: number }[] };
    assert.equal(request.daily_kcal_target, 1100);
    assert.equal(request.catalog.find((d) => d.id === 'B06')?.kcal, byId.B06.nutrition?.kcal);
    return repeat('B08', ['L08', 'L26'], 'D09');
  });
  assert(totals(plan).nutrition.every(({ kcal }) => Math.abs(kcal - 1100) <= 20));
  assert.equal(restorePlan(plan)?.settings.dailyKcal, 1100);
  const { dailyKcal, allergens, ...oldSettings } = plan.settings;
  assert.equal(restorePlan({ ...plan, settings: oldSettings })?.settings.dailyKcal, null);
});
test('unknown IDs and wrong meal types do not become a successful plan', async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      createPlan(defaultSettings, async () => {
        calls++;
        const response = varied();
        response.days[0].breakfast = 'L01';
        return response;
      }),
    (e) => e instanceof PlanningError && e.code === 'INVALID_MODEL_RESULT'
  );
  assert.equal(calls, 2);
});
test('over-budget model response is corrected once; catalog determines all sums', async () => {
  let calls = 0;
  const plan = await createPlan(defaultSettings, async (request) => {
    calls++;
    if (calls === 1) return repeat('B10', 'L04', 'D10');
    assert('correction' in request.user);
    return repeat('B08', ['L08', 'L26'], 'D06');
  });
  assert.equal(plan.source.attempts, 2);
  const catalogPrice = plan.days.flatMap((day) => meals.flatMap((meal) => day[meal]))
    .reduce((sum, id) => sum + byId[id].price, 0);
  assert.equal(totals(plan).week, catalogPrice);
  assert(catalogPrice >= 3645 && catalogPrice <= defaultSettings.budget);
});

test('soup at every lunch is accepted alongside varied breakfasts without a corrective call', async () => {
  // Captured from the real model for the failed request in the screenshot.
  const response = {
    days: [
      ['B02', 'L08', 'D01'],
      ['B04', 'L08', 'D04'],
      ['B07', 'L08', 'D06'],
      ['B08', 'L08', 'D08'],
      ['B10', 'L08', 'D09'],
    ].map(([breakfast, lunch, dinner], i) => ({ day: i + 1, breakfast, lunch: [lunch, 'L01'], dinner })),
    comment: 'Суп выбран каждый день, так как к обеду он обязателен по пожеланию.',
  };
  let calls = 0;
  const plan = await createPlan(
    {
      ...defaultSettings,
      budget: 8000,
      wishes:
        'Разнообразные завтраки, сытные обеды и ужины с овощами, давай еще добавим к обеду суп обязательно',
    },
    async () => {
      calls++;
      return response;
    }
  );
  assert.equal(calls, 1);
  assert.equal(plan.source.attempts, 1);
  assert.deepEqual(plan.days, response.days.map((d) => ({ ...d, breakfast: [d.breakfast], dinner: [d.dinner] })));
  assert.equal(totals(plan).week, 4870);
  assert.equal(planNotices(plan).length, 0);
});

test('variety is a preference, while the weekly price limit remains strict', async () => {
  const repeated = await createPlan(defaultSettings, async () => repeat('B08', ['L08', 'L26'], 'D06'));
  assert.equal(repeated.days.length, 5);
  assert.deepEqual(planNotices(repeated), []);
  await assert.rejects(
    () => createPlan(defaultSettings, async () => repeat('B10', 'L04', 'D10')),
    (error) =>
      error instanceof PlanningError &&
      error.code === 'INVALID_MODEL_RESULT' &&
      error.message.includes('Стоимость 4885 ₽ выше бюджета 4000 ₽')
  );
});

test('rejected model replies explain the exact problem in Russian without raw model data', async () => {
  const cases = [
    { response: repeat('missing-secret-marker', 'L08', 'D06'), reason: 'Понедельник, завтрак: модель выбрала блюдо, которого нет в каталоге' },
    { response: repeat('__proto__', 'L08', 'D06'), reason: 'Понедельник, завтрак: модель выбрала блюдо, которого нет в каталоге' },
    { response: repeat('L01', 'L08', 'D06'), reason: 'относится к другому приёму пищи — «Обед»' },
    { response: repeat('B10', 'L08', 'D06'), exclusions: ['рыба'] as const, reason: 'содержит исключённые продукты: рыба' },
    { response: repeat('B02', 'X03', 'D06'), reason: 'блюдо «Куриное филе с рисом: закончилось» закончилось' },
    { response: repeat('B02', 'X02', 'D06'), reason: 'неизвестны состав или аллергены' },
    { response: { ...varied(), days: varied().days.slice(0, 4) }, reason: 'ровно на пять дней' },
    { response: { ...varied(), days: [{day: 1, lunch: 'L08', dinner: 'D06'}, ...varied().days.slice(1)] }, reason: 'Понедельник, завтрак: модель не передала блюдо' },
    { response: 'missing-secret-marker', reason: 'нельзя прочитать список блюд' },
  ];
  for (const sample of cases) {
    let calls = 0;
    await assert.rejects(
      () => createPlan({ ...defaultSettings, exclusions: [...(sample.exclusions || [])] }, async (request) => {
        calls++;
        if (calls === 2) {
          assert('correction' in request.user);
          assert(String(request.user.correction).includes(sample.reason));
        }
        return sample.response;
      }),
      (error) => {
        assert(error instanceof PlanningError);
        assert(error.message.includes(sample.reason), error.message);
        assert(!error.message.includes('missing-secret-marker'));
        assert(!error.message.includes('breakfast'));
        return true;
      }
    );
    assert.equal(calls, 2);
  }
});
test('insufficient budget is explicit, complete and uses the cheapest possible week', async () => {
  const settings = { ...defaultSettings, budget: 1800, scenario: 'budget' as const };
  const { minimum, fallback } = planningContext(settings);
  const pricesOffered: number[] = [];
  const plan = await createPlan(settings, async ({ user }) => {
    const offered = (user as { catalog: { id: string }[] }).catalog;
    pricesOffered.push(...offered.map(({ id }) => byId[id].price - fallback[byId[id].meal].price));
    return repeat(fallback.breakfast.id, fallback.lunch.id, fallback.dinner.id);
  });
  assert(pricesOffered.length >= meals.length && pricesOffered.every(priceDifference => priceDifference === 0));
  assert.equal(plan.days.length, 5);
  assert.equal(totals(plan).week, minimum);
  assert(minimum > settings.budget);
  assert(planNotices(plan).some((n) => n.code === 'budget' && n.message.includes('1800')));
});
test('missing KBJU, unknown composition and known conflict have different explanations', async () => {
  const settings: Settings = { ...defaultSettings, scenario: 'incomplete', exclusions: ['орехи'] };
  const plan = await createPlan(settings, async () => varied());
  const notices = planNotices(plan);
  assert(notices.some((n) => n.code === 'nutrition' && n.day === 0 && n.meal === 'dinner'));
  assert(
    notices.some((n) => n.code === 'composition' && n.day === 1 && n.message.includes('орехи'))
  );
  assert(!notices.some((n) => n.code === 'conflict'));
  const conflicts = dishNotices(byId.B01, { ...defaultSettings, exclusions: ['яйца'] });
  assert.equal(conflicts[0].code, 'conflict');
  assert(conflicts[0].message.includes('яйца'));
});
test('replacement changes one slot, preserves 14 others and calculates the new week', async () => {
  const plan = await createPlan(
    { ...defaultSettings, wishes: 'По одному блюду на каждый приём пищи', exclusions: ['рыба', 'орехи'] },
    async () => ({ ...varied(), portion_overrides: [{ day: 0, meal: 'lunch', count: 1 }] })
  );
  const next = replaceDish(plan, 1, 'lunch', 'L08');
  let differences = 0;
  plan.days.forEach((d, i) =>
    meals.forEach((m) => {
      if (JSON.stringify(d[m]) !== JSON.stringify(next.days[i][m])) differences++;
    })
  );
  assert.equal(differences, 1);
  assert.deepEqual(next.days[1].lunch, ['L08']);
  assert.equal(next.changes, 1);
  assert.equal(totals(next).week, totals(plan).week - byId.L02.price + byId.L08.price);
  assert.throws(() => replaceDish(plan, 0, 'lunch', 'L04'));
  assert.throws(() => replaceDish(plan, 0, 'lunch', 'X03'));
  assert(alternatives(plan, 0, 'lunch').every((o) => !o.dish.components.includes('рыба')));
});
test('higher-price replacement remains possible with an explicit budget warning', async () => {
  const plan = await createPlan(
    { ...defaultSettings, budget: 2800, wishes: 'По одному блюду на каждый приём пищи. Повторы разрешены.' },
    async () => ({
      ...repeat('B08', 'L08', 'D06'),
      portion_overrides: [{ day: 0, meal: 'lunch', count: 1 }],
    })
  );
  const next = replaceDish(plan, 0, 'lunch', 'L04');
  assert(totals(next).week > 2800);
  assert(planNotices(next).some((n) => n.code === 'budget'));
});
test('a model connection error is never replaced by a canned menu', async () => {
  const error = new PlanningError('Connection failure', 504, 'POLZA_CONNECTION');
  await assert.rejects(
    () =>
      createPlan(defaultSettings, async () => {
        throw error;
      }),
    (e) => e === error
  );
});
test('conflict scenario is injected separately after the filtered genuine response', async () => {
  const settings: Settings = {
    ...defaultSettings,
    scenario: 'conflict',
    exclusions: ['яйца'],
    wishes: 'Повторы разрешены',
  };
  const plan = await createPlan(settings, async (request) => {
    assert(!(request.user as { catalog: { id: string }[] }).catalog.some((d) => d.id === 'B01'));
    return repeat('B08', 'L08', 'D06');
  });
  assert.equal(plan.source.kind, 'polza');
  assert(planNotices(plan).some((n) => n.code === 'conflict' && n.day === 0));
});
