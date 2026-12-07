import { z } from 'zod';
import {
  addCalendarDays,
  deliveryDayOptions,
  deliverySlotDate,
  deliverySlots,
  moscowDate,
  nextDeliveryDates,
  previousLastSlot,
  restoreDeliveryAddress,
  restoreDraftSlots,
  restoreOrder,
  restorePlan,
  savedDeliverySlotsSchema,
  type DeliveryAddress,
} from '../shared/checkout';
import { planDishIds, rationMinimumIssue, totals } from '../shared/plan';
import { rationDateLabel } from '../shared/rationDates';
import type { Plan, ShortOrder } from '../shared/types';

// Short orders use the same positions for today and tomorrow, with one selection in total.
export type Slots = [string, string];
const morningSlots = deliverySlots.filter(slot => slot >= '07:00' && slot < '12:00');
const legacyShortSlots = ['18:00–22:00', '08:00–11:00'] as const;
export type Ration = { week: string; plan: Plan; slots: Slots; shortDeliveryDate?: string };
export type Product = { image: string; name: string; price: number };
type ProductLine = Product & { quantity: number; selected: boolean };
type OrderProduct = Omit<ProductLine, 'selected'>;
export const freshSlots = ['За час', 'Через 1–2 часа', 'Через 2–3 часа'] as const;
export type FreshSlot = (typeof freshSlots)[number];

export type ShopOrder = {
  id: string;
  paidAt: string;
  address: DeliveryAddress;
  rations: Ration[];
  products: OrderProduct[];
  freshSlot: FreshSlot;
  amount: number;
};

export type Shop = {
  address: DeliveryAddress | null;
  drafts: Record<string, Ration>;
  cart: Record<string, boolean>;
  products: ProductLine[];
  freshSlot: FreshSlot;
  orders: ShopOrder[];
};

export const emptyShop: Shop = {
  address: null,
  drafts: {},
  cart: {},
  products: [],
  freshSlot: freshSlots[0],
  orders: [],
};

export function weekLabel(week: string, short?: ShortOrder) {
  return short ? rationDateLabel(short.startDate, short.days) : rationDateLabel(week);
}

export function shortRationKey({ startDate, days }: ShortOrder) {
  return 'short-' + startDate + '-' + days;
}

export function shortOrderStartingTomorrow(days: ShortOrder['days'], now = new Date()): ShortOrder {
  return { startDate: addCalendarDays(moscowDate(now), 1), days };
}

export function rationIsCurrent({ week, plan }: Ration, now = new Date()) {
  const short = plan.settings.shortOrder;
  return short
    ? short.startDate === shortOrderStartingTomorrow(short.days, now).startDate
    : week >= nextDeliveryDates(now)[0];
}

export function rationDeliveryIndices(ration: Ration): readonly (0 | 1)[] {
  return ration.plan.settings.shortOrder ? [ration.slots[1] ? 1 : 0] : [0, 1];
}

export function shortDeliveryOptions(short: ShortOrder, now = new Date()) {
  const today = addCalendarDays(short.startDate, -1);
  const daySlots = deliveryDayOptions(today);
  const earlyNight = daySlots.filter(option => option.date !== today).map(({ slot }) => ({ slot, date: today }));
  const upcoming = [...earlyNight, ...daySlots].filter(({ slot, date }) =>
    +now <= deliveryInstant(date, slot.split('–')[0]));
  return [
    { index: 0, date: today, label: 'Сегодня и ночью', slots: upcoming },
    { index: 1, date: short.startDate, label: 'Завтра утром',
      slots: morningSlots.map(slot => ({ slot, date: short.startDate })) },
  ] as const;
}

function deliveryInstant(date: string, time: string) {
  return Date.parse(date + 'T' + time + ':00+03:00');
}

export function rationDeliveryDate(ration: Ration, index: 0 | 1) {
  const short = ration.plan.settings.shortOrder;
  if (short && ration.shortDeliveryDate) return ration.shortDeliveryDate;
  const deliveryDay = short ? addCalendarDays(short.startDate, index - 1) : addCalendarDays(ration.week, index * 2);
  return deliverySlotDate(deliveryDay, ration.slots[index]);
}

