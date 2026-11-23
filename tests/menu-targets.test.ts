import assert from 'node:assert/strict';
import test from 'node:test';
import { createInteractivePlan, createPlan, PlanningError, type ModelRequest } from '../server/planner';
import { byId } from '../shared/catalog';
import { totals } from '../shared/plan';
import { defaultSettings, meals, type Meal, type PlanDay, type Settings } from '../shared/types';

function week(breakfast = ['B08'], lunch = ['L08', 'L26'], dinner = ['D06']) {
  return {
    days: Array.from({ length: 5 }, (_, i): PlanDay =>
      ({ day: i + 1, breakfast: [...breakfast], lunch: [...lunch], dinner: [...dinner] })),
    comment: 'Рацион на пять дней.',
  };
}

const preciseWeek = () => week(['B15'], ['L18', 'L24'], ['D21']);
const edit = (day: number, meal: Meal, ...dishes: string[]) => ({ day, meal, dishes });

function run(settings: Partial<Settings>, ...outputs: unknown[]) {
  const requests: ModelRequest[] = [];
  return {
    requests,
    plan: createPlan({ ...defaultSettings, ...settings }, async (request) => {
      requests.push(request);
      assert(requests.length <= outputs.length);
      const output = outputs[requests.length - 1];
      if (output instanceof Error) throw output;
      return output;
    }),
  };
}

function correction(request: ModelRequest, reason: RegExp) {
  assert.match(String((request.user as { correction: string }).correction), reason);
}

function changedMeals(before: PlanDay[], after: PlanDay[]) {
  return before.flatMap((day, i) =>
    meals.filter((meal) => day[meal].join() !== after[i][meal].join())
  );
}

test('interactive selection offers affordable weeks with the extra breakfast on Wednesday only', async () => {
  const settings = { ...defaultSettings, budget: 6500, dailyKcal: 1600, wishes: 'По два блюда на завтрак в среду.' };
  let calls = 0;
  const plan = await createInteractivePlan(settings, async ({ user, reasoningEffort }) => {
    const { weeks, day_options } = user as {
      weeks: { id: number; price: number; day_ids: number[] }[];
      day_options: { id: number; kcal: number; breakfast: string[] }[];
    };
    assert.equal(reasoningEffort, 'none');
    assert(day_options.every(({ kcal }) => Math.abs(kcal - 1600) <= 50));
    for (const week of weeks) {
      assert(week.price <= settings.budget);
      assert.deepEqual(week.day_ids.map(id => day_options.find(day => day.id === id)?.breakfast.length), [1, 1, 2, 1, 1]);
    }
    return { selected_week: ++calls === 1 ? 0 : weeks[0].id, comment: 'Рацион.' };
  });
  assert.equal(plan.source.attempts, 2);
  assert.deepEqual(plan.days.map(day => day.breakfast.length), [1, 1, 2, 1, 1]);
  assert(totals(plan).week <= settings.budget);
  assert(totals(plan).nutrition.every(({ kcal }) => Math.abs(kcal - 1600) <= 50));
});

test('the 4000-ruble week varies every meal and can redistribute the daily spend', async () => {
  const plan = await createInteractivePlan(defaultSettings, async ({ user }) => {
    const { weeks } = user as { weeks: { id: number; distinct_dishes: number }[] };
    assert(weeks.every(week => week.distinct_dishes >= 8));
    return { selected_week: weeks[0].id, comment: 'Рацион.' };
  });
  const summary = totals(plan);
  assert.equal(plan.source.attempts, 1);
  assert.equal(summary.count, 20);
  assert(summary.distinctDishes >= 8);
  assert(summary.week <= defaultSettings.budget);
  assert(summary.days.some(price => price > defaultSettings.budget / plan.days.length));
  for (const meal of meals) {
    assert(new Set(plan.days.map(day => day[meal].join())).size > 1);
  }
});

test('an interactive timeout aborts the upstream call and skips a retry', async () => {
  let signal: AbortSignal | undefined;
  let calls = 0;
  const plan = createInteractivePlan({ ...defaultSettings, wishes: 'Хочу пасту во вторник.' }, async request => {
    calls++;
    signal = request.signal;
    return new Promise(() => {});
  }, 100);
  await assert.rejects(plan, { status: 504, code: 'PLAN_TIMEOUT' });
  assert.equal(calls, 1);
  assert(signal?.aborted);
});

