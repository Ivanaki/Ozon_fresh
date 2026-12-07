import type { WellnessTargets } from './wellness';

export const meals = ['breakfast', 'lunch', 'dinner'] as const;
export type Meal = (typeof meals)[number];
export const mealNames: Record<Meal, string> = {
  breakfast: 'Завтрак',
  lunch: 'Обед',
  dinner: 'Ужин',
};
export const dayNames = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница'];
export const shortDays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт'];
export const exclusions = [
  'рыба',
  'орехи',
  'молоко',
  'глютен',
  'яйца',
  'мясо',
  'морепродукты',
  'грибы',
  'зелень',
] as const;
export type Exclusion = (typeof exclusions)[number];
export const allergenLabels = {
  'молоко и продукты его переработки': 'Молоко',
  яйца: 'Яйца',
  'злаки, содержащие глютен': 'Глютен',
  орехи: 'Орехи',
  рыба: 'Рыба',
  соя: 'Соя',
  ракообразные: 'Ракообразные',
} as const;
export type Allergen = keyof typeof allergenLabels;
export const allergens = Object.keys(allergenLabels) as Allergen[];
export const maxDailyKcal = 9999;
export type Scenario = 'normal' | 'incomplete' | 'conflict' | 'budget' | 'unavailable';
export type ShortOrder = { startDate: string; days: 2 | 3 };
export interface Settings {
  shortOrder?: ShortOrder;
  budget: number;
  exclusions: Exclusion[];
  allergens: Allergen[] | null;
  dailyKcal: number | null;
  includedMeals?: Meal[];
  wellnessTargets?: WellnessTargets;
  wishes: string;
  scenario: Scenario;
}
export function getIncludedMeals(settings: Settings): readonly Meal[] {
  return settings.includedMeals ?? meals;
}

export function rationDays(settings: Pick<Settings, 'shortOrder'>) {
  return settings.shortOrder?.days ?? dayNames.length;
}

export const minimumMeals = 2;
export const minimumRationPrice = 2105;
export const minimumShortOrderPrice = 1100;
export const rationPriceMinimum = (settings: Pick<Settings, 'shortOrder'>) =>
  settings.shortOrder ? minimumShortOrderPrice : minimumRationPrice;
export const mealSelectionRequired = 'Выберите хотя бы два приёма пищи.';

export interface Dish {
  id: string;
  name: string;
  meal: Meal;
  price: number;
  weight: number;
  nutrition: { kcal: number; protein: number; fat: number; carbs: number } | null;
  ingredients: string[] | null;
  allergens: string[] | null;
  components: Exclusion[];
  image: string;
  storage: string;
  available: boolean;
  heartyDinner?: true;
  demoOnly?: boolean;
}
export interface PlanDay {
  day: number;
  breakfast: string[];
  lunch: string[];
  dinner: string[];
}
export interface Plan {
  estimatedGoalWeeks?: number;
  id: string;
  days: PlanDay[];
  comment: string;
  budgetNote?: string;
  settings: Settings;
  createdAt: string;
  source: { seconds: number; attempts: number } &
    ({ kind: 'polza'; model: string; provider: string } | { kind: 'catalog' });
  changes: number;
}
export interface Notice {
  code: string;
  message: string;
  day?: number;
  meal?: Meal;
  dishIndex?: number;
}
export const defaultSettings: Settings = {
  budget: 4000,
  exclusions: [],
  allergens: null,
  dailyKcal: null,
  includedMeals: [...meals],
  wishes: '',
  scenario: 'normal',
};
export const formatNumber = new Intl.NumberFormat('ru-RU').format;
export const money = (amount: number) => `${formatNumber(amount)} ₽`;
export const minimumBudgetMessage = `Бюджет на неделю должен быть не меньше ${money(minimumRationPrice)}.`;
export const address = 'Москва, Тверская улица, 12, стр. 2';
