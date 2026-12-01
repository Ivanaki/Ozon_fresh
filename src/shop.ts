import { z } from 'zod';
import {
  addCalendarDays,
  deliverySlots,
  moscowDate,
  nextDeliveryDates,
  restoreDeliveryAddress,
  restoreDraftSlots,
  restoreOrder,
  restorePlan,
  savedDeliverySlotsSchema,
  type DeliveryAddress,
} from '../shared/checkout';
import { planDishIds, rationMinimumIssue, totals } from '../shared/plan';
import type { Plan } from '../shared/types';

export type Slots = [string, string];
export type Ration = { week: string; plan: Plan; slots: Slots };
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

export function weekLabel(week: string) {
  const end = addCalendarDays(week, 4);
  const format = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });
  const last = format.format(new Date(`${end}T12:00:00Z`));
  return `${week.slice(0, 7) === end.slice(0, 7) ? Number(week.slice(8)) : format.format(new Date(`${week}T12:00:00Z`))}–${last}`;
}

export function orderForWeek(shop: Shop, week: string) {
  return shop.orders.find((order) => order.rations.some((ration) => ration.week === week));
}

export function previousWeekDishIds(shop: Shop, target: string, now = new Date()) {
  if (target > addCalendarDays(nextDeliveryDates(now)[0], 7)) return [];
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
  const earliestWeek = nextDeliveryDates(now)[0];
  if (
    !address ||
    (!products.length && !rations.length) ||
    rations.some(
      ({ week, slots, plan }) =>
        week < earliestWeek ||
        rationMinimumIssue(plan) ||
        orderForWeek(shop, week) ||
        slots.some((slot) => !deliverySlots.includes(slot))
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
  week: mondaySchema,
  plan: z.unknown(),
  slots: savedDeliverySlotsSchema,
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

export function restoreShop(value: unknown): Shop | null {
  const result = shopSchema.safeParse(value);
  if (!result.success) return null;
  const saved = result.data;
  const parseRations = (rations: (typeof saved.orders)[number]['rations']) =>
    rations.flatMap((ration): Ration[] => {
      const plan = restorePlan(ration.plan);
      return plan ? [{ ...ration, plan }] : [];
    });
  const orders = saved.orders.flatMap((order): ShopOrder[] => {
    const address = restoreDeliveryAddress(order.address);
    const rations = parseRations(order.rations);
    return address &&
      rations.length === order.rations.length &&
      rations.every(({ slots }) => slots.every(Boolean)) &&
      (rations.length || order.products.length)
      ? [{ ...order, address, rations }]
      : [];
  });
  const drafts = Object.fromEntries(
    parseRations(Object.values(saved.drafts))
      .filter(
        ({ week }) => !orders.some((order) => order.rations.some((ration) => ration.week === week))
      )
      .map((ration) => [ration.week, { ...ration, slots: restoreDraftSlots(ration.slots) }])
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

export function rationDeliveryStatus(week: string, index: number, slot: string, now = new Date()) {
  const day = addCalendarDays(week, index * 2);
  const [start, end] = slot.split('–');
  const instant = (time: string) => Date.parse(`${day}T${time}:00+03:00`);
  if (+now >= instant(end)) return 'Доставлено';
  if (+now >= instant(start)) return 'В пути';
  return day === moscowDate(now) ? 'Ожидается сегодня' : 'Запланирована';
}

export function freshDeliveryDate(order: ShopOrder) {
  const hours = freshSlots.indexOf(order.freshSlot) + 1;
  return new Date(Date.parse(order.paidAt) + hours * 60 * 60 * 1000);
}