test('precomputed options preserve dish categories and exclude poultry mentioned in wishes', async () => {
  const profiles = [
    {
      wishes: 'Хочу кашу на завтрак каждый день и салаты на ужин каждый день.',
      budget: 4200,
      matches: (day: PlanDay) => day.breakfast.every(id => /каша/iu.test(byId[id].name)) &&
        day.dinner.every(id => /салат/iu.test(byId[id].name)),
    },
    {
      wishes: 'Никакой курицы и индейки ни в одном блюде. Хочу говядину на обед каждый день. Завтраки можно разные.',
      budget: 4000,
      matches: (day: PlanDay) =>
        day.lunch.some(id => byId[id].ingredients?.some(ingredient => /говядин/iu.test(ingredient))) &&
        meals.every(meal => day[meal].every(id => ![byId[id].name, ...byId[id].ingredients!]
          .some(value => /куриц|курин|индейк|индюш/iu.test(value)))),
    },
  ] as const;
  for (const { wishes, budget, matches } of profiles) {
    const plan = await createInteractivePlan({ ...defaultSettings, wishes, budget, exclusions: ['рыба', 'орехи'] }, async ({ user }) => {
      const { weeks } = user as { weeks: { id: number }[] };
      return { selected_week: weeks[0].id, comment: 'Рацион.' };
    });
    assert(plan.days.every(matches));
    assert(totals(plan).week <= budget);
  }
});

test('01 keeps a good five-day response exactly as the model assembled it', async () => {
  const sample = preciseWeek();
  const { plan, requests } = run({ budget: 5000, dailyKcal: 2125 }, sample);
  assert.deepEqual((await plan).days, sample.days);
  assert.equal(requests.length, 1);
});

test('02 sends a numeric calorie reference without assigning dishes to days', async () => {
  const { plan, requests } = run({ budget: 5000, dailyKcal: 2488 }, week(['B15'], ['L18', 'L24'], ['D28']));
  await plan;
  const user = requests[0].user as Record<string, unknown>;
  assert.equal((user.day_reference as { kcal: number }).kcal, 2456);
  assert.equal(user.average_day_budget, 1000);
  assert.deepEqual(user.default_portions, { breakfast: 1, lunch: 2, dinner: 1 });
  assert.equal(requests[0].reasoningEffort, 'none');
  const catalog = user.catalog as Record<string, unknown>[];
  assert(catalog.length > 0 && catalog.every((dish) => !('ingredients' in dish)));
  assert(!('days' in user));
});

test('a malformed primary menu uses the reserve only when it matches the reference', async () => {
  const settings = { budget: 5000, dailyKcal: 2488 };
  const exact = week(['B15'], ['L18', 'L24'], ['D28']);
  const { day: _, ...reserve } = exact.days[0];
  const invalidDay = { ...exact.days[0], lunch: ['L18', 'L18'] };
  const invalid = { ...exact, days: [invalidDay, ...exact.days.slice(1)] };

  const first = run(settings, { ...invalid, reserve_day: [reserve] });
  assert.deepEqual((await first.plan).days, exact.days);
  assert.equal(first.requests.length, 1);

  const second = run(settings, {
    ...invalid,
    reserve_day: [{ ...reserve, lunch: ['L08', 'L26'] }],
  }, exact);
  assert.equal((await second.plan).source.attempts, 2);
  assert.equal(second.requests[1].reasoningEffort, 'low');
});

test('03 selects the pricier model replacement at identical calories', async () => {
  const menu = week(['B08'], ['L08', 'L26'], ['D09']);
  const result = await run({ budget: 4190, dailyKcal: 1083 },
    { ...menu, replacements: [edit(2, 'dinner', 'D01')] }).plan;
  assert.equal(totals(result).week, 4190);
  assert.deepEqual(result.days[1].dinner, ['D01']);
  assert.deepEqual(changedMeals(menu.days, result.days), ['dinner']);
});

test('04 fixes a slight budget overrun with one proposed replacement', async () => {
  const menu = week(['B08'], ['L08', 'L26'], ['D01']);
  const result = await run({ budget: 4220 }, { ...menu, replacements: [edit(1, 'dinner', 'D09')] }).plan;
  assert.equal(totals(result).week, 4220);
  assert.equal(result.source.attempts, 1);
});

test('05 fixes an overrun with two combined replacements', async () => {
  const menu = week(['B08'], ['L08', 'L26'], ['D01']);
  const result = await run({ budget: 4210 }, {
    ...menu, replacements: [edit(1, 'dinner', 'D09'), edit(2, 'dinner', 'D09')],
  }).plan;
  assert.equal(totals(result).week, 4210);
  assert.equal(changedMeals(menu.days, result.days).length, 2);
});