export function missingDeliverySlot(ration: Ration, now = new Date()) {
  const short = ration.plan.settings.shortOrder;
  if (!short) return rationDeliveryIndices(ration).find(index => !deliverySlots.includes(ration.slots[index]));
  const options = shortDeliveryOptions(short, now);
  if (ration.slots.filter(Boolean).length === 1 &&
      options.some(({ index, slots }) => slots.some(({ slot, date }) =>
        slot === ration.slots[index] && date === rationDeliveryDate(ration, index)))) return undefined;
  return options.find(option => option.slots.length > 0)?.index ?? 0;
}

export function orderForWeek(shop: Shop, week: string) {
  return shop.orders.find((order) => order.rations.some((ration) => ration.week === week));
}

export function previousWeekDishIds(shop: Shop, target: string, now = new Date()) {
  if (!mondaySchema.safeParse(target).success || target > addCalendarDays(nextDeliveryDates(now)[0], 7)) return [];
  const previous = addCalendarDays(target, -7);
  const ration = orderForWeek(shop, previous)?.rations.find(item => item.week === previous) ?? shop.drafts[previous];
  return ration ? [...new Set(planDishIds(ration.plan))] : [];
}

export function bookableWeeks(shop: Shop, count = 8) {
  const first = nextDeliveryDates()[0];
  const options: string[] = [];
  for (let i = 0; options.length < count; i++) {
    const week = addCalendarDays(first, i * 7);
    if (!orderForWeek(shop, week)) options.push(week);
  }
  return options;
}

export function selectedItems(shop: Shop) {
  const products = shop.products.filter((product) => product.selected);
  const rations = Object.entries(shop.cart)
    .filter(([, selected]) => selected)
    .map(([week]) => shop.drafts[week])
    .sort((a, b) => a.week.localeCompare(b.week));
  const amount =
    products.reduce((sum, product) => sum + product.price * product.quantity, 0) +
    rations.reduce((sum, ration) => sum + totals(ration.plan).week, 0);
  return { products, rations, amount };
}

export function completePayment(shop: Shop, now = new Date()) {
  const { address, freshSlot } = shop;
  const { products, rations, amount } = selectedItems(shop);
  if (
    !address ||
    (!products.length && !rations.length) ||
    rations.some(ration =>
      !rationIsCurrent(ration, now) ||
      rationMinimumIssue(ration.plan) ||
      orderForWeek(shop, ration.week) ||
      missingDeliverySlot(ration, now) !== undefined
    )
  )
    return null;

  const order: ShopOrder = structuredClone({
    id: crypto.randomUUID().slice(0, 8).toUpperCase(),
    paidAt: now.toISOString(),
    address,
    freshSlot,
    products: products.map(({ image, name, price, quantity }) => ({
      image,
      name,
      price,
      quantity,
    })),
    rations,
    amount,
  });
  const drafts = { ...shop.drafts };
  const cart = { ...shop.cart };
  for (const { week } of rations) {
    delete drafts[week];
    delete cart[week];
  }
  return {
    order,
    shop: {
      ...shop,
      drafts,
      cart,
      products: shop.products.filter((product) => !product.selected),
      orders: [order, ...shop.orders],
    },
  };
}

const mondaySchema = z.iso.date().refine((date) => new Date(`${date}T12:00:00Z`).getUTCDay() === 1);
const rationSchema = z.object({
  week: z.string(),
  plan: z.unknown(),
  shortDeliveryDate: z.iso.date().optional(),
  slots: z.union([
    savedDeliverySlotsSchema,
    z.tuple([z.enum(legacyShortSlots), z.literal('')]),
    z.tuple([z.literal(''), z.literal(legacyShortSlots[1])]),
  ]),
});
const productSchema = z.object({
  image: z.string().regex(/^product-[a-z-]+$/),
  name: z.string().min(1),
  price: z.number().int().positive(),
  quantity: z.number().int().min(1).max(99),
});
const shopSchema = z.object({
  address: z.unknown(),
  drafts: z.record(z.string(), rationSchema),
  cart: z.record(z.string(), z.boolean()),
  products: z.array(productSchema.extend({ selected: z.boolean() })),
  freshSlot: z.enum(freshSlots),
  orders: z.array(
    z.object({
      id: z.string(),
      paidAt: z.iso.datetime(),
      address: z.unknown(),
      rations: z.array(rationSchema),
      products: z.array(productSchema),
      freshSlot: z.enum(freshSlots),
      amount: z.number().int().positive(),
    })
  ),
});

