import assert from 'node:assert/strict';
import test from 'node:test';
import { createPlan, PlanningError } from '../server/planner';
import { byId } from '../shared/catalog';
import { demoAddress, restorePlan } from '../shared/checkout';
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
  type Slots,
} from '../src/shop';

const wednesday = new Date('2026-12-09T14:00:00Z');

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
  const shop = (slots: Slots) => {
    const ration: Ration = { week, plan, slots };
    return { ...emptyShop, address: demoAddress, drafts: { [week]: ration }, cart: { [week]: true } };
  };
  const morning = '08:00–08:30';
  const evening = '17:00–17:30';

  assert.equal(completePayment(shop(['', '']), wednesday), null);
  assert.equal(completePayment(shop([evening, morning]), wednesday), null);
  assert.equal(completePayment(shop(['', '12:00–12:30']), wednesday), null);
  assert.equal(completePayment(shop([evening, '']), new Date(+wednesday + 1)), null);
  for (const index of [0, 1] as const) {
    const slots: Slots = index === 0 ? [evening, ''] : ['', morning];
    const draft = restoreShop(JSON.parse(JSON.stringify(shop(slots))))!.drafts[week];
    assert.deepEqual(draft.slots, slots);
    const payment = completePayment(shop(slots), wednesday);
    assert.ok(payment);
    const restored = restoreShop(JSON.parse(JSON.stringify(payment.shop)));
    assert.deepEqual(restored?.orders, JSON.parse(JSON.stringify([payment.order])));
    const [ration] = payment.order.rations;
    assert.deepEqual(rationDeliveryIndices(ration), [index]);
    assert.equal(rationDeliveryDate(ration, index), index === 0 ? '2026-12-09' : '2026-12-10');
    assert.equal(payment.order.amount, totals(plan).week);
  }

  assert.equal(completePayment(shop(['', morning]), new Date('2026-12-09T21:00:00Z')), null);

  // The earlier single broad window remains readable in a paid order, while a draft needs a new slot.
  const legacy: Slots = ['08:00–11:00', ''];
  assert.equal(completePayment(shop(legacy), wednesday), null);
  assert.deepEqual(restoreShop(shop(legacy))?.drafts[week].slots, ['', '']);
  const paid = completePayment(shop(['', morning]), wednesday)!;
  paid.order.rations[0].slots = legacy;
  const [restored] = restoreShop(paid.shop)!.orders[0].rations;
  assert.deepEqual(restored.slots, ['', '08:00–11:00']);
  assert.equal(rationDeliveryDate(restored, 1), '2026-12-10');
});

test('today starts at the next half hour and tomorrow ends at noon in Moscow', () => {
  const now = new Date('2026-12-09T12:12:00Z');
  const short = shortOrderStartingTomorrow(2, now);
  const [today, tomorrow] = shortDeliveryOptions(short, now);
  assert.deepEqual(today.slots.slice(0, 2), ['15:30–16:00', '16:00–16:30']);
  assert.equal(today.slots.at(-1), '23:30–23:59');
  assert.equal(tomorrow.slots.length, 8);
  assert.equal(tomorrow.slots[0], '08:00–08:30');
  assert.equal(tomorrow.slots.at(-1), '11:30–12:00');

  const early = shortDeliveryOptions(short, new Date('2026-12-09T04:30:00Z'));
  assert.equal(early[0].slots[0], '08:00–08:30');
  assert.equal(early[1].slots[0], '08:00–08:30');
  assert.equal(shortDeliveryOptions(short, new Date('2026-12-09T20:30:00Z'))[0].slots.length, 1);
  assert.equal(shortDeliveryOptions(short, new Date('2026-12-09T20:31:00Z'))[0].slots.length, 0);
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
