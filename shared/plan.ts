import { rationDayNames } from './rationDates';
import { byId, catalog } from './catalog';
import {
  allergenLabels,
  getIncludedMeals,
  mealNames,
  meals,
  minimumMeals,
  money,
  rationPriceMinimum,
  type Allergen,
  type Dish,
  type Exclusion,
  type Notice,
  type Plan,
  type Settings,
  type Meal,
} from './types';

const allergenComponents: Partial<Record<Allergen, Exclusion>> = {
  'молоко и продукты его переработки': 'молоко',
  'злаки, содержащие глютен': 'глютен',
  ракообразные: 'морепродукты',
};

export function matchingAllergens(dish: Dish, settings: Settings) {
  return (settings.allergens ?? []).filter(
    (allergen) =>
      dish.allergens?.includes(allergen) ||
      dish.components.some((component) => component === (allergenComponents[allergen] ?? allergen))
  );
}

export function dishNotices(dish: Dish, settings: Settings): Notice[] {
  const notices: Notice[] = [];
  if (!dish.available)
    notices.push({
      code: 'unavailable',
      message: 'Блюдо закончилось. Выберите замену.',
    });
  if (!dish.nutrition)
    notices.push({
      code: 'nutrition',
      message:
        'Для блюда не указаны КБЖУ. Калорийность и пищевую ценность этой порции нельзя рассчитать.',
    });
  if (!dish.ingredients || !dish.allergens)
    notices.push({
      code: 'composition',
      message: settings.allergens?.length
        ? 'Состав или аллергены неизвестны. Это блюдо не подходит при выбранной аллергии.'
        : settings.exclusions.length
          ? `Состав и аллергены неизвестны: нельзя подтвердить отсутствие компонентов «${settings.exclusions.join('», «')}».`
          : 'Состав и аллергены неизвестны. Перед выбором требуется уточнение.',
    });
  const allergens = matchingAllergens(dish, settings);
  if (allergens.length)
    notices.push({
      code: 'allergy',
      message: `В блюде отмечены аллергены: ${allergens.map((x) => allergenLabels[x].toLowerCase()).join(', ')}.`,
    });
  const conflicts = settings.exclusions.filter((x) => dish.components.includes(x));
  if (conflicts.length)
    notices.push({
      code: 'conflict',
      message: `В составе есть исключённые компоненты: ${conflicts.join(', ')}. Это блюдо не подходит под ваши исключения.`,
    });
  return notices;
}
export function allowedDish(dish: Dish, settings: Settings) {
  return (
    dish.available &&
    !!dish.ingredients &&
    !!dish.allergens &&
    !matchingAllergens(dish, settings).length &&
    !settings.exclusions.some((x) => dish.components.includes(x))
  );
}
export function planDishIds(plan: Pick<Plan, 'days'>) {
  return plan.days.flatMap(day => meals.flatMap(meal => day[meal]));
}

