import { z } from 'zod';
import { allergens, maxDailyKcal } from './types';

export const dietSettingsSchema = z.object({
  allergens: z
    .array(z.enum(allergens))
    .max(allergens.length)
    .transform((items) => [...new Set(items)])
    .nullable()
    .default(null),
  dailyKcal: z.number().int().min(1).max(maxDailyKcal).nullable().default(null),
});
