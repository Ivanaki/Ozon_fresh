import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cardErrors,
  checkoutErrors,
  createDemoOrder,
  deliverySlots,
  demoAddress,
  freshCheckout,
  nextDeliveryDates,
  restoreCheckout,
  restoreOrder,
  type Checkout,
} from '../shared/checkout';
import { defaultSettings, type Plan } from '../shared/types';
import { completePayment, emptyShop, restoreShop, type Shop } from '../src/shop';

const now = new Date('2026-11-14T18:00:00Z');
function complete(): Checkout {
  return {
    ...freshCheckout(now),
    address: { ...demoAddress },
    card: { kind: 'demo', last4: '4242' },
    slots: ['08:00–08:30', '18:00–18:30'],
  };
}
function plan(): Plan {
  return {
    id: 'checkout-fixture',
    createdAt: now.toISOString(),
    settings: { ...defaultSettings },
    changes: 0,
    comment: '',
    source: { kind: 'polza', model: 'fixture', provider: 'fixture', seconds: 0, attempts: 1 },
    days: Array.from({ length: 5 }, (_, i) => ({
      day: i + 1,
      breakfast: ['B08'],
      lunch: ['L08'],
      dinner: ['D06'],
    })),
  };
}
test('delivery week uses Moscow calendar across Sunday midnight and year boundaries', () => {
  assert.deepEqual(nextDeliveryDates(now), ['2026-11-16', '2026-11-18']);
  assert.deepEqual(nextDeliveryDates(new Date('2026-11-15T20:59:59Z')), [
    '2026-11-16',
    '2026-11-18',
  ]);
  assert.deepEqual(nextDeliveryDates(new Date('2026-11-15T21:00:00Z')), [
    '2026-11-23',
    '2026-11-25',
  ]);
  assert.deepEqual(nextDeliveryDates(new Date('2026-12-31T22:00:00Z')), [
    '2027-01-04',
    '2027-01-06',
  ]);
});
test('address, test card and each independent delivery slot are required', () => {
  assert.deepEqual(Object.keys(checkoutErrors(freshCheckout(now), now)), [
    'address',
    'card',
    'slot0',
    'slot1',
  ]);
  assert.deepEqual(checkoutErrors(complete(), now), {});
  const invalid = complete();
  invalid.address!.street = '  ';
  invalid.slots = ['07:00–09:00', '18:00–20:00'];
  assert.deepEqual(Object.keys(checkoutErrors(invalid, now)), ['address', 'slot0', 'slot1']);
  assert.throws(() => createDemoOrder(plan(), invalid, now));
});
test('delivery slots run in half-hour intervals from 07:00 through 01:00 the next day', () => {
  const minutes = (time: string) => {
    const [hour, minute] = time.split(':').map(Number);
    return hour * 60 + minute;
  };
  assert.equal(deliverySlots.length, 36);
  deliverySlots.forEach((slot, index) => {
    const [start, end] = slot.split('–').map(minutes);
    assert.equal(start, (7 * 60 + index * 30) % (24 * 60));
    assert.equal(end, (start + 30) % (24 * 60));
  });
});
test('card form accepts only test numbers, non-expired months and test CVC', () => {
  assert.deepEqual(cardErrors('4242 4242 4242 4242', '11/26', '123', now), {});
  assert.deepEqual(cardErrors('5555555555554444', '12/27', '123', now), {});
  for (const number of ['4242424242424241', '4111111111111111', ''])
    assert.ok(cardErrors(number, '12/27', '123', now).number);
  for (const expiry of ['00/27', '13/27', '10/26', '1/27', '1227'])
    assert.ok(cardErrors('4242424242424242', expiry, '123', now).expiry);
  assert.ok(cardErrors('4242424242424242', '12/27', '999', now).cvc);
});
test('new week clears old intervals while retaining address and masked card', () => {
  const original = complete();
  const restored = restoreCheckout(original, new Date('2026-11-16T10:00:00Z'));
  assert.deepEqual(restored.dates, ['2026-11-23', '2026-11-25']);
  assert.deepEqual(restored.slots, ['', '']);
  assert.deepEqual(restored.address, original.address);
  assert.deepEqual(restored.card, original.card);
  assert.deepEqual(restoreCheckout(undefined, now), freshCheckout(now));
});
test('order is an independent snapshot, strips card payload and restores after the delivery week', () => {
  const menu = plan();
  const checkout = complete();
  Object.assign(checkout.card!, { number: '4242424242424242', cvc: '123', expiry: '12/27' });
  const order = createDemoOrder(menu, checkout, now);
  const original = structuredClone(order);
  menu.days[0].lunch.push('L01');
  menu.settings.budget = 5000;
  checkout.address!.house = '99';
  checkout.slots[0] = '11:00–11:30';
  assert.deepEqual(order, original);
  assert.deepEqual(order.checkout.card, { kind: 'demo', last4: '4242' });
  assert.equal(JSON.stringify(order).includes('4242424242424242'), false);
  assert.deepEqual(restoreOrder(JSON.parse(JSON.stringify(order))), order);
});
test('corrupt saved order cannot crash the UI or claim an incomplete order is confirmed', () => {
  const order = createDemoOrder(plan(), complete(), now);
  for (const invalid of [
    null,
    {},
    { ...order, checkout: freshCheckout(now) },
    { ...order, plan: { ...order.plan, days: [] } },
    {
      ...order,
      plan: { ...order.plan, days: order.plan.days.map((d) => ({ ...d, lunch: ['missing'] })) },
    },
  ])
    assert.equal(restoreOrder(invalid), null);
});