test('06 asks the model to fix overruns requiring more than two changes', async () => {
  const menu = week(['B08'], ['L08', 'L26'], ['D01']);
  const { plan, requests } = run({ budget: 4200 }, {
    ...menu, replacements: [1, 2, 3, 4].map((day) => edit(day, 'dinner', 'D09')),
  }, week());
  assert.equal((await plan).source.attempts, 2);
  correction(requests[1], /выше бюджета 4200/);
});

test('07 never sends a third request for an unresolved budget violation', async () => {
  const invalid = week(['B08'], ['L08', 'L26'], ['D01']);
  const { plan, requests } = run({ budget: 4200 }, invalid, invalid);
  await assert.rejects(plan, { code: 'INVALID_MODEL_RESULT' });
  assert.equal(requests.length, 2);
});

test('08 restores a missing lunch course through a model replacement', async () => {
  const menu = week();
  menu.days[0].lunch = ['L08'];
  const result = await run({}, { ...menu, replacements: [edit(1, 'lunch', 'L08', 'L26')] }).plan;
  assert.equal(totals(result).count, 20);
  assert.equal(result.source.attempts, 1);
});

test('09 asks for one correction when lunch is missing courses across the week', async () => {
  const { plan, requests } = run({}, week(['B08'], ['L08']), week());
  assert.equal((await plan).source.attempts, 2);
  correction(requests[1], /обед: блюд 1, требуется 2/);
});

test('10 refuses to serve a wrong dish count after the second reply', async () => {
  const invalid = week(['B08', 'B15']);
  const { plan, requests } = run({ budget: 5500 }, invalid, invalid);
  await assert.rejects(plan, { code: 'INVALID_MODEL_RESULT', message: /завтрак: блюд 2, требуется 1/ });
  assert.equal(requests.length, 2);
});

test('11 requests one dish per meal just below the second-lunch budget', async () => {
  const { plan, requests } = run({ budget: 3929 }, week(['B08'], ['L08']));
  assert.equal(totals(await plan).count, 15);
  assert.deepEqual((requests[0].user as { default_portions: object }).default_portions,
    { breakfast: 1, lunch: 1, dinner: 1 });
});

test('12 preserves two different dishes at the exact affordable lunch budget', async () => {
  const result = await run({ budget: 3930 }, week()).plan;
  assert.equal(totals(result).week, 3930);
  assert(result.days.every(({ lunch }) => new Set(lunch).size === 2));
});

test('13 keeps a day-specific portion wish over a week-wide preference', async () => {
  const menu = week(['B08'], ['L08']);
  menu.days[2].lunch = ['L08', 'L26'];
  const result = await run({ wishes: 'Один обед, кроме среды, где хочу два' }, {
    ...menu,
    portion_overrides: [{ day: 3, meal: 'lunch', count: 2 }, { day: 0, meal: 'lunch', count: 1 }],
  }).plan;
  assert.deepEqual(result.days.map(({ lunch }) => lunch.length), [1, 1, 2, 1, 1]);
});

test('14 applies a compatible replacement that closes a large calorie gap', async () => {
  const menu = preciseWeek();
  menu.days[1].lunch = ['L08', 'L26'];
  const result = await run({ budget: 5000, dailyKcal: 2125 }, {
    ...menu, replacements: [edit(2, 'lunch', 'L18', 'L24')],
  }).plan;
  assert(totals(result).nutrition.every(({ kcal }) => kcal === 2125));
  assert.equal(result.source.attempts, 1);
});

test('15 makes the correction specific to the days with a substantial calorie gap', async () => {
  const menu = preciseWeek();
  menu.days[3].lunch = ['L08', 'L26'];
  const { plan, requests } = run({ budget: 5000, dailyKcal: 2125 }, menu, preciseWeek());
  assert.equal((await plan).source.attempts, 2);
  assert.deepEqual(requests.map(({ reasoningEffort }) => reasoningEffort), ['none', 'low']);
  correction(requests[1], /Цель 2125 ккал.*Четверг: 1342 ккал/);
});

test('16 retains the better valid response if the calorie correction makes it worse', async () => {
  const first = preciseWeek();
  first.days[4].lunch = ['L08', 'L26'];
  const { plan, requests } = run({ budget: 5000, dailyKcal: 2125 }, first, week());
  const result = await plan;
  assert.deepEqual(result.days, first.days);
  assert.equal(result.source.attempts, 2);
  assert.equal(requests.length, 2);
});

test('17 keeps a safe first menu if the correction contains a forbidden dish', async () => {
  const first = week();
  const { plan, requests } = run({ budget: 5000, dailyKcal: 2000, exclusions: ['рыба'] },
    first, week(['B08'], ['L04', 'L26']));
  assert.deepEqual((await plan).days, first.days);
  assert.equal(requests.length, 2);
});

