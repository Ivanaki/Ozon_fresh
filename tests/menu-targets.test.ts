import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareWeekChoices } from '../server/dayChoices';
import { isMain, isSoup } from '../server/lunch';
import { calorieReference } from '../server/menuCompletion';
import { createInteractivePlan, createPlan, planningContext, PlanningError, type ModelRequest } from '../server/planner';
import { caloriesOutsideRange } from '../shared/calorieRange';
import { byId } from '../shared/catalog';
import { restorePlan } from '../shared/checkout';
import { totals } from '../shared/plan';
import { defaultSettings, meals, minimumRationPrice, money, type Dish, type Meal, type PlanDay, type Settings } from '../shared/types';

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

test('both endpoints compete on price and a pricier dish outside the range cannot win', () => {
  assert.deepEqual([1749.99, 1750, 1800, 1850, 1850.01].map(kcal => caloriesOutsideRange(kcal, 1800) === 0),
    [false, true, true, true, false]);

  const dish = (id: string, meal: Meal, kcal: number, price: number): Dish => ({
    ...byId.B08, id, meal, price: price * 2, nutrition: { ...byId.B08.nutrition!, kcal },
  });
  const groups = {
    breakfast: [550, 650, 650, 650, 650, 600, 600, 600, 600, 600, 651].map((kcal, i) =>
      dish(`B-${i}`, 'breakfast', kcal, kcal === 651 ? 130 : kcal === 600 ? 100 : 120)),
    lunch: Array.from({ length: 5 }, (_, i) => dish(`L-${i}`, 'lunch', 600, 100)),
    dinner: Array.from({ length: 5 }, (_, i) => dish(`D-${i}`, 'dinner', 600, 100)),
  };
  const choices = prepareWeekChoices(groups, {
    ...defaultSettings, budget: 3400, dailyKcal: 1800, wishes: 'По одному блюду на каждый приём.',
  });
  assert(choices?.request);
  assert.deepEqual(choices.request.user.daily_kcal_range, { min: 1750, max: 1850 });
  for (const week of choices.request.user.weeks) {
    assert.deepEqual(week.days.map(day => day.kcal).sort((a, b) => a - b), [1750, 1850, 1850, 1850, 1850]);
    assert.equal(week.price, 3200);
  }
  assert.equal(calorieReference(groups, 1, 3400, 1800)?.price, 640);
});

test('a model replacement can spend more inside the range but cannot buy an out-of-range day', async () => {
  const menu = preciseWeek();
  const result = await run({ budget: 5000, dailyKcal: 2125 }, {
    ...menu, replacements: [edit(2, 'dinner', 'D27'), edit(3, 'dinner', 'D07')],
  }).plan;
  assert.deepEqual(changedMeals(menu.days, result.days), ['dinner']);
  assert.deepEqual(result.days[1].dinner, ['D27']);
  assert.deepEqual(totals(result).nutrition.map(({ kcal }) => kcal), [2125, 2116, 2125, 2125, 2125]);
  assert.equal(result.source.attempts, 1);
});

test('a tight budget can still fit all five calorie days and all twenty dishes', async () => {
  const settings = { ...defaultSettings, budget: 5000, dailyKcal: 2488 };
  const plan = await createInteractivePlan(settings, async ({ user }) => {
    const { weeks } = user as { weeks: { days: { kcal: number }[] }[] };
    assert(weeks.every(week => week.days.every(day => caloriesOutsideRange(day.kcal, settings.dailyKcal) === 0)));
    return { selected_week: 1, comment: 'Рацион.' };
  });
  const summary = totals(plan);
  assert.equal(summary.count, 20);
  assert.equal(summary.distinctDishes, 20);
  assert(summary.week <= settings.budget);
  assert(summary.nutrition.every(day => caloriesOutsideRange(day.kcal, settings.dailyKcal) === 0));
});

