import { caloriesOutsideRange } from '../shared/calorieRange';
import { totals } from '../shared/plan';
import { meals, rationPriceMinimum, type Dish, type Meal, type Plan, type PlanDay } from '../shared/types';
import { budgetDistance, budgetPriceRank } from './budgetTarget';
import { wellnessGap } from './wellnessScore';

export const automaticKcalGuide = 1000;

export type MealCounts = Record<Meal, number>;

export function caloriePenalty(kcal: number, target: number | null) {
  const gap = target === null ? Math.max(0, automaticKcalGuide - kcal) : caloriesOutsideRange(kcal, target);
  return gap ** 2;
}

export interface MealReplacement {
  day: number;
  meal: Meal;
  dishes: string[];
}

export function calorieReference(
  groups: Record<Meal, Dish[]>,
  lunchSize: 1 | 2,
  budget: number,
  target: number | null
) {
  const lunches = groups.lunch.flatMap((first, index) =>
    lunchSize === 1 ? [[first]] : groups.lunch.slice(index + 1).map((second) => [first, second])
  ).map((dishes) => ({
    price: dishes.reduce((sum, dish) => sum + dish.price, 0),
    kcal: dishes.reduce((sum, dish) => sum + (dish.nutrition?.kcal ?? 0), 0),
  }));
  // Send a numeric reference for an average-priced day. The model still chooses every dish.
  const dayBudget = Math.floor(budget / 5);
  let best: { kcal: number; price: number; price_by_meal: MealCounts; kcal_by_meal: MealCounts } | undefined;
  let bestGap = Infinity;
  for (const breakfast of groups.breakfast) {
    for (const lunch of lunches) {
      for (const dinner of groups.dinner) {
        const price = breakfast.price + lunch.price + dinner.price;
        if (price > dayBudget) continue;
        const kcal = (breakfast.nutrition?.kcal ?? 0) + lunch.kcal + (dinner.nutrition?.kcal ?? 0);
        const gap = caloriePenalty(kcal, target);
        if (gap > bestGap || (gap === bestGap && best && price <= best.price)) continue;
        bestGap = gap;
        best = {
          kcal,
          price,
          price_by_meal: { breakfast: breakfast.price, lunch: lunch.price, dinner: dinner.price },
          kcal_by_meal: { breakfast: breakfast.nutrition?.kcal ?? 0, lunch: lunch.kcal, dinner: dinner.nutrition?.kcal ?? 0 },
        };
      }
    }
  }
  return best;
}

export function wrongMealSizes(days: PlanDay[], counts: MealCounts[]) {
  return days.flatMap((day, index) => meals.flatMap((meal) =>
    day[meal].length === counts[index][meal]
      ? []
      : [{ day: index, meal, expected: counts[index][meal], actual: day[meal].length }]
  ));
}

export function chooseModelReplacements(
  plan: Plan,
  counts: MealCounts[],
  replacements: MealReplacement[],
  preferSavings: boolean,
  requireDistinct = false
): Plan {
  const target = plan.settings.dailyKcal;
  const wellness = plan.settings.wellnessTargets;
  function evaluate(candidate: Plan) {
    const { week, nutrition, count, distinctDishes } = totals(candidate);
    const sizeErrors = wrongMealSizes(candidate.days, counts).length;
    const overBudget = Math.max(0, week - candidate.settings.budget);
    const underMinimum = Math.max(0, rationPriceMinimum(candidate.settings) - week);
    const repeats = requireDistinct ? count - distinctDishes : 0;
    const outsideKcal = nutrition.reduce((sum, { kcal }) => sum + caloriePenalty(kcal, target), 0);
    const priceRank = preferSavings ? [week] : requireDistinct
      ? budgetPriceRank(week, candidate.settings.budget)
      : [budgetDistance(week, candidate.settings.budget)];
    return [
      sizeErrors + Number(overBudget > 0) + Number(underMinimum > 0) + Number(repeats > 0),
      sizeErrors, overBudget, underMinimum, repeats, outsideKcal,
      ...(wellness ? [nutrition.reduce((sum, day) => sum + wellnessGap(day, wellness), 0)] : []),
      ...priceRank,
      -distinctDishes,
    ];
  }
  let best = plan;
  let bestScore = evaluate(plan);
  function consider(changes: MealReplacement[]) {
    const days = plan.days.map((day) => ({ ...day }));
    for (const { day, meal, dishes } of changes) days[day - 1][meal] = dishes;
    const candidate = { ...plan, days };
    const score = evaluate(candidate);
    const firstDiff = score.findIndex((part, index) => part !== bestScore[index]);
    if (firstDiff >= 0 && score[firstDiff] < bestScore[firstDiff]) {
      best = candidate;
      bestScore = score;
    }
  }
  for (const replacement of replacements) consider([replacement]);
  for (const [index, first] of replacements.entries()) {
    for (const second of replacements.slice(index + 1)) {
      if (first.day !== second.day || first.meal !== second.meal) consider([first, second]);
    }
  }
  return best;
}