test('18 rejects allergens, wrong meals and duplicates in proposed replacements', async () => {
  const menu = week();
  const result = await run({ budget: 5000, allergens: ['соя', 'ракообразные'] }, {
    ...menu,
    replacements: [
      edit(1, 'lunch', 'L08', 'L05'), edit(2, 'dinner', 'D10'),
      edit(3, 'lunch', 'L08', 'B10'), edit(4, 'lunch', 'L08', 'L08'),
    ],
  }).plan;
  assert.deepEqual(result.days, menu.days);
});

test('19 preserves an explicit savings preference at equal calories', async () => {
  const menu = week(['B08'], ['L08', 'L26'], ['D09']);
  const result = await run({ budget: 4500, wishes: 'Хочу сэкономить' }, {
    ...menu, prefer_savings: true, replacements: [edit(1, 'dinner', 'D01')],
  }).plan;
  assert.deepEqual(result.days, menu.days);
});

test('20 corrects an incomplete model response with at most one new request', async () => {
  const { plan, requests } = run({}, new PlanningError('Модель вернула неполный ответ', 502, 'INCOMPLETE_RESPONSE'), week());
  assert.equal((await plan).source.attempts, 2);
  correction(requests[1], /неполный ответ/);
});

test('21 accepts an achievable result for an unusually high calorie goal', async () => {
  const menu = week(['B20'], ['L24', 'L31'], ['D28']);
  const { plan, requests } = run({ budget: 10000, dailyKcal: 2700 }, menu);
  assert(totals(await plan).nutrition.every(({ kcal }) => kcal === 2521));
  assert.equal(requests.length, 1);
});

test('22 repairs only two meals even if four options could improve the price', async () => {
  const menu = week(['B08'], ['L08', 'L26'], ['D09']);
  const result = await run({ budget: 4500 }, {
    ...menu, replacements: [1, 2, 3, 4].map((day) => edit(day, 'dinner', 'D01')),
  }).plan;
  assert.equal(changedMeals(menu.days, result.days).length, 2);
  assert.equal(totals(result).week, 4200);
});

test('23 uses the model’s reserve day when the primary menu is over budget', async () => {
  const primary = week(['B08'], ['L08', 'L26'], ['D01']);
  const { day, ...reserve } = week().days[0];
  const result = await run({ budget: 4200 }, { ...primary, reserve_day: [reserve] }).plan;
  assert.equal(result.source.attempts, 1);
  assert.deepEqual(result.days, week().days);
});

test('24 uses a compatible reserve when the primary menu misses the calorie goal', async () => {
  const { day, ...reserve } = preciseWeek().days[0];
  const { plan, requests } = run({ budget: 5000, dailyKcal: 2125 }, {
    ...week(), reserve_day: [reserve],
  });
  assert.deepEqual((await plan).days, preciseWeek().days);
  assert.equal(requests.length, 1);
});

test('25 rejects a reserve containing a dish banned by an allergen setting', async () => {
  const { day, ...reserve } = week(['B08'], ['L08', 'L05']).days[0];
  const primary = week(['B08'], ['L08', 'L26'], ['D01']);
  const { plan, requests } = run({ budget: 4200, allergens: ['соя'] },
    { ...primary, reserve_day: [reserve] }, week());
  assert.equal((await plan).source.attempts, 2);
  correction(requests[1], /выше бюджета 4200/);
});

test('26 uses a single model replacement before falling back to a reserve week', async () => {
  const main = week(['B08'], ['L08', 'L26'], ['D01']);
  const { day, ...reserve } = week().days[0];
  const plan = await run({ budget: 4220 }, {
    ...main, replacements: [edit(1, 'dinner', 'D09')], reserve_day: [reserve],
  }).plan;
  assert.equal(totals(plan).week, 4220);
  assert.equal(changedMeals(main.days, plan.days).length, 1);
});

test('27 provides a numerical reference for wishes while letting the model choose portions', async () => {
  const menu = week(['B08'], ['L08']);
  const { plan, requests } = run({ budget: 5000, wishes: 'По одному блюду на все приёмы' }, {
    ...menu, portion_overrides: [{ day: 0, meal: 'lunch', count: 1 }], prefer_savings: true,
  });
  assert.deepEqual((await plan).days, menu.days);
  const user = requests[0].user as Record<string, unknown>;
  assert(user.default_day_reference);
  assert.equal(requests[0].reasoningEffort, 'low');
  const catalog = user.catalog as { ingredients?: string[] }[];
  assert(catalog.length > 0 && catalog.every(({ ingredients }) => Array.isArray(ingredients)));
  assert(!('day_reference' in user));
});