test('interactive selection offers affordable weeks with the extra breakfast on Wednesday only', async () => {
  const settings = { ...defaultSettings, budget: 6500, dailyKcal: 1600, wishes: 'По два блюда на завтрак в среду.' };
  let calls = 0;
  const plan = await createInteractivePlan(settings, async ({ user, reasoningEffort }) => {
    const { weeks } = user as { weeks: { id: number; price: number; days: { kcal: number; breakfast: string[] }[] }[] };
    assert.equal(reasoningEffort, 'none');
    for (const week of weeks) {
      assert(week.price <= settings.budget);
      assert.deepEqual(week.days.map(day => day.breakfast.length), [1, 1, 2, 1, 1]);
    }
    return { selected_week: ++calls === 1 ? 0 : weeks[0].id, comment: 'Рацион.' };
  });
  assert.equal(plan.source.attempts, 2);
  assert.deepEqual(plan.days.map(day => day.breakfast.length), [1, 1, 2, 1, 1]);
  assert(totals(plan).week <= settings.budget);
  assert.equal(totals(plan).distinctDishes, totals(plan).count);
});

test('a 4000-ruble week leaves money unspent and keeps five soup and main pairs without repeats', async () => {
  const plan = await createInteractivePlan(defaultSettings, async ({ user }) => {
    const { weeks } = user as { weeks: { id: number; distinct_dishes: number; price: number }[] };
    assert(weeks.every(week => week.distinct_dishes === 20));
    assert(weeks.every(week => week.price < 4000), `Offered prices: ${weeks.map(week => week.price).join(', ')}`);
    return { selected_week: weeks[0].id, comment: 'Рацион.' };
  });
  const summary = totals(plan);
  assert.equal(plan.source.attempts, 1);
  assert.equal(summary.count, 20);
  for (const day of plan.days) {
    assert.equal(day.lunch.length, 2);
    assert(isSoup(byId[day.lunch[0]]));
    assert(isMain(byId[day.lunch[1]]));
    assert(!['L37', 'L74', 'L80'].includes(day.lunch[1]));
  }
  assert.equal(summary.distinctDishes, summary.count);
  assert(summary.week >= 3840 && summary.week < defaultSettings.budget);
  assert(summary.days.some(price => price > defaultSettings.budget / plan.days.length));
  for (const meal of meals) {
    assert.equal(new Set(plan.days.map(day => day[meal].join())).size, 5);
  }
});

test('explicit double lunches fail before a model call when the distinct menu exceeds the budget', async () => {
  const { groups } = planningContext(defaultSettings);
  const cheapest = (dishes: Dish[]) => dishes.filter(dish => dish.nutrition !== null)
    .map(dish => dish.price).sort((a, b) => a - b).slice(0, 5).reduce((sum, price) => sum + price, 0);
  const minimum = cheapest(groups.breakfast) + cheapest(groups.dinner) +
    cheapest(groups.lunch.filter(isSoup)) + cheapest(groups.lunch.filter(isMain));
  const settings = { ...defaultSettings, budget: minimum - 1, wishes: 'По одному блюду на завтрак и ужин, по два блюда на обед.' };
  await assert.rejects(
    createInteractivePlan(settings, async () => assert.fail('Unexpected model call')),
    { status: 422, code: 'NO_COMPATIBLE_DISHES', message: new RegExp(money(minimum)) }
  );
});

test('a tight budget keeps affordable soup and main pairs and reduces the remaining lunches', async () => {
  const settings = { ...defaultSettings, budget: 3150 };
  const plan = await createInteractivePlan(settings, async () => ({ selected_week: 1, comment: 'Рацион.' }));
  const summary = totals(plan);
  assert.equal(summary.count, 19);
  assert.equal(summary.distinctDishes, summary.count);
  assert(summary.week <= settings.budget);
  for (const day of plan.days.filter(day => day.lunch.length === 2)) {
    assert(isSoup(byId[day.lunch[0]]));
    assert(isMain(byId[day.lunch[1]]));
  }
});

test('a substantial calorie shortfall warns before the model and can be accepted with the same settings', async () => {
  const select = async () => ({ selected_week: 1, comment: 'Рацион.' });
  const selections: Meal[][] = [[...meals], ['breakfast', 'dinner']];
  for (const includedMeals of selections) {
    const settings = { ...defaultSettings, includedMeals, budget: 3150, dailyKcal: 3500, exclusions: ['рыба' as const] };
    const plan = await createInteractivePlan({ ...settings, acceptCalorieBudget: true }, select);
    const summary = totals(plan);
    const averageKcal = summary.nutrition.reduce((sum, day) => sum + day.kcal, 0) / plan.days.length;
    assert.deepEqual(plan.settings, settings);
    assert(summary.week <= settings.budget);
    assert.equal(summary.distinctDishes, summary.count);
    await assert.rejects(
      createInteractivePlan(settings, async () => assert.fail('Unexpected model call')),
      { status: 409, code: 'CALORIE_BUDGET_WARNING', estimatedDailyKcal: Math.round(averageKcal / 50) * 50 }
    );
  }
});

