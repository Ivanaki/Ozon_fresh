import { z } from 'zod';
import { allergens, maxDailyKcal, meals } from './types';

export const shortOrderSchema = z.object({
  startDate: z.iso.date(),
  days: z.union([z.literal(2), z.literal(3)]),
});

export const dietSettingsSchema = z.object({
  shortOrder: shortOrderSchema.optional(),
  allergens: z
    .array(z.enum(allergens))
    .max(allergens.length)
    .transform((items) => [...new Set(items)])
    .nullable()
    .default(null),
  dailyKcal: z.number().int().min(1).max(maxDailyKcal).nullable().default(null),
  includedMeals: z.array(z.enum(meals))
    .max(meals.length)
    .transform((selected) => meals.filter((meal) => selected.includes(meal)))
    .default(() => [...meals]),
});
