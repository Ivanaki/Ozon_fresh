import { z } from 'zod';
import { addCalendarDays, moscowDate } from './calendar';
export { addCalendarDays, moscowDate } from './calendar';
import { byId } from './catalog';
import { dietSettingsSchema } from './dietSettings';
import { exclusions, getIncludedMeals, meals, rationDays, type Plan } from './types';
import { goalWeeksSchema, wellnessTargetsSchema } from './wellness';

function formatTime(minutes: number) {
  const hours = (Math.floor(minutes / 60) % 24).toString().padStart(2, '0');
  const remainder = (minutes % 60).toString().padStart(2, '0');
  return `${hours}:${remainder}`;
}

const slotDuration = 30;
const openMinute = 7 * 60;
const closeMinute = 25 * 60;
const priorCloseMinute = 23 * 60 + 59;

function buildDeliverySlots(firstStart: number, lastStart: number, step: number, close: number) {
  return Array.from({ length: (lastStart - firstStart) / step + 1 }, (_, index) => {
    const start = firstStart + index * step;
    return formatTime(start) + '–' + formatTime(Math.min(start + slotDuration, close));
  });
}

export const deliverySlots: readonly string[] = buildDeliverySlots(
  openMinute, closeMinute - slotDuration, slotDuration, closeMinute
);

export function deliverySlotDate(deliveryDay: string, slot: string) {
  return slot.startsWith('00:') ? addCalendarDays(deliveryDay, 1) : deliveryDay;
}

export type DeliverySlot = { date: string; slot: string };

export function deliveryDayOptions(day: string): DeliverySlot[] {
  return deliverySlots.map(slot => ({ slot, date: deliverySlotDate(day, slot) }));
}

// Previously selected slots must still load from drafts and order history.
export const previousLastSlot = '23:30–23:59';
const previousDeliverySlots = [...buildDeliverySlots(openMinute, 23 * 60 + 20, 20, priorCloseMinute), previousLastSlot];
const legacyDeliverySlots = [
  ['07:00–09:00', '09:00–11:00', '11:00–13:00'],
  ['16:00–18:00', '18:00–20:00', '20:00–22:00'],
] as const;
export const testCardNumbers = ['4242424242424242', '5555555555554444'] as const;

const addressSchema = z.object({
  city: z.string().trim().min(2).max(80),
  street: z.string().trim().min(2).max(120),
  house: z.string().trim().min(1).max(30),
  apartment: z.string().trim().max(20),
  entrance: z.string().trim().max(20),
  floor: z.string().trim().max(20),
  intercom: z.string().trim().max(30),
  comment: z.string().trim().max(300),
});
const cardSchema = z.object({ kind: z.literal('demo'), last4: z.enum(['4242', '4444']) });
const datesSchema = z.tuple([z.iso.date(), z.iso.date()]);
export const savedDeliverySlotsSchema = z.tuple([
  z.enum(['', ...deliverySlots, ...previousDeliverySlots, ...legacyDeliverySlots[0]]),
  z.enum(['', ...deliverySlots, ...previousDeliverySlots, ...legacyDeliverySlots[1]]),
]);
const checkoutSchema = z.object({
  address: addressSchema.nullable(),
  card: cardSchema.nullable(),
  dates: datesSchema,
  slots: savedDeliverySlotsSchema,
});
export type DeliveryAddress = z.infer<typeof addressSchema>;
export type DemoCard = z.infer<typeof cardSchema>;
export type Checkout = z.infer<typeof checkoutSchema>;
export interface DemoOrder {
  id: string;
  confirmedAt: string;
  checkout: Checkout;
  plan: Plan;
}
export const emptyAddress: DeliveryAddress = {
  city: 'Москва',
  street: '',
  house: '',
  apartment: '',
  entrance: '',
  floor: '',
  intercom: '',
  comment: '',
};
export const demoAddress: DeliveryAddress = {
  ...emptyAddress,
  street: 'Тверская улица',
  house: '12, стр. 2',
  apartment: '24',
  entrance: '1',
  floor: '4',
};