test('a first request warns for a 3000 kcal goal with milk, gluten and eggs excluded', async () => {
  const settings: Settings = {
    ...defaultSettings,
    budget: 6500,
    dailyKcal: 3000,
    exclusions: ['молоко', 'глютен', 'яйца'],
  };
  const select = async () => ({ selected_week: 1, comment: 'Рацион.' });
  const plan = await createInteractivePlan({ ...settings, acceptCalorieBudget: true }, select);
  assert.deepEqual(plan.settings, settings);
  const { week, count, distinctDishes, nutrition } = totals(plan);
  assert(week <= settings.budget);
  assert.equal(distinctDishes, count);
  const estimate = Math.round(nutrition.reduce((sum, day) => sum + day.kcal, 0) / plan.days.length / 50) * 50;
  assert(estimate > 1850 && estimate < 3000);
  await assert.rejects(
    createInteractivePlan(settings, async () => assert.fail('Unexpected model call')),
    { status: 409, code: 'CALORIE_BUDGET_WARNING', estimatedDailyKcal: estimate },
  );
});

test('unused compatible dishes fill a calorie shortfall before showing a budget warning', async () => {
  const target = 2500;
  const settings: Settings = {
    ...defaultSettings,
    budget: 8500,
    dailyKcal: target,
    exclusions: ['молоко', 'глютен', 'яйца'],
  };
  const plan = await createInteractivePlan(settings, async () => ({ selected_week: 1, comment: 'Рацион.' }));
  const summary = totals(plan);
  const { groups } = planningContext(settings);
  assert(summary.week >= 8160 && summary.week <= settings.budget);
  assert(summary.count > 25);
  assert.equal(summary.distinctDishes, summary.count);
  assert(summary.nutrition.every(day => caloriesOutsideRange(day.kcal, target) === 0));
  for (const day of plan.days) {
    assert.equal(day.lunch.filter(id => isSoup(byId[id])).length, 1);
    for (const meal of meals)
      assert(day[meal].every(id => groups[meal].some(dish => dish.id === id)));
  }
});

test('the calorie check allows close or exceeded goals and keeps impossible menus as errors', async () => {
  const select = async () => ({ selected_week: 1, comment: 'Рацион.' });
  for (const goal of [null, 100, 1500]) {
    const plan = await createInteractivePlan({ ...defaultSettings, dailyKcal: goal }, select);
    assert.equal(plan.settings.dailyKcal, goal);
  }
  await assert.rejects(
    createInteractivePlan({ ...defaultSettings, budget: minimumRationPrice, dailyKcal: 3500, wishes: 'На обед суп и второе каждый день.' },
      async () => assert.fail('Unexpected model call')),
    { status: 422, code: 'NO_COMPATIBLE_DISHES' }
  );
});

test('a request for no soup on Wednesday changes only Wednesday lunch', async () => {
  const settings = { ...defaultSettings, wishes: 'Без супа в среду.' };
  const plan = await createInteractivePlan(settings, async () => ({ selected_week: 1, comment: 'Рацион.' }));
  assert.deepEqual(plan.days.map(day => day.lunch.length), [2, 2, 1, 2, 2]);
  assert(!isSoup(byId[plan.days[2].lunch[0]]));
  assert(plan.days.filter(day => day.day !== 3).every(day => isSoup(byId[day.lunch[0]]) && isMain(byId[day.lunch[1]])));
});

