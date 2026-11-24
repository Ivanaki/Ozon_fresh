import type { Dish } from '../shared/types';

export const lunchStyles = ['soup-and-main', 'soup', 'no-soup', 'any'] as const;
export type LunchStyle = (typeof lunchStyles)[number];

export function isSoup(dish: Dish) {
  return /(?:^|[\s-])суп(?=$|[\s-])|^(?:щи|борщ|солянка|рассольник|окрошка|харчо|рамен)(?:\s|$)/iu.test(dish.name);
}

export function isMain(dish: Dish) {
  return !isSoup(dish) && !/^(?:салат |картофель фри(?:\s|$)|картофельные дольки(?:\s|$))/iu.test(dish.name);
}

export function matchesLunchStyle(dishes: Dish[], style: LunchStyle) {
  switch (style) {
    case 'soup-and-main':
      return dishes.length === 2 && dishes.some(isSoup) && dishes.some(isMain);
    case 'soup':
      return dishes.length === 1 && dishes.every(isSoup);
    case 'no-soup':
      return dishes.every(dish => !isSoup(dish));
    case 'any':
      return true;
  }
}
