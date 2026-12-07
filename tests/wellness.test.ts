import assert from 'node:assert/strict';
import test from 'node:test';
import { createInteractivePlan, PlanningError } from '../server/planner';
import { restorePlan } from '../shared/checkout';
import { planDishIds, totals } from '../shared/plan';
import { defaultSettings } from '../shared/types';
import { calculateWellness, type WellnessProfile } from '../shared/wellness';

const profile: WellnessProfile = {
  heightCm: 175,
  weightKg: 78,
  age: 28,
  sex: 'female',
  activity: 'low',
  goal: 'maintain',
};

test('wellness estimates maintenance, loss and gain without using kilograms as a daily deficit', () => {
  const maintain = calculateWellness(profile);
  const loss = calculateWellness({ ...profile, goal: 'lose', weightChangeKg: 3 });
  const gain = calculateWellness({ ...profile, goal: 'gain', weightChangeKg: 3 });
  assert.deepEqual(maintain, {
    targetWeight: 78, targets: { kcal: 2200, protein: 94, fat: 73, carbs: 292 },
  });
  assert.equal(loss.targetWeight, 75);
  assert.equal(loss.targets?.kcal, 1900);
  assert.equal(gain.targetWeight, 81);
  assert.equal(gain.targets?.kcal, 2500);
  assert.deepEqual(calculateWellness({ ...profile, goal: 'lose', weightChangeKg: 10 }).targets, loss.targets);
});

test('invalid profiles and weight goals are rejected before contacting the model', async () => {
  for (const invalid of [
    { ...profile, age: 17 },
    { ...profile, goal: 'lose' },
    { ...profile, goal: 'lose', weightChangeKg: 30 },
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
    wellnessProfile: { ...profile, goal: 'lose', weightChangeKg: 3 },
  }, async ({ user }) => {
    assert.ok('daily_kcal_target' in user && 'daily_nutrition_target' in user);
    assert.equal(user.daily_kcal_target, 1900);
    assert.deepEqual(user.daily_nutrition_target, { kcal: 1900, protein: 94, fat: 63, carbs: 239 });
    for (const field of [...Object.keys(profile), 'wellnessProfile', 'weightChangeKg']) {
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
  assert.deepEqual(restorePlan(plan)?.settings.wellnessTargets, plan.settings.wellnessTargets);
});
