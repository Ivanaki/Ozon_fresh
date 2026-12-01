export const dailyKcalTolerance = 50;

export function dailyCalorieRange(target: number) {
  return { min: Math.max(0, target - dailyKcalTolerance), max: target + dailyKcalTolerance };
}

export function caloriesOutsideRange(kcal: number, target: number) {
  const { min, max } = dailyCalorieRange(target);
  const gap = Math.max(min - kcal, kcal - max);
  return gap > 1e-9 ? gap : 0;
}