export function totals(plan: Plan) {
  const included = getIncludedMeals(plan.settings);
  const dishes = plan.days.map((day) => included.flatMap((meal) => day[meal]).map((id) => byId[id]));
  const days = dishes.map((items) => items.reduce((sum, dish) => sum + dish.price, 0));
  const nutrition = dishes.map((items) => ({
    complete: items.every((dish) => dish.nutrition !== null),
    ...items.reduce(
      (sum, dish) => ({
        kcal: sum.kcal + (dish.nutrition?.kcal ?? 0),
        protein: sum.protein + (dish.nutrition?.protein ?? 0),
        fat: sum.fat + (dish.nutrition?.fat ?? 0),
        carbs: sum.carbs + (dish.nutrition?.carbs ?? 0),
      }),
      { kcal: 0, protein: 0, fat: 0, carbs: 0 }
    ),
  }));
  return {
    days,
    week: days.reduce((sum, n) => sum + n, 0),
    count: dishes.reduce((sum, items) => sum + items.length, 0),
    distinctDishes: new Set(dishes.flatMap(items => items.map(dish => dish.id))).size,
    nutrition,
  };
}
export function rationMinimumIssue(plan: Plan, price = totals(plan).week) {
  if (plan.settings.scenario !== 'normal') return undefined;
  const included = getIncludedMeals(plan.settings);
  if (plan.days.some(day => included.filter(meal => day[meal].length > 0).length < minimumMeals))
    return 'В рационе должно быть хотя бы два приёма пищи в день. Измените настройки и подберите рацион заново.';
  const minimumPrice = rationPriceMinimum(plan.settings);
  if (price < minimumPrice)
    return `Минимальная стоимость рациона — ${money(minimumPrice)}. Добавьте или замените блюда.`;
}
export function planNotices(plan: Plan): Notice[] {
  const all: Notice[] = plan.days.flatMap((day, i) =>
    getIncludedMeals(plan.settings).flatMap((meal) =>
      day[meal].flatMap((id, dishIndex) =>
        dishNotices(byId[id], plan.settings).map((n) => ({ ...n, day: i, meal, dishIndex }))
      )
    )
  );
  const prices = totals(plan);
  const minimumIssue = rationMinimumIssue(plan, prices.week);
  if (minimumIssue) all.push({ code: 'minimum-ration', message: minimumIssue });
  if (prices.week > plan.settings.budget)
    all.push({
      code: 'budget',
      message: `Рацион дороже бюджета на ${prices.week - plan.settings.budget} ₽. Итого ${prices.week} ₽ при бюджете ${plan.settings.budget} ₽. Увеличьте бюджет или замените блюда.`,
    });
  return all;
}
export function alternatives(plan: Plan, day: number, meal: Meal, dishIndex: number | null = 0) {
  if (!getIncludedMeals(plan.settings).includes(meal)) return [];
  const prices = totals(plan);
  const selected = plan.days[day][meal];
  const currentPrice = dishIndex === null ? 0 : byId[selected[dishIndex]].price;
  return catalog
    .filter(
      (d) =>
        d.meal === meal && !selected.includes(d.id) && !d.demoOnly && allowedDish(d, plan.settings)
    )
    .map((dish) => ({
      dish,
      week: prices.week - currentPrice + dish.price,
      day: prices.days[day] - currentPrice + dish.price,
    }))
    .sort((a, b) => a.dish.price - b.dish.price);
}
function validateCandidate(plan: Plan, day: number, meal: Meal, id: string) {
  const candidate = byId[id];
  if (
    !Object.hasOwn(byId, id) ||
    !candidate ||
    !plan.days[day] ||
    !getIncludedMeals(plan.settings).includes(meal) ||
    plan.days[day][meal].includes(id) ||
    candidate.demoOnly ||
    candidate.meal !== meal ||
    !allowedDish(candidate, plan.settings)
  )
    throw new Error('Блюдо не соответствует условиям рациона или уже добавлено в этот приём пищи.');
}
export function replaceDish(plan: Plan, day: number, meal: Meal, id: string, dishIndex = 0): Plan {
  validateCandidate(plan, day, meal, id);
  if (!Number.isInteger(dishIndex) || !plan.days[day][meal][dishIndex])
    throw new Error('Блюдо для замены не найдено.');
  return updateMeal(
    plan,
    day,
    meal,
    plan.days[day][meal].map((current, i) => (i === dishIndex ? id : current))
  );
}
export function addDish(plan: Plan, day: number, meal: Meal, id: string): Plan {
  validateCandidate(plan, day, meal, id);
  return updateMeal(plan, day, meal, [...plan.days[day][meal], id]);
}
export function removeDish(plan: Plan, day: number, meal: Meal, dishIndex: number): Plan {
  const selected = plan.days[day]?.[meal];
  if (!getIncludedMeals(plan.settings).includes(meal) || !selected || selected.length <= 1 ||
      !Number.isInteger(dishIndex) || !selected[dishIndex])
    throw new Error('В каждом приёме пищи должно остаться хотя бы одно блюдо.');
  return updateMeal(
    plan,
    day,
    meal,
    selected.filter((_, i) => i !== dishIndex)
  );
}
function updateMeal(plan: Plan, day: number, meal: Meal, selected: string[]): Plan {
  return {
    ...plan,
    days: plan.days.map((d, i) => (i === day ? { ...d, [meal]: selected } : d)),
    changes: plan.changes + 1,
  };
}
export const noticeLabel = (n: Notice, settings: Settings) =>
  n.day === undefined
    ? n.code === 'minimum-ration' ? 'Рацион' : settings.shortOrder ? 'Бюджет рациона' : 'Бюджет недели'
    : `${rationDayNames(settings)[n.day]}${n.meal ? ` · ${mealNames[n.meal].toLowerCase()}` : ''}`;
