import type { Dish } from '../shared/types';

export function isHeartyDinner(dish: Dish) {
  return dish.meal === 'dinner' && dish.heartyDinner === true && dish.weight >= 200;
}

export function isLightDinner(dish: Dish) {
  return dish.meal === 'dinner' && !isHeartyDinner(dish) && dish.nutrition !== null && dish.nutrition.kcal <= 300;
}
