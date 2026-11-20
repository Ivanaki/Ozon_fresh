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
] as const;
export type Exclusion = (typeof exclusions)[number];
export type Scenario = 'normal' | 'incomplete' | 'conflict' | 'budget' | 'unavailable';
export interface Settings {
  budget: number;
  exclusions: Exclusion[];
  wishes: string;
  scenario: Scenario;
}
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
  demoOnly?: boolean;
}
export interface PlanDay {
  day: number;
  breakfast: string[];
  lunch: string[];
  dinner: string[];
}
export interface Plan {
  id: string;
  days: PlanDay[];
  comment: string;
  settings: Settings;
  createdAt: string;
  source: { kind: 'polza'; model: string; provider: string; seconds: number; attempts: number };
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
  wishes: '',
  scenario: 'normal',
};
export const money = (amount: number) => `${new Intl.NumberFormat('ru-RU').format(amount)} ₽`;
export const address = 'Москва, Тверская улица, 12, стр. 2';