export function nextDeliveryDates(now = new Date()): [string, string] {
  const monday = new Date(`${moscowDate(now)}T12:00:00Z`);
  monday.setUTCDate(monday.getUTCDate() + ((8 - monday.getUTCDay()) % 7 || 7));
  const week = monday.toISOString().slice(0, 10);
  return [week, addCalendarDays(week, 2)];
}
export function deliveryDateLabel(date: string) {
  return new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Europe/Moscow',
  }).format(new Date(`${date}T12:00:00Z`));
}
export function freshCheckout(now = new Date()): Checkout {
  return { address: null, card: null, dates: nextDeliveryDates(now), slots: ['', ''] };
}
export function restoreDraftSlots([first, second]: Checkout['slots']): Checkout['slots'] {
  return [deliverySlots.includes(first) ? first : '', deliverySlots.includes(second) ? second : ''];
}
export function restoreCheckout(value: unknown, now = new Date()): Checkout {
  const result = checkoutSchema.safeParse(value);
  if (!result.success) return freshCheckout(now);
  const data = result.data;
  const dates = nextDeliveryDates(now);
  return data.dates[0] === dates[0] && data.dates[1] === dates[1]
    ? { ...data, slots: restoreDraftSlots(data.slots) }
    : { ...data, dates, slots: ['', ''] };
}
export function addressLabel(address: DeliveryAddress) {
  return `${address.city}, ${address.street}, ${address.house}`;
}
export function addressDetails(address: DeliveryAddress) {
  return [
    address.apartment && `кв. ${address.apartment}`,
    address.entrance && `подъезд ${address.entrance}`,
    address.floor && `этаж ${address.floor}`,
    address.intercom && `домофон ${address.intercom}`,
  ]
    .filter(Boolean)
    .join(' · ');
}
export function checkoutErrors(checkout: Checkout, now = new Date()) {
  const errors: Record<string, string> = {};
  if (!addressSchema.safeParse(checkout.address).success)
    errors.address = 'Укажите адрес доставки.';
  if (!cardSchema.safeParse(checkout.card).success) errors.card = 'Добавьте тестовую карту.';
  const dates = nextDeliveryDates(now);
  for (const i of [0, 1] as const) {
    if (checkout.dates[i] !== dates[i])
      errors[`slot${i}`] = 'Даты обновились. Выберите время заново.';
    else if (!deliverySlots.includes(checkout.slots[i]))
      errors[`slot${i}`] = 'Выберите время доставки.';
  }
  return errors;
}
export function cardErrors(number: string, expiry: string, cvc: string, now = new Date()) {
  const errors: Record<string, string> = {};
  if (!(testCardNumbers as readonly string[]).includes(number.replace(/\s/g, '')))
    errors.number = 'Введите тестовый номер 4242 4242 4242 4242 или 5555 5555 5555 4444.';
  const match = /^(0[1-9]|1[0-2])\/(\d{2})$/.exec(expiry);
  const current = moscowDate(now);
  if (!match || `20${match[2]}-${match[1]}` < current.slice(0, 7))
    errors.expiry = 'Укажите будущий срок в формате ММ/ГГ.';
  if (cvc !== '123') errors.cvc = 'Для тестовой карты введите CVC 123.';
  return errors;
}
export function createDemoOrder(plan: Plan, checkout: Checkout, now = new Date()): DemoOrder {
  if (Object.keys(checkoutErrors(checkout, now)).length)
    throw new Error('Заполните оформление заказа.');
  // Copy only explicitly allowed fields. Card number, expiry and CVC never enter storage.
  return {
    id: `DEMO-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    confirmedAt: now.toISOString(),
    checkout: checkoutSchema.parse(checkout),
    plan: structuredClone(plan),
  };
}

const settingsSchema = z.object({
  ...dietSettingsSchema.shape,
  wellnessTargets: wellnessTargetsSchema.optional(),
  budget: z.number().int().min(300).max(15000),
  exclusions: z.array(z.enum(exclusions)),
  wishes: z.string(),
  scenario: z.enum(['normal', 'incomplete', 'conflict', 'budget', 'unavailable']),
});
const planSchema = z
  .object({
    estimatedGoalWeeks: goalWeeksSchema.optional(),
    id: z.string(),
    days: z
      .array(
        z.object({
          day: z.number().int(),
          breakfast: z.array(z.string()),
          lunch: z.array(z.string()),
          dinner: z.array(z.string()),
        })
      )
      .min(2).max(5),
    comment: z.string(),
    budgetNote: z.string().optional(),
    settings: settingsSchema,
    createdAt: z.string(),
    changes: z.number(),
    source: z.discriminatedUnion('kind', [
      z.object({
        kind: z.literal('polza'),
        model: z.string(),
        provider: z.string(),
        seconds: z.number(),
        attempts: z.number(),
      }),
      z.object({
        kind: z.literal('catalog'),
        seconds: z.number(),
        attempts: z.number(),
      }),
    ]),
  })
  .refine((plan) => {
    const included = getIncludedMeals(plan.settings);
    return included.length > 0 && plan.days.length === rationDays(plan.settings) && plan.days.every(
      (day, i) =>
        day.day === i + 1 &&
        meals.every(
          (meal) =>
            (day[meal].length > 0) === included.includes(meal) &&
            new Set(day[meal]).size === day[meal].length &&
            day[meal].every((id) => byId[id]?.meal === meal)
        )
    );
  });
export function restorePlan(value: unknown): Plan | null {
  const result = planSchema.safeParse(value);
  return result.success ? result.data : null;
}

export function restoreDeliveryAddress(value: unknown): DeliveryAddress | null {
  const result = addressSchema.safeParse(value);
  return result.success ? result.data : null;
}
export function restoreOrder(value: unknown): DemoOrder | null {
  const result = z
    .object({
      id: z.string().regex(/^DEMO-[A-F0-9]{8}$/),
      confirmedAt: z.iso.datetime(),
      checkout: checkoutSchema,
      plan: planSchema,
    })
    .safeParse(value);
  if (!result.success) return null;
  const order = result.data;
  if (order.plan.settings.shortOrder) return null;
  const expected = nextDeliveryDates(new Date(order.confirmedAt));
  if (
    !order.checkout.address ||
    !order.checkout.card ||
    order.checkout.dates.some((date, i) => date !== expected[i]) ||
    order.checkout.slots.some((slot) => !slot)
  )
    return null;
  return order;
}
