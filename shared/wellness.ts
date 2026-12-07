import { z } from 'zod';

export const wellnessGoals = ['lose', 'maintain', 'gain'] as const;
export const wellnessActivities = ['low', 'moderate', 'high'] as const;
export const wellnessLimits = {
  heightCm: { min: 120, max: 230, step: 1 },
  weightKg: { min: 35, max: 350, step: 0.1 },
  age: { min: 18, max: 80, step: 1 },
  weightChangeKg: { min: 0.1, max: 315, step: 0.1 },
};

const numberField = ({ min, max, step }: typeof wellnessLimits.heightCm) =>
  z.number().min(min).max(max).multipleOf(step);

export const wellnessProfileSchema = z.object({
  heightCm: numberField(wellnessLimits.heightCm),
  weightKg: numberField(wellnessLimits.weightKg),
  age: numberField(wellnessLimits.age),
  sex: z.enum(['female', 'male']),
  activity: z.enum(wellnessActivities),
  goal: z.enum(wellnessGoals),
  weightChangeKg: numberField(wellnessLimits.weightChangeKg).optional(),
}).strict();

export const wellnessTargetsSchema = z.object({
  kcal: z.number().int().positive(),
  protein: z.number().int().positive(),
  fat: z.number().int().positive(),
  carbs: z.number().int().positive(),
});

export type WellnessProfile = z.infer<typeof wellnessProfileSchema>;
export type WellnessTargets = z.infer<typeof wellnessTargetsSchema>;
export const wellnessDisclaimer = 'Расчёт — ориентир, не медицинская рекомендация';
export const wellnessMealsRequired = 'Для ЗОЖ-режима включите завтрак, обед и ужин.';
export const incompleteWellnessProfile = 'Заполните рост, вес, возраст, пол и активность в разделе питания.';

export function closeToWellnessMacros(actual: WellnessTargets, target: WellnessTargets) {
  return Math.abs(actual.protein - target.protein) <= target.protein * 0.15 &&
    Math.abs(actual.fat - target.fat) <= target.fat * 0.15 &&
    Math.abs(actual.carbs - target.carbs) <= target.carbs * 0.15;
}

export function calculateWellness(profile: WellnessProfile) {
  const { heightCm, weightKg, age, sex, activity, goal, weightChangeKg } = profile;
  if (goal !== 'maintain' && weightChangeKg === undefined)
    return { error: 'Укажите, на сколько килограммов хотите изменить вес.' };

  const delta = goal === 'maintain' ? 0 : weightChangeKg ?? 0;
  const targetWeight = Math.round((weightKg + (goal === 'lose' ? -delta : delta)) * 10) / 10;
  const heightSquared = (heightCm / 100) ** 2;
  if (weightKg / heightSquared < 18.5)
    return { error: 'При указанном весе автоматический расчёт недоступен. Можно продолжить в обычном режиме.' };
  if (targetWeight / heightSquared < 18.5 || targetWeight > wellnessLimits.weightKg.max)
    return { error: 'Укажите более близкий к текущему целевой вес.' };

  // Mifflin–St Jeor resting energy estimate (PMID 2305711).
  const restingKcal = 10 * weightKg + 6.25 * heightCm - 5 * age + (sex === 'male' ? 5 : -161);
  const maintenanceKcal = restingKcal * { low: 1.4, moderate: 1.6, high: 1.8 }[activity];
  // Fixed, modest adjustments avoid deriving a daily deficit from a desired weight or deadline.
  const adjustment = { lose: -300, maintain: 0, gain: 300 }[goal];
  const kcal = Math.round((maintenanceKcal + adjustment) / 25) * 25;
  if (kcal < (sex === 'male' ? 1500 : 1200))
    return { error: 'Автоматический расчёт дал слишком низкую калорийность. Выберите другую цель или обычный режим.' };

  // Keep the grams-per-kg estimate and energy shares within adult reference ranges.
  const protein = Math.round(Math.max(kcal * 0.1 / 4, Math.min(weightKg * 1.2, kcal * 0.25 / 4)));
  const fat = Math.round(kcal * 0.3 / 9);
  const carbs = Math.round((kcal - protein * 4 - fat * 9) / 4);
  return { targetWeight, targets: { kcal, protein, fat, carbs } };
}
