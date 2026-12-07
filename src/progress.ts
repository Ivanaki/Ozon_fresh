import { catalogVersion } from '../shared/catalog';
import { nextDeliveryDates, restoreCheckout, restorePlan } from '../shared/checkout';
import { dietSettingsSchema } from '../shared/dietSettings';
import { defaultSettings, exclusions, meals, type Plan, type Settings } from '../shared/types';
import type { StoreTab } from './Storefront';
import {
  bookableWeeks,
  emptyShop,
  migrateOrder,
  restoreShop,
  selectedItems,
  shortRationKey,
  shortOrderStartingTomorrow,
  type Ration,
  type Shop,
} from './shop';

export type Stage = 'home' | 'weekly' | 'form' | 'menu' | 'cart' | 'checkout' | 'orders';
export const storageKey = 'fresh-week-v1';
interface Saved {
  storeTab: StoreTab;
  version: string;
  stage: Stage;
  settings: Settings;
  week: string;
  activeDay: number;
  orderId: string | null;
  shop: Shop;
}

export function loadProgress(): Saved {
  const empty: Saved = {
    version: catalogVersion,
    stage: 'home',
    storeTab: 'products',
    settings: { ...defaultSettings },
    week: nextDeliveryDates()[0],
    activeDay: 0,
    orderId: null,
    shop: emptyShop,
  };
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return empty;
    const data = JSON.parse(raw) as Partial<Saved> & {
      plan?: Plan;
      checkout?: unknown;
      order?: unknown;
    };
    if (data.version !== catalogVersion) return empty;
    const savedSettings = data.settings;
    if (
      !savedSettings ||
      !Number.isInteger(savedSettings.budget) ||
      savedSettings.budget < 300 ||
      savedSettings.budget > 15000 ||
      typeof savedSettings.wishes !== 'string' ||
      !Array.isArray(savedSettings.exclusions) ||
      savedSettings.exclusions.some((x) => !exclusions.includes(x)) ||
      !['normal', 'incomplete', 'conflict', 'budget', 'unavailable'].includes(savedSettings.scenario)
    )
      return empty;

    const { allergens, dailyKcal, includedMeals, shortOrder } = dietSettingsSchema.shape;
    const settings = {
      ...savedSettings,
      shortOrder: shortOrder.catch(undefined).parse(savedSettings.shortOrder),
      allergens: allergens.catch(null).parse(savedSettings.allergens),
      dailyKcal: dailyKcal.catch(null).parse(savedSettings.dailyKcal),
      includedMeals: includedMeals.catch([...meals]).parse(savedSettings.includedMeals),
    };

    const storeTab =
      data.storeTab === 'ready' || data.storeTab === 'catalog' ? data.storeTab : 'products';
    const savedStage = String(data.stage);
    const shop = restoreShop(data.shop);
    if (shop) {
      const weeks = bookableWeeks(shop, 8);
      const short = settings.shortOrder;
      const activeShortKey = short && short.startDate === shortOrderStartingTomorrow(short.days).startDate
        ? shortRationKey(short)
        : undefined;
      const week =
        typeof data.week === 'string' &&
        (Object.hasOwn(shop.drafts, data.week) || weeks.includes(data.week) || data.week === activeShortKey)
          ? data.week
          : weeks[0];
      let stage = ['home', 'weekly', 'form', 'menu', 'cart', 'checkout', 'orders'].includes(
        savedStage
      )
        ? (savedStage as Stage)
        : 'home';
      if (stage === 'form' && short && week !== shortRationKey(short)) stage = 'weekly';
      if (stage === 'menu' && !shop.drafts[week]) stage = 'weekly';
      if (stage === 'checkout' && !selectedItems(shop).amount) stage = 'cart';
      const day = data.activeDay ?? 0;
      return {
        ...empty,
        shop,
        settings,
        stage,
        week,
        storeTab,
        orderId:
          data.orderId && shop.orders.some((order) => order.id === data.orderId)
            ? data.orderId
            : null,
        activeDay: Number.isInteger(day) && day >= 0 && day < (shop.drafts[week]?.plan.days.length ?? 5) ? day : 0,
      };
    }

    // Migrate the standalone journey, including one-dish meal values from older saves.
    const previous = data.plan;
    const plan = restorePlan(
      previous && {
        ...previous,
        days: Array.isArray(previous.days)
          ? previous.days.map((day) => ({
              ...day,
              ...Object.fromEntries(
                meals.map((meal) => [meal, typeof day[meal] === 'string' ? [day[meal]] : day[meal]])
              ),
            }))
          : [],
      }
    );
    const checkout = restoreCheckout(data.checkout);
    const order = migrateOrder(data.order);
    const orders = order ? [order] : [];
    const legacyWeek = checkout.dates[0];
    const paidRation = order?.rations[0];
    const week =
      paidRation?.week === legacyWeek ? bookableWeeks({ ...emptyShop, orders })[0] : legacyWeek;
    const draft: Ration | null =
      plan && (savedStage !== 'confirmed' || !paidRation || paidRation.plan.id !== plan.id)
        ? { week, plan, slots: week === legacyWeek ? checkout.slots : ['', ''] }
        : null;
    const stage: Stage =
      savedStage === 'form'
        ? 'form'
        : savedStage === 'confirmed' && order
          ? 'orders'
          : draft && savedStage === 'review'
            ? 'cart'
            : draft && ['menu', 'confirmed'].includes(savedStage)
              ? 'menu'
              : data.storeTab === 'cart'
                ? 'cart'
                : 'home';
    return {
      ...empty,
      settings,
      week,
      stage,
      storeTab,
      orderId: stage === 'orders' ? (order?.id ?? null) : null,
      shop: {
        ...emptyShop,
        address: checkout.address,
        orders,
        drafts: draft ? { [week]: draft } : {},
        cart: draft && stage === 'cart' ? { [week]: true } : {},
      },
    };
  } catch {
    return empty;
  }
}
