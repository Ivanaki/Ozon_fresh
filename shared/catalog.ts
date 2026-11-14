import data from './catalog.json';
import type { Dish } from './types';
export const catalog = data as Dish[];
export const byId: Record<string, Dish> = Object.fromEntries(catalog.map((d) => [d.id, d]));
export const catalogVersion = '2026-11-demo-1';
