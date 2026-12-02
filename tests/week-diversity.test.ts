import assert from 'node:assert/strict';
import test from 'node:test';
import { isSoup } from '../server/lunch';
import { createInteractivePlan } from '../server/planner';
import { byId } from '../shared/catalog';
import { addCalendarDays, demoAddress, deliverySlots, nextDeliveryDates } from '../shared/checkout';
import { planDishIds, totals } from '../shared/plan';
import { defaultSettings } from '../shared/types';
import { completePayment, emptyShop, previousWeekDishIds } from '../src/shop';

const selectFirst = async () => ({ selected_week: 1, comment: 'Рацион на неделю.' });

test('a second 4000-ruble menu from the previous draft or paid order uses 20 new dishes', async () => {
  const now = new Date('2026-12-02T12:00:00Z');
  const [week] = nextDeliveryDates(now);
  const target = addCalendarDays(week, 7);
  const first = await createInteractivePlan(defaultSettings, selectFirst);
  const shop = {
    ...emptyShop,
    address: demoAddress,
    cart: { [week]: true },
    drafts: { [week]: { week, plan: first, slots: [deliverySlots[0], deliverySlots[0]] as [string, string] } },
  };
  const paid = completePayment(shop, now);
  assert(paid);
  const previous = previousWeekDishIds(paid.shop, target, now);
  assert.deepEqual(previous, planDishIds(first));
  assert.deepEqual(previousWeekDishIds(shop, target, now), previous);
  assert.deepEqual(previousWeekDishIds(shop, week, now), []);
  const second = await createInteractivePlan({ ...defaultSettings, previousWeekDishIds: previous }, selectFirst);
  const ids = planDishIds(second);
  assert.equal(new Set(ids).size, 20);
  assert(ids.every(id => !previous.includes(id)));
  assert(totals(second).week <= defaultSettings.budget);
  assert.deepEqual(second.settings, defaultSettings);
  const withSecondDraft = { ...shop, drafts: { ...shop.drafts, [target]: { ...shop.drafts[week], week: target, plan: second } } };
  assert.deepEqual(previousWeekDishIds(withSecondDraft, addCalendarDays(target, 7), now), []);
});

test('only three breakfasts and four soups repeat when five soup and main pairs are required', async () => {
  const settings = {
    ...defaultSettings,
    budget: 6500,
    exclusions: ['молоко', 'яйца', 'глютен'],
    wishes: 'На обед суп и второе каждый день.',
  } as const;
  const first = await createInteractivePlan(settings, selectFirst);
  const previous = planDishIds(first);
  const second = await createInteractivePlan({ ...settings, previousWeekDishIds: previous }, selectFirst);
  const repeated = planDishIds(second).filter(id => previous.includes(id));
  assert.equal(repeated.length, 7);
  assert.equal(repeated.filter(id => isSoup(byId[id])).length, 4);
  assert.equal(repeated.filter(id => byId[id].meal === 'breakfast').length, 3);
  const prices = totals(second);
  assert.equal(prices.count, 20);
  assert.equal(prices.distinctDishes, prices.count);
  assert(prices.week <= settings.budget);
});

test('a second menu with two meals keeps the omitted meal empty', async () => {
  const settings = { ...defaultSettings, includedMeals: ['lunch', 'dinner'] };
  const first = await createInteractivePlan(settings, selectFirst);
  const previousWeekDishIds = planDishIds(first);
  const second = await createInteractivePlan({ ...settings, previousWeekDishIds }, selectFirst);
  assert(second.days.every(day => day.breakfast.length === 0 && day.lunch.length && day.dinner.length));
  assert(planDishIds(second).every(id => !previousWeekDishIds.includes(id)));
  assert(totals(second).week <= settings.budget);
});

test('the expanded catalog keeps four complete lunches in both 3150-ruble weeks', async () => {
  const settings = { ...defaultSettings, budget: 3150 };
  const first = await createInteractivePlan(settings, selectFirst);
  const previousWeekDishIds = planDishIds(first);
  const second = await createInteractivePlan({ ...settings, previousWeekDishIds }, selectFirst);
  const ids = planDishIds(second);
  assert(ids.filter(id => previousWeekDishIds.includes(id)).length * 100 <= ids.length * 30);
  for (const plan of [first, second]) {
    const ids = planDishIds(plan);
    assert.equal(ids.length, 19);
    assert.equal(new Set(ids).size, 19);
    assert.equal(plan.days.filter(day => day.lunch.length === 2 && day.lunch.some(id => isSoup(byId[id]))).length, 4);
    assert(plan.days.every(day => day.breakfast.length === 1 && day.lunch.length && day.dinner.length === 1));
    assert(totals(plan).week <= settings.budget);
  }
});

test('both weeks honor porridge and salad requests written without a leading verb', async () => {
  const settings = {
    ...defaultSettings,
    budget: 4200,
    exclusions: ['рыба', 'орехи'],
    wishes: 'Каша на завтрак и салаты на ужин каждый день.',
  };
  const first = await createInteractivePlan(settings, selectFirst);
  const previousWeekDishIds = planDishIds(first);
  const second = await createInteractivePlan({ ...settings, previousWeekDishIds }, selectFirst);
  for (const plan of [first, second]) {
    const ids = planDishIds(plan);
    assert(plan.days.every(day =>
      day.breakfast.length === 1 && /каша/iu.test(byId[day.breakfast[0]].name) &&
      day.dinner.length === 1 && /салат/iu.test(byId[day.dinner[0]].name)
    ));
    assert.equal(new Set(ids).size, ids.length);
    assert(totals(plan).week <= settings.budget);
  }
  const ids = planDishIds(second);
  assert(ids.filter(id => previousWeekDishIds.includes(id)).length * 100 <= ids.length * 30);
});
