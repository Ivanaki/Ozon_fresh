import { byId, catalog } from './catalog';
import {
  dayNames,
  meals,
  mealNames,
  type Dish,
  type Notice,
  type Plan,
  type Settings,
  type Meal,
} from './types';

export function dishNotices(dish: Dish, settings: Settings): Notice[] {
  const notices: Notice[] = [];
  if (!dish.available)
    notices.push({
      code: 'unavailable',
      message: 'Блюдо закончилось в демонстрационном каталоге. Выберите доступную замену.',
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
      message: settings.exclusions.length
        ? `Состав и аллергены неизвестны: нельзя подтвердить отсутствие компонентов «${settings.exclusions.join('», «')}».`
        : 'Состав и аллергены неизвестны. Перед выбором требуется уточнение.',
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
    !settings.exclusions.some((x) => dish.components.includes(x))
  );
}
export function totals(plan: Plan) {
  const days = plan.days.map((day) => meals.reduce((sum, m) => sum + byId[day[m]].price, 0));
  return { days, week: days.reduce((sum, n) => sum + n, 0) };
}
export function planNotices(plan: Plan): Notice[] {
  const all: Notice[] = plan.days.flatMap((day, i) =>
    meals.flatMap((meal) =>
      dishNotices(byId[day[meal]], plan.settings).map((n) => ({ ...n, day: i, meal }))
    )
  );
  const prices = totals(plan);
  if (prices.week > plan.settings.budget)
    all.push({
      code: 'budget',
      message: `Рацион дороже бюджета на ${prices.week - plan.settings.budget} ₽. Итого ${prices.week} ₽ при бюджете ${plan.settings.budget} ₽. Увеличьте бюджет или замените блюда.`,
    });
  prices.days.forEach((price, day) => {
    if (price > 1000)
      all.push({
        code: 'daily-budget',
        day,
        message: `${dayNames[day]}: ${price} ₽ — превышен потолок 1 000 ₽ за день. Выберите более доступную замену.`,
      });
  });
  return all;
}
export function alternatives(plan: Plan, day: number, meal: Meal) {
  const prices = totals(plan);
  const current = byId[plan.days[day][meal]];
  return catalog
    .filter(
      (d) => d.meal === meal && d.id !== current.id && !d.demoOnly && allowedDish(d, plan.settings)
    )
    .map((dish) => ({
      dish,
      week: prices.week - current.price + dish.price,
      day: prices.days[day] - current.price + dish.price,
    }))
    .sort(
      (a, b) =>
        Number(a.week > plan.settings.budget || a.day > 1000) -
          Number(b.week > plan.settings.budget || b.day > 1000) || a.dish.price - b.dish.price
    );
}
export function replaceDish(plan: Plan, day: number, meal: Meal, id: string): Plan {
  const candidate = byId[id];
  if (
    !candidate ||
    candidate.demoOnly ||
    candidate.meal !== meal ||
    !allowedDish(candidate, plan.settings)
  )
    throw new Error('Замена не соответствует условиям рациона.');
  return {
    ...plan,
    days: plan.days.map((d, i) => (i === day ? { ...d, [meal]: id } : d)),
    changes: plan.changes + 1,
  };
}
export const noticeLabel = (n: Notice) =>
  n.day === undefined
    ? 'Бюджет недели'
    : `${dayNames[n.day]}${n.meal ? ` · ${mealNames[n.meal].toLowerCase()}` : ''}`;
