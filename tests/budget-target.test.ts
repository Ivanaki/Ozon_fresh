import assert from 'node:assert/strict';
import test from 'node:test';
import { budgetDistance, budgetTarget } from '../server/budgetTarget';
import { isMealComplement } from '../server/dayChoices';
import { isMain, isSoup } from '../server/lunch';
import { chooseModelReplacements, type MealCounts } from '../server/menuCompletion';
import { createInteractivePlan } from '../server/planner';
import { caloriesOutsideRange } from '../shared/calorieRange';
import { byId } from '../shared/catalog';
import { totals } from '../shared/plan';
import { defaultSettings, meals, type Plan, type PlanDay } from '../shared/types';

test('budget targeting includes the exact boundaries with an allowance of 4% or 75 rubles', () => {
  for (const [budget, min] of [[1500, 1425], [2500, 2400], [3500, 3360], [8000, 7680], [10000, 9600], [2501, 2400.96]]) {
    assert.deepEqual(budgetTarget(budget), { min, max: budget });
    assert.equal(budgetDistance(min, budget), 0);
    assert.equal(budgetDistance(budget, budget), 0);
    assert(budgetDistance(min - 0.01, budget) > 0);
    assert(budgetDistance(budget + 0.01, budget) > 0);
  }
});

test('a more varied meal can beat exact budget spend when both are in range', () => {
  const day = { day: 1, breakfast: ['B04'], lunch: ['L01'], dinner: ['D08'] };
  const preferred = byId.B02;
  const budget = 5 * (byId.B04.price + byId.L01.price + byId.D08.price);
  const target = preferred.nutrition!.kcal + byId.L01.nutrition!.kcal + byId.D08.nutrition!.kcal;
  const plan: Plan = {
    id: 'budget-choice',
    days: Array.from({ length: 5 }, (_, i) => ({ ...day, day: i + 1 })),
    settings: { ...defaultSettings, budget, dailyKcal: target },
    comment: '', changes: 0, createdAt: new Date().toISOString(),
    source: { kind: 'polza', model: 'test', provider: 'test', seconds: 0, attempts: 1 },
  };
  const counts: MealCounts[] = plan.days.map(() => ({ breakfast: 1, lunch: 1, dinner: 1 }));
  const result = chooseModelReplacements(plan, counts, [{ day: 1, meal: 'breakfast', dishes: [preferred.id] }], false);
  assert.equal(totals(plan).week, plan.settings.budget);
  assert(totals(plan).nutrition.every(({ kcal }) => caloriesOutsideRange(kcal, target) === 0));
  assert(totals(result).nutrition.every(({ kcal }) => caloriesOutsideRange(kcal, target) === 0));
  assert.equal(budgetDistance(totals(result).week, plan.settings.budget), 0);
  assert(totals(result).week < totals(plan).week);
  assert.deepEqual(result.days[0].breakfast, [preferred.id]);
});

test('an automatic addition cannot take a day outside its calorie range to increase spending', async () => {
  const settings = { ...defaultSettings, budget: 10000, dailyKcal: 1600, wishes: 'Хочу сезонную еду.' };
  const plan = await createInteractivePlan(settings, async ({ user }) => {
    const request = user as { default_week: PlanDay[] };
    const days = request.default_week.map(day => day.day === 1 ? { ...day, lunch: [...day.lunch, 'L37'] } : day);
    return { days, automatic_additions: [{ day: 1, meal: 'lunch' }], comment: '' };
  });
  assert.deepEqual(plan.days.map(day => day.lunch.length), [2, 2, 2, 2, 2]);
  assert(totals(plan).nutrition.every(({ kcal }) => caloriesOutsideRange(kcal, settings.dailyKcal) === 0));
  assert.equal(plan.source.attempts, 1);
});

test('a high budget gives distinct, complementary extra dishes and respects a compatible calorie goal', async () => {
  for (const dailyKcal of [null, 2400]) {
    const settings = { ...defaultSettings, budget: 10000, dailyKcal };
    const plan = await createInteractivePlan(settings, async ({ user }) => {
      const { weeks } = user as { weeks: { id: number; price: number }[] };
      assert(weeks.every(({ price }) => price >= 9600 && price <= 10000));
      return { selected_week: weeks[0].id, comment: '' };
    });
    const { week, count, distinctDishes, nutrition } = totals(plan);
    assert(week >= 9600 && week <= 10000);
    assert.equal(count, distinctDishes);
    assert(count > 20);
    for (const day of plan.days) {
      assert(isSoup(byId[day.lunch[0]]) && isMain(byId[day.lunch[1]]));
      for (const meal of meals) {
        const standard = meal === 'lunch' ? 2 : 1;
        if (day[meal].length > standard) {
          assert.equal(day[meal].length, standard + 1);
          assert(isMealComplement(byId[day[meal][standard]]));
        }
      }
    }
    if (dailyKcal !== null) assert(nutrition.every(({ kcal }) => Math.abs(kcal - dailyKcal) <= 50));
  }
});

test('explicit portions, strict calorie targets and requests to save can leave a budget remainder', async () => {
  const select = async () => ({ selected_week: 1, comment: '' });
  const settings = { ...defaultSettings, budget: 10000 };
  const single = await createInteractivePlan({ ...settings, wishes: 'По одному блюду на каждый приём' }, select);
  assert(single.days.every(day => meals.every(meal => day[meal].length === 1)));
  assert.match(single.budgetNote ?? '', /пожеланий/);

  const strict = await createInteractivePlan({ ...settings, dailyKcal: 500 }, select);
  assert(totals(strict).nutrition.every(({ kcal }) => Math.abs(kcal - 500) <= 50));
  assert(totals(strict).week < 9600);
  assert.match(strict.budgetNote ?? '', /цели по калориям/);

  const savings = await createInteractivePlan({ ...settings, wishes: 'Хочу сэкономить' }, select);
  assert(totals(savings).week < totals(single).week);
  assert.match(savings.budgetNote ?? '', /экономный вариант/);
});

test('model-proposed sides accompany a standard lunch and cannot change an explicit portion', async () => {
  const settings = { ...defaultSettings, budget: 10000, wishes: 'Хочу сезонную еду.' };
  let calls = 0;
  const plan = await createInteractivePlan(settings, async ({ user }) => {
    const request = user as { default_week: PlanDay[]; correction?: string };
    const days = request.default_week.map(day => day.day === 1 ? { ...day, lunch: [...day.lunch, 'L37'] } : day);
    const result = { days, automatic_additions: [{ day: 1, meal: 'lunch' }], comment: '' };
    if (++calls === 1) return {
      ...result,
      portion_overrides: [{ day: 1, meal: 'lunch', count: 2 }],
    };
    assert.match(request.correction ?? '', /дополнительное блюдо не подходит/);
    return result;
  });
  assert.equal(plan.source.attempts, 2);
  assert.deepEqual(plan.days.map(day => day.lunch.length), [3, 2, 2, 2, 2]);
  assert(totals(plan).week <= settings.budget);
  assert.equal(totals(plan).count, totals(plan).distinctDishes);
});
