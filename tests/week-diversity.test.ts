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

test('only five breakfasts and four soups repeat when their compatible pools are exhausted', async () => {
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
  assert.equal(repeated.length, 9);
  assert.equal(repeated.filter(id => isSoup(byId[id])).length, 4);
  assert(first.days.every(day => repeated.includes(day.breakfast[0])));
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