function restoresPaidSlots(ration: Ration, paidAt: Date) {
  if (!ration.plan.settings.shortOrder) return ration.slots.every(Boolean);
  if (!rationIsCurrent(ration, paidAt)) return false;
  const [index] = rationDeliveryIndices(ration);
  const slot = ration.slots[index];
  // Paid orders retain the original wide windows from the first short-order release.
  if (slot === legacyShortSlots[index]) {
    const end = slot.split('–')[1];
    return +paidAt < deliveryInstant(rationDeliveryDate(ration, index), end);
  }
  if (index === 0 && slot === previousLastSlot)
    return +paidAt <= deliveryInstant(rationDeliveryDate(ration, index), slot.split('–')[0]);
  return missingDeliverySlot(ration, paidAt) === undefined;
}

export function restoreShop(value: unknown): Shop | null {
  const result = shopSchema.safeParse(value);
  if (!result.success) return null;
  const saved = result.data;
  const parseRations = (rations: (typeof saved.orders)[number]['rations']) =>
    rations.flatMap((ration): Ration[] => {
      const plan = restorePlan(ration.plan);
      if (!plan) return [];
      const short = plan.settings.shortOrder;
      if (!short) return mondaySchema.safeParse(ration.week).success &&
        savedDeliverySlotsSchema.safeParse(ration.slots).success ? [{ ...ration, plan }] : [];

      const slots: Slots = ration.slots[0] === legacyShortSlots[1] && !ration.slots[1]
        ? ['', legacyShortSlots[1]]
        : ration.slots;
      const [today, tomorrow] = slots;
      const valid = ration.week === shortRationKey(short) && !(today && tomorrow) &&
        (!today || deliverySlots.includes(today) || today === previousLastSlot || today === legacyShortSlots[0]) &&
        (!tomorrow || morningSlots.includes(tomorrow) || tomorrow === legacyShortSlots[1]);
      return valid ? [{ ...ration, plan, slots }] : [];
    });
  const orders = saved.orders.flatMap((order): ShopOrder[] => {
    const address = restoreDeliveryAddress(order.address);
    const rations = parseRations(order.rations);
    return address &&
      rations.length === order.rations.length &&
      rations.every(ration => restoresPaidSlots(ration, new Date(order.paidAt))) &&
      (rations.length || order.products.length)
      ? [{ ...order, address, rations }]
      : [];
  });
  const drafts = Object.fromEntries(
    parseRations(Object.values(saved.drafts))
      .filter(
        ({ week }) => !orders.some((order) => order.rations.some((ration) => ration.week === week))
      )
      .map((ration) => [
        ration.week,
        { ...ration, slots: restoreDraftSlots(ration.slots) },
      ])
  );
  const cart = Object.fromEntries(
    Object.entries(saved.cart).filter(([week]) => Object.hasOwn(drafts, week))
  );
  return { ...saved, address: restoreDeliveryAddress(saved.address), drafts, cart, orders };
}

export function migrateOrder(value: unknown): ShopOrder | null {
  const legacy = restoreOrder(value);
  if (!legacy?.checkout.address) return null;
  return {
    id: legacy.id,
    paidAt: legacy.confirmedAt,
    address: legacy.checkout.address,
    rations: [{ week: legacy.checkout.dates[0], plan: legacy.plan, slots: legacy.checkout.slots }],
    products: [],
    freshSlot: freshSlots[0],
    amount: totals(legacy.plan).week,
  };
}

export function rationDeliveryStatus(ration: Ration, index: 0 | 1, now = new Date()) {
  const day = rationDeliveryDate(ration, index);
  const [start, end] = ration.slots[index].split('–');
  const endDate = end < start ? addCalendarDays(day, 1) : day;
  if (+now >= deliveryInstant(endDate, end)) return 'Доставлено';
  if (+now >= deliveryInstant(day, start)) return 'В пути';
  return day === moscowDate(now) ? 'Ожидается сегодня' : 'Запланирована';
}

export function freshDeliveryDate(order: ShopOrder) {
  const hours = freshSlots.indexOf(order.freshSlot) + 1;
  return new Date(Date.parse(order.paidAt) + hours * 60 * 60 * 1000);
}
