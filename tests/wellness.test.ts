import assert from 'node:assert/strict';
import test from 'node:test';
import { createInteractivePlan, PlanningError } from '../server/planner';
import { restorePlan } from '../shared/checkout';
import { planDishIds, totals } from '../shared/plan';
import { defaultSettings } from '../shared/types';
import { calculateWellness, parseWellnessForm, type WellnessProfile } from '../shared/wellness';

const profile: WellnessProfile = {
  heightCm: 175,
  weightKg: 78,
  age: 28,
  sex: 'female',
  activity: 'low',
  goal: 'maintain',
};

test('the default weekly pace changes the estimate as kilograms change', () => {
  const maintain = calculateWellness(profile);
  const loss = calculateWellness({ ...profile, goal: 'lose', weightChangeKg: 3 });
  const gain = calculateWellness({ ...profile, goal: 'gain', weightChangeKg: 3 });
  assert.deepEqual(maintain, {
    targetWeight: 78, targets: { kcal: 1966, protein: 94, fat: 66, carbs: 249 },
  });
  assert.equal(loss.targetWeight, 75);
  assert.equal(loss.targets?.kcal, 1591);
  assert.deepEqual(loss.estimate, { weeks: 6, weeklyChangeKg: 0.5 });
  assert.equal(gain.targetWeight, 81);
  assert.equal(gain.targets?.kcal, 2341);
  assert.deepEqual(gain.estimate, { weeks: 6, weeklyChangeKg: 0.5 });
  const longer = calculateWellness({ ...profile, goal: 'lose', weightChangeKg: 10 });
  assert.deepEqual(longer.targets, loss.targets);
  assert.deepEqual(longer.estimate, { weeks: 20, weeklyChangeKg: 0.5 });
});

test('a chosen deadline uses kilograms per week and changes all daily targets', () => {
  const short = calculateWellness({ ...profile, goal: 'lose', weightChangeKg: 3, goalWeeks: 8 });
  const long = calculateWellness({ ...profile, goal: 'lose', weightChangeKg: 4, goalWeeks: 8 });
  assert.deepEqual(short.estimate, { weeks: 8, weeklyChangeKg: 0.375 });
  assert.equal(short.targets?.kcal, 1685);
  assert.equal(long.targets?.kcal, 1591);
  const gain = calculateWellness({ ...profile, goal: 'gain', weightChangeKg: 4, goalWeeks: 8 });
  assert.equal(gain.targets?.kcal, 2341);
  assert.deepEqual(calculateWellness({ ...profile, goal: 'lose', weightChangeKg: 4, goalWeeks: 7 }), {
    error: 'Увеличьте срок до 8 нед. или укажите меньшее изменение веса.',
    field: 'goalWeeks',
  });
  assert.equal(parseWellnessForm({ ...profile, goalWeeks: 0 }).success, true);
});

test('the default loss pace slows down to respect the calorie floor', () => {
  const result = calculateWellness({ ...profile, weightKg: 60, goal: 'lose', weightChangeKg: 3 });
  assert.equal(result.targets?.kcal, 1393);
  assert.equal(result.estimate?.weeks, 7);
  assert.ok(result.estimate && result.estimate.weeklyChangeKg < 0.5);
});

test('invalid profiles and weight goals are rejected before contacting the model', async () => {
  for (const invalid of [
    { ...profile, age: 17 },
    { ...profile, goal: 'lose' },
    { ...profile, goal: 'lose', weightChangeKg: 30 },
    { ...profile, goal: 'lose', weightChangeKg: 4, goalWeeks: 7 },
    { ...profile, goal: 'gain', weightChangeKg: 4, goalWeeks: 2 },
    { ...profile, goal: 'gain', weightChangeKg: 4, goalWeeks: 1.5 },
    { ...profile, heightCm: 150, weightKg: 50, age: 80, goal: 'lose', weightChangeKg: 1 },
  ]) {
    await assert.rejects(
      createInteractivePlan({ ...defaultSettings, wellnessProfile: invalid }, async () => assert.fail('Unexpected model call')),
      (error: unknown) => error instanceof PlanningError && error.code === 'INVALID_SETTINGS',
    );
  }
});

test('the model chooses among affordable distinct weeks with catalog macros and derived targets only', async () => {
  const plan = await createInteractivePlan({
    ...defaultSettings,
    budget: 5000,
    dailyKcal: 125,
    wellnessProfile: { ...profile, goal: 'lose', weightChangeKg: 3, goalWeeks: 8 },
  }, async ({ user }) => {
    assert.ok('daily_kcal_target' in user && 'daily_nutrition_target' in user);
    assert.equal(user.daily_kcal_target, 1685);
    assert.deepEqual(user.daily_nutrition_target, { kcal: 1685, protein: 94, fat: 56, carbs: 201 });
    for (const field of [...Object.keys(profile), 'wellnessProfile', 'weightChangeKg', 'goalWeeks']) {
      assert.equal(Object.hasOwn(user, field), false);
    }
    return { selected_week: 1, comment: '' };
  });
  const actual = totals(plan);
  assert.ok(actual.week <= 5000);
  assert.equal(new Set(planDishIds(plan)).size, actual.count);
  assert.equal(plan.days.length, 5);
  assert.ok(actual.nutrition.every(day => day.complete && day.protein > 0 && day.fat > 0 && day.carbs > 0));
  assert.equal(Object.hasOwn(plan.settings, 'wellnessProfile'), false);
  assert.equal(plan.estimatedGoalWeeks, 8);
  assert.equal(restorePlan(plan)?.estimatedGoalWeeks, 8);
  assert.deepEqual(restorePlan(plan)?.settings.wellnessTargets, plan.settings.wellnessTargets);
});

test('full-day wellness targets work for a two-day order and require all three meals', async () => {
  const settings = {
    ...defaultSettings,
    budget: 2200,
    shortOrder: { startDate: '2026-12-10', days: 2 },
    wellnessProfile: { ...profile, goal: 'lose', weightChangeKg: 3, goalWeeks: 8 },
  };
  await assert.rejects(
    createInteractivePlan({ ...settings, includedMeals: ['breakfast', 'lunch'] },
      async () => assert.fail('Unexpected model call')),
    (error: unknown) => error instanceof PlanningError && error.code === 'INVALID_SETTINGS' && /завтрак, обед и ужин/u.test(error.message),
  );
  const plan = await createInteractivePlan(settings, async ({ user }) => {
    assert.ok('weeks' in user && 'daily_nutrition_target' in user);
    return { selected_week: 1, comment: '' };
  });
  assert.equal(plan.days.length, 2);
  assert.ok(plan.days.every(day => day.breakfast.length && day.lunch.length && day.dinner.length));
  assert.equal(restorePlan(plan)?.estimatedGoalWeeks, 8);
});