test('free-text replies retry if an unrelated wish yields a lunch with two soups', async () => {
  const settings = { ...defaultSettings, budget: 6500 };
  const standard = await createInteractivePlan(settings, async () => ({ selected_week: 1, comment: 'Рацион.' }));
  const used = new Set(standard.days.flatMap(day => day.lunch));
  const extraSoup = planningContext(settings).groups.lunch.find(dish => isSoup(dish) && !used.has(dish.id))!;
  let calls = 0;
  const plan = await createInteractivePlan({ ...settings, wishes: 'Хотелось бы ужины понасыщеннее.' }, async (request) => {
    const { default_week } = request.user as { default_week: PlanDay[] };
    assert(default_week.every(day => isSoup(byId[day.lunch[0]]) && isMain(byId[day.lunch[1]])));
    assert(default_week.flatMap(day => meals.flatMap(meal => day[meal]))
      .reduce((sum, id) => sum + byId[id].price, 0) <= settings.budget);
    if (++calls === 1) {
      const days = structuredClone(standard.days);
      days[0].lunch[1] = extraSoup.id;
      return { days, comment: 'Рацион.' };
    }
    correction(request, /Понедельник, обед: подбери один суп и одно второе/);
    return { days: standard.days, comment: 'Рацион.' };
  });
  assert.equal(calls, 2);
  assert.deepEqual(plan.days, standard.days);
});

test('a free-text lunch override can change Wednesday without changing the other lunches', async () => {
  const settings = { ...defaultSettings, wishes: 'Без супа в среду, хочу больше овощей на ужин.' };
  const plan = await createInteractivePlan(settings, async ({ user }) => {
    const { default_week } = user as { default_week: PlanDay[] };
    return {
      days: default_week.map(day => day.day === 3 ? { ...day, lunch: day.lunch.slice(1) } : day),
      portion_overrides: [{ day: 3, meal: 'lunch', count: 1, lunch_style: 'no-soup' }],
      comment: 'По вашему пожеланию в среду на обед второе блюдо.',
    };
  });
  assert.deepEqual(plan.days.map(day => day.lunch.length), [2, 2, 1, 2, 2]);
  assert(isMain(byId[plan.days[2].lunch[0]]));
});

test('optional second lunches may be removed to fit a calorie goal without repeating dishes', async () => {
  const settings = { ...defaultSettings, budget: 7000, dailyKcal: 500 };
  const plan = await createInteractivePlan(settings, async () => ({ selected_week: 1, comment: 'Рацион.' }));
  const summary = totals(plan);
  assert(summary.count < 20);
  assert.equal(summary.distinctDishes, summary.count);
  assert(summary.nutrition.every(({ kcal }) => Math.abs(kcal - settings.dailyKcal) <= 50));
});