test('shared checkout pays selected weeks and products together and leaves unchecked lines', () => {
  const first = '2026-11-16';
  const second = '2026-11-23';
  const third = '2026-11-30';
  const selected = { image: 'product-cheese', name: 'Сыр', price: 169, quantity: 2, selected: true };
  const unchecked = { ...selected, image: 'product-tomato', name: 'Томаты', selected: false };
  const shop: Shop = {
    ...emptyShop,
    address: { ...demoAddress },
    products: [selected, unchecked],
    cart: { [first]: true, [second]: true, [third]: false },
    drafts: {
      [first]: { week: first, plan: plan(), slots: ['08:00–08:30', '18:00–18:30'] },
      [second]: { week: second, plan: plan(), slots: ['09:00–09:30', ''] },
      [third]: { week: third, plan: plan(), slots: ['', ''] },
    },
  };
  assert.equal(completePayment(shop, now), null);
  shop.drafts[second].slots[1] = '20:00–20:30';
  const result = completePayment(shop, now);
  assert.ok(result);
  assert.deepEqual(result.order.rations.map(({ week }) => week), [first, second]);
  assert.deepEqual(result.order.products.map(({ image }) => image), [selected.image]);
  assert.deepEqual(result.shop.products, [unchecked]);
  assert.deepEqual(result.shop.cart, { [third]: false });
  assert.equal(completePayment(result.shop, now), null);
  assert.deepEqual(restoreShop(JSON.parse(JSON.stringify(result.shop))), result.shop);
  shop.drafts[first].plan.days[0].lunch.push('L01');
  assert.deepEqual(result.order.rations[0].plan.days[0].lunch, ['L08']);
});

test('older drafts stay readable and cannot be paid below the new ration minimum', () => {
  const week = '2026-11-16';
  const singleMeal = plan();
  singleMeal.settings.includedMeals = ['dinner'];
  singleMeal.days = singleMeal.days.map(day => ({ ...day, breakfast: [], lunch: [] }));
  const lowPrice = plan();
  lowPrice.settings.includedMeals = ['breakfast', 'lunch'];
  lowPrice.days = lowPrice.days.map(day => ({ ...day, breakfast: ['B06'], lunch: ['L39'], dinner: [] }));

  for (const draft of [singleMeal, lowPrice]) {
    const shop: Shop = {
      ...emptyShop,
      address: { ...demoAddress },
      cart: { [week]: true },
      drafts: { [week]: { week, plan: draft, slots: ['08:00–08:30', '18:00–18:30'] } },
    };
    assert.deepEqual(restoreShop(JSON.parse(JSON.stringify(shop)))?.drafts[week].plan, draft);
    assert.equal(completePayment(shop, now), null);
  }
});

test('saved orders keep previous delivery slots and drafts clear only unavailable choices', () => {
  const checkout = complete();
  const [bookedWeek] = checkout.dates;
  const draftWeek = '2026-11-23';
  const historicalSlots: Checkout['slots'] = ['07:00–07:30', '23:20–23:50'];
  const draft = { week: draftWeek, plan: plan(), slots: ['08:00–08:30', '18:20–18:50'] };
  const order = createDemoOrder(plan(), checkout, now);
  order.checkout.slots = historicalSlots;
  assert.deepEqual(restoreOrder(order), order);
  assert.deepEqual(restoreCheckout({ ...checkout, slots: draft.slots }, now), {
    ...checkout,
    slots: ['08:00–08:30', ''],
  });

  const saved = {
    ...emptyShop,
    address: demoAddress,
    drafts: { [draftWeek]: draft },
    cart: { [draftWeek]: true },
    orders: [
      {
        id: order.id,
        paidAt: order.confirmedAt,
        address: demoAddress,
        rations: [{ week: bookedWeek, plan: order.plan, slots: historicalSlots }],
        products: [],
        freshSlot: emptyShop.freshSlot,
        amount: 1,
      },
    ],
  };
  assert.deepEqual(restoreShop(saved), {
    ...saved,
    drafts: { [draftWeek]: { ...draft, slots: ['08:00–08:30', ''] } },
  });
});
