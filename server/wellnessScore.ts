import type { WellnessTargets } from '../shared/wellness';

export function wellnessGap(actual: WellnessTargets, target: WellnessTargets) {
  const difference = (key: keyof WellnessTargets) => ((actual[key] - target[key]) / target[key]) ** 2;
  return 2 * difference('kcal') + difference('protein') + difference('fat') + difference('carbs');
}
