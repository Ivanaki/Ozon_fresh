import type { Settings } from '../shared/types';

export function budgetTarget(budget: number) {
  return { min: Math.min(budget - 75, budget * 96 / 100), max: budget };
}

export function budgetDistance(price: number, budget: number) {
  const { min, max } = budgetTarget(budget);
  return Math.max(min - price, price - max, 0);
}

export const budgetInstructions =
  'Целевой диапазон цены за неделю — budget_target, обе границы включены. Внутри диапазона выбирай по составу, сытности, разнообразию и пожеланиям. Не отдавай предпочтение точному совпадению с бюджетом. Если диапазон недостижим при заданных условиях, подбирай ближайший допустимый вариант. При просьбе экономить отдавай приоритет меньшей стоимости в пределах бюджета.';

export function budgetNote(settings: Settings, price: number, savings: boolean) {
  if (price >= budgetTarget(settings.budget).min) return;
  if (savings) return 'По вашей просьбе выбран более экономный вариант.';
  const conditions = [
    settings.dailyKcal !== null && 'цели по калориям',
    (settings.exclusions.length > 0 || settings.allergens?.length) && 'пищевых ограничений',
    settings.wishes && 'пожеланий',
  ].filter(Boolean);
  if (conditions.length) {
    return `С учётом ${conditions.join(', ')} вариант в целевом диапазоне не найден.`;
  }
  return 'Ближайший найденный вариант стоит меньше целевого диапазона.';
}
