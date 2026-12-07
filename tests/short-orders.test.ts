import assert from 'node:assert/strict';
import test from 'node:test';
import { createPlan, PlanningError } from '../server/planner';
import { byId } from '../shared/catalog';
import { demoAddress, restorePlan, shortDeliverySlots } from '../shared/checkout';
import { allowedDish, planDishIds, totals } from '../shared/plan';
import { rationDayNames } from '../shared/rationDates';
import { defaultSettings } from '../shared/types';
import {
  completePayment,
  emptyShop,
  rationDeliveryDate,
  rationDeliveryIndices,
  restoreShop,
  shortDeliveryOptions,
  shortOrderStartingTomorrow,
  shortRationKey,
  type Ration,
} from '../src/shop';

const wednesday = new Date('2026-12-09T14:00:00Z');
const [evening, morning] = shortDeliverySlots;

test('a Wednesday order starts Thursday, with Saturday portions honored only in the three-day menu', async () => {
  for (const days of [2, 3] as const) {
    const shortOrder = shortOrderStartingTomorrow(days, wednesday);
    const settings = {
      ...defaultSettings,
      budget: days * 800,
      shortOrder,
      wishes: days === 3 ? 'Два блюда на завтрак в субботу' : '',
    };
    const plan = await createPlan(settings, async request => {
      assert.deepEqual(
        (request.user as { day_names: string[] }).day_names,
        ['Четверг', 'Пятница', 'Суббота'].slice(0, days)
      );
      return { selected_week: 1, comment: 'Готовый рацион.' };
    });
    assert.equal(plan.days.length, days);
    assert.deepEqual(plan.days.map(day => day.breakfast.length), days === 3 ? [1, 1, 2] : [1, 1]);
    assert.ok(plan.days.every(day => day.lunch.length === 2 && day.dinner.length >= 1));
    const ids = planDishIds(plan);
    assert.equal(ids.length, new Set(ids).size);
    assert.ok(ids.every(id => allowedDish(byId[id], settings)));
    assert.ok(totals(plan).week <= settings.budget);
    assert.deepEqual(restorePlan(plan), plan);
    assert.equal(restorePlan({ ...plan, days: plan.days.slice(0, -1) }), null);
  }
});

test('one slot covers the short order and is persisted with the original delivery date', async () => {
  const shortOrder = shortOrderStartingTomorrow(2, wednesday);
  const plan = await createPlan({ ...defaultSettings, budget: 1600, shortOrder },
    async () => ({ selected_week: 1, comment: 'Готовый рацион.' }));
  const week = shortRationKey(shortOrder);
  const shop = (slot: string) => {
    const ration: Ration = { week, plan, slots: [slot, ''] };
    return { ...emptyShop, address: demoAddress, drafts: { [week]: ration }, cart: { [week]: true } };
  };

  assert.equal(completePayment(shop(''), wednesday), null);
  for (const [slot, date] of [[evening, '2026-12-09'], [morning, '2026-12-10']]) {
    const draft = restoreShop(JSON.parse(JSON.stringify(shop(slot))))!.drafts[week];
    assert.deepEqual(draft.slots, [slot, '']);
    const payment = completePayment(shop(slot), wednesday);
    assert.ok(payment);
    const restored = restoreShop(JSON.parse(JSON.stringify(payment.shop)));
    assert.deepEqual(restored?.orders, JSON.parse(JSON.stringify([payment.order])));
    const [ration] = payment.order.rations;
    assert.deepEqual(rationDeliveryIndices(ration), [0]);
    assert.equal(rationDeliveryDate(ration, 0), date);
    assert.equal(payment.order.amount, totals(plan).week);
  }

  const afterEvening = new Date('2026-12-09T19:00:00Z');
  assert.deepEqual(shortDeliveryOptions(shortOrder, afterEvening).map(slot => slot.available), [false, true]);
  assert.equal(completePayment(shop(evening), afterEvening), null);
  assert.ok(completePayment(shop(morning), afterEvening));
  assert.equal(completePayment(shop(morning), new Date('2026-12-09T21:00:00Z')), null);
});

test('short orders cross month and year boundaries in Moscow and reject an impossible budget', async () => {
  const shortOrder = shortOrderStartingTomorrow(3, new Date('2026-12-30T21:00:00Z'));
  assert.equal(shortOrder.startDate, '2027-01-01');
  assert.deepEqual(rationDayNames({ shortOrder }), ['Пятница', 'Суббота', 'Воскресенье']);
  await assert.rejects(
    createPlan({ ...defaultSettings, budget: 300, shortOrder }, async () => assert.fail('model should not be called')),
    (error: unknown) => error instanceof PlanningError && error.code === 'NO_COMPATIBLE_DISHES'
  );
});