test('interactive free-text replies cannot repeat any dish across days', async () => {
  let calls = 0;
  const settings = { ...defaultSettings, wishes: 'Хочу пасту во вторник.' };
  const result = createInteractivePlan(settings, async (request) => {
    if (++calls === 2) correction(request, /Блюда повторяются/);
    return week(['B08'], ['L08'], ['D06']);
  });
  await assert.rejects(result, { code: 'INVALID_MODEL_RESULT', message: /Блюда повторяются/ });
  assert.equal(calls, 2);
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

test('a model timeout delivers the sole compatible week already calculated for the calorie goal', async () => {
  const settings: Settings = {
    ...defaultSettings, budget: 8500, dailyKcal: 2500, exclusions: ['молоко', 'глютен', 'яйца'],
  };
  let upstreamSignal: AbortSignal | undefined;
  const plan = await createInteractivePlan(settings, ({ signal }) => {
    upstreamSignal = signal;
    return new Promise(() => {});
  }, 1000);
  const summary = totals(plan);
  assert(upstreamSignal?.aborted);
  assert.equal(plan.source.kind, 'catalog');
  assert.equal(plan.source.attempts, 1);
  assert(summary.week <= settings.budget);
  assert.equal(summary.count, summary.distinctDishes);
  assert(summary.nutrition.every(day => Math.abs(day.kcal - 2500) <= 50));
  assert.deepEqual(restorePlan(plan), plan);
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
    assert.equal(totals(plan).distinctDishes, totals(plan).count);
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
  const reference = user.day_reference as { kcal: number };
  assert.equal(typeof reference.kcal, 'number');
  assert.deepEqual(user.daily_kcal_range, { min: 2438, max: 2538 });
  assert.equal(caloriesOutsideRange(reference.kcal, 2488), 0);
  assert.equal(user.average_day_budget, 1000);
  assert.deepEqual(user.default_portions, { breakfast: 1, lunch: 2, dinner: 1 });
  assert.equal(requests[0].reasoningEffort, 'none');
  const catalog = user.catalog as Record<string, unknown>[];
  assert(catalog.length > 0 && catalog.every((dish) => !('ingredients' in dish)));
  assert(!('days' in user));
});

test('a malformed primary menu uses the reserve only when it matches the reference', async () => {
  const settings = { budget: 5000, dailyKcal: 2488 };
  const { groups } = planningContext({ ...defaultSettings, ...settings });
  const reference = calorieReference(groups, 2, settings.budget, settings.dailyKcal);
  assert(reference);
  const matches = (meal: Meal, dishes: Dish[]) =>
    dishes.reduce((sum, dish) => sum + dish.price, 0) === reference.price_by_meal[meal] &&
    dishes.reduce((sum, dish) => sum + (dish.nutrition?.kcal ?? 0), 0) === reference.kcal_by_meal[meal];
  const breakfast = groups.breakfast.find(dish => matches('breakfast', [dish]));
  const dinner = groups.dinner.find(dish => matches('dinner', [dish]));
  const lunch = groups.lunch.flatMap((dish, index) =>
    groups.lunch.slice(index + 1).map(other => [dish, other])
  ).find(dishes => matches('lunch', dishes));
  assert(breakfast && lunch && dinner);
  const exact = week([breakfast.id], lunch.map(dish => dish.id), [dinner.id]);
  const { day: _, ...reserve } = exact.days[0];
  const invalidDay = { ...exact.days[0], lunch: [lunch[0].id, lunch[0].id] };
  const invalid = { ...exact, days: [invalidDay, ...exact.days.slice(1)] };

  const first = run(settings, { ...invalid, reserve_day: [reserve] });
  assert.deepEqual((await first.plan).days, exact.days);
  assert.equal(first.requests.length, 1);

  const different = groups.lunch.find(dish => dish.id !== lunch[0].id && !matches('lunch', [lunch[0], dish]));
  assert(different);
  const second = run(settings, {
    ...invalid,
    reserve_day: [{ ...reserve, lunch: [lunch[0].id, different.id] }],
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

const { fallback, groups } = planningContext(defaultSettings);
const [, secondLunch] = [...groups.lunch].sort((a, b) => a.price - b.price);
const doubleLunchBudget = 5 * (fallback.breakfast.price + fallback.lunch.price + secondLunch.price + fallback.dinner.price);

test('11 requests one dish per meal just below the second-lunch budget', async () => {
  const breakfast = groups.breakfast.find(({ price }) => {
    const total = 5 * (price + fallback.lunch.price + fallback.dinner.price);
    return total >= minimumRationPrice && total < doubleLunchBudget;
  })!;
  const menu = week([breakfast.id], [fallback.lunch.id], [fallback.dinner.id]);
  const { plan, requests } = run({ budget: doubleLunchBudget - 1 }, menu);
  assert.equal(totals(await plan).count, 15);
  assert.deepEqual((requests[0].user as { default_portions: object }).default_portions,
    { breakfast: 1, lunch: 1, dinner: 1 });
});

test('12 preserves two different dishes at the exact affordable lunch budget', async () => {
  const menu = week([fallback.breakfast.id], [fallback.lunch.id, secondLunch.id], [fallback.dinner.id]);
  const result = await run({ budget: doubleLunchBudget }, menu).plan;
  assert.equal(totals(result).week, doubleLunchBudget);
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

test('15 corrects a single day just outside the range even when the weekly average is close', async () => {
  const menu = preciseWeek();
  menu.days[3].dinner = ['D07'];
  const { plan, requests } = run({ budget: 5000, dailyKcal: 2125 }, menu, preciseWeek());
  assert.equal((await plan).source.attempts, 2);
  assert.deepEqual(requests.map(({ reasoningEffort }) => reasoningEffort), ['none', 'low']);
  correction(requests[1], /Цель 2125 ккал.*За пределами: Четверг: 2066 ккал\./);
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

test('21 keeps the closest valid result after an unsuccessful correction for a high goal', async () => {
  const menu = week(['B20'], ['L24', 'L31'], ['D28']);
  const { plan, requests } = run({ budget: 10000, dailyKcal: 2700 }, menu, week());
  assert(totals(await plan).nutrition.every(({ kcal }) => kcal === 2521));
  assert.equal(requests.length, 2);
  correction(requests[1], /2650–2750 ккал.*Понедельник: 2521 ккал.*Пятница: 2521 ккал/);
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
