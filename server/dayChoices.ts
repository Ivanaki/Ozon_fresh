import { z } from 'zod';
import { dayNames, meals, money, type Dish, type Meal, type PlanDay, type Settings } from '../shared/types';
import { isHeartyDinner, isLightDinner } from './dinner';
import { isMain, isSoup, type LunchStyle } from './lunch';
import { automaticKcalGuide, type MealCounts } from './menuCompletion';

const mealByName = { завтрак: 'breakfast', обед: 'lunch', ужин: 'dinner' } as const;
const dayInSentence = ['понедельник', 'вторник', 'среду', 'четверг', 'пятницу'];
const singlePortions: MealCounts = { breakfast: 1, lunch: 1, dinner: 1 };
type Search = {
  portions: MealCounts;
  optionalSecondLunch?: boolean;
  lunchStyle?: LunchStyle;
  savings?: boolean;
  heartyLunch?: boolean;
  lightDinner?: boolean;
  vegetables?: Meal;
  categories?: Partial<Record<Meal, RegExp>>;
  requires?: Partial<Record<Meal, RegExp>>;
  forbidden?: RegExp;
};
type Schedule = { regular: Search; exception?: { index: number; search: Search } };

const standard: Search = {
  portions: { ...singlePortions, lunch: 2 },
  optionalSecondLunch: true,
  lunchStyle: 'soup-and-main',
};

function scheduleFor(settings: Settings): Schedule | undefined {
  const wishes = settings.wishes.toLowerCase().replaceAll('ё', 'е').replace(/\s+/g, ' ').replace(/[.!]+$/, '');
  if (!wishes) return { regular: standard };
  if (/^(?:каждый день )?(?:на обед (?:каждый день )?суп и (?:второе|горячее)|суп и (?:второе|горячее) на обед)(?: каждый день)?$/u.test(wishes))
    return { regular: { ...standard, optionalSecondLunch: false } };
  const single = wishes.match(/^(?:хочу )?по одному блюду (?:на каждый|за) прием(?: пищи)?(,? (?:(?:хочу|хочется) )?сэкономить)?$/u);
  if (single) return { regular: { portions: singlePortions, savings: Boolean(single[1]) } };
  if (/^(?:хочу )?по одному блюду на обед(?: каждый день)?$/u.test(wishes))
    return { regular: { portions: singlePortions } };

  const lightDinner = wishes.match(/^(?:хочу )?(?:каждый день )?(?:легкий ужин|легкие ужины|на ужин (?:что-нибудь |что-то )?легкое)(?: (?:каждый день|на каждый день|в (понедельник|вторник|среду|четверг|пятницу)))?$/u);
  if (lightDinner) {
    const search = { ...standard, lightDinner: true };
    return lightDinner[1]
      ? { regular: standard, exception: { index: dayInSentence.indexOf(lightDinner[1]), search } }
      : { regular: search };
  }

  const noSoup = wishes.match(/^(?:на обед )?без супа(?: (?:в (понедельник|вторник|среду|четверг|пятницу)|каждый день))?$/u);
  if (noSoup) {
    const search: Search = { portions: singlePortions, lunchStyle: 'no-soup' };
    return noSoup[1]
      ? { regular: standard, exception: { index: dayInSentence.indexOf(noSoup[1]), search } }
      : { regular: search };
  }

  const double = wishes.match(/^по одному блюду на (завтрак|обед|ужин) и (завтрак|обед|ужин),? по два(?: блюда)? на (завтрак|обед|ужин)$/u);
  if (double && new Set(double.slice(1)).size === meals.length) {
    const meal = mealByName[double[3] as keyof typeof mealByName];
    return { regular: meal === 'lunch'
      ? { ...standard, optionalSecondLunch: false }
      : { portions: { ...singlePortions, [meal]: 2 } } };
  }

  const dayPortion = wishes.match(/^(?:хочу )?(?:по )?два блюда на (завтрак|обед|ужин) в (понедельник|вторник|среду|четверг|пятницу)$/u);
  if (dayPortion) {
    const meal = mealByName[dayPortion[1] as keyof typeof mealByName];
    return {
      regular: standard,
      exception: {
        index: dayInSentence.indexOf(dayPortion[2]),
        search: { ...standard, portions: { ...standard.portions, [meal]: 2 }, optionalSecondLunch: meal !== 'lunch' },
      },
    };
  }

  const variedMeals = wishes.match(/^(?:хочу )?разнообразные завтраки(?:(?:,| и) (сытные обеды))?(?: и (ужины с овощами))?$/u);
  if (variedMeals) return { regular: {
    ...standard,
    heartyLunch: Boolean(variedMeals[1]),
    vegetables: variedMeals[2] ? 'dinner' : undefined,
  } };
  if (settings.exclusions.includes('мясо') && /^без мяса,? на обед (?:что-нибудь |блюдо )?с овощами$/u.test(wishes))
    return { regular: { ...standard, vegetables: 'lunch' } };

  // Use precomputed options when every part of the request is understood.
  const mealRequests = wishes.split(/ и (?=(?:хочу )?(?:кашу|салаты?) на )/u).map(part =>
    part.match(/^(?:хочу )?(кашу|салаты?) на (завтрак|обед|ужин)(?: каждый день)?$/u)
  );
  if (mealRequests.every(request => request !== null) && new Set(mealRequests.map(request => request[2])).size === mealRequests.length) {
    const categories = Object.fromEntries(mealRequests.map(request => [
      mealByName[request[2] as keyof typeof mealByName], request[1] === 'кашу' ? /каша/iu : /салат/iu,
    ]));
    return { regular: { ...standard, categories } };
  }

  const meatRequest = wishes.match(/^(?:никакой |без )(курицы и индейки|курицы|индейки)(?: ни в одном блюде)?\. (?:хочу )?(говядину|свинину) на (завтрак|обед|ужин)(?: каждый день)?(?:\. завтраки можно разные)?$/u);
  if (meatRequest) {
    const meal = mealByName[meatRequest[3] as keyof typeof mealByName];
    const forbidden = {
      курицы: /куриц|курин/iu,
      индейки: /индейк|индюш/iu,
      'курицы и индейки': /куриц|курин|индейк|индюш/iu,
    }[meatRequest[1]];
    const requires = { [meal]: meatRequest[2] === 'говядину' ? /говядин/iu : /свинин/iu };
    return { regular: { ...standard, requires, forbidden } };
  }
}

const hasVegetables = (dish: Dish) => [dish.name, ...(dish.ingredients ?? [])].some(value =>
  /овощ|морков|капуст|кабач|баклажан|томат|помидор|огур|св[её]кл|брокколи|сладк[ийого]+ перец/iu.test(value)
);
const matchesIngredient = (dish: Dish, pattern: RegExp) =>
  pattern.test(dish.name) || dish.ingredients?.some(value => pattern.test(value));

type Slot = { day: number; meal: Meal; options: Dish[] };

function slotsFor(groups: Record<Meal, Dish[]>, searches: Search[]): Slot[] {
  return searches.flatMap((search, day) => meals.flatMap(meal => {
    const category = search.categories?.[meal];
    const forbidden = search.forbidden;
    const required = search.requires?.[meal];
    const available = groups[meal].filter(dish => dish.nutrition !== null &&
      (!forbidden || !matchesIngredient(dish, forbidden))
    ).sort((a, b) => a.price - b.price);
    const eligible = available.filter(dish =>
      (!category || category.test(dish.name)) &&
      (meal !== 'dinner' || !search.lightDinner || isLightDinner(dish))
    );
    const matchesWishes = (dish: Dish) => (!required || matchesIngredient(dish, required)) &&
      (meal !== search.vegetables || hasVegetables(dish));
    const options = Array.from({ length: search.portions[meal] }, () => eligible);
    if (meal === 'lunch' && search.lunchStyle === 'soup-and-main') {
      return [
        { day, meal, options: available.filter(isSoup) },
        { day, meal, options: eligible.filter(dish => (category ? !isSoup(dish) : isMain(dish)) && matchesWishes(dish)) },
      ];
    }
    if (meal === 'lunch' && search.lunchStyle === 'no-soup') options[0] = eligible.filter(dish => !isSoup(dish));
    options[0] = options[0].filter(matchesWishes);
    return options.map(options => ({ day, meal, options }));
  }));
}

function cheapestAssignment(slots: Slot[], shift = 0): Dish[] | undefined {
  const order = slots.map((_, i) => i).sort((a, b) =>
    slots[a].options.length - slots[b].options.length ||
    (slots[a].day + shift) % dayNames.length - (slots[b].day + shift) % dayNames.length
  );
  const chosen: Dish[] = [];
  const used = new Set<string>();
  // For supported wishes the restricted pools are disjoint or subsets of the
  // unrestricted pool. Assign the restricted slots before the others.
  for (const i of order) {
    const dish = slots[i].options.find(dish => !used.has(dish.id));
    if (!dish) return;
    chosen[i] = dish;
    used.add(dish.id);
  }
  return chosen;
}

export function minimumDistinctWeek(groups: Record<Meal, Dish[]>, portions: MealCounts) {
  return meals.reduce((sum, meal) => {
    const count = dayNames.length * portions[meal];
    const dishes = groups[meal].filter(dish => dish.nutrition !== null)
      .sort((a, b) => a.price - b.price).slice(0, count);
    return dishes.length === count
      ? sum + dishes.reduce((price, dish) => price + dish.price, 0)
      : Infinity;
  }, 0);
}

type Score = { gap: number; price: number; lunchKcal: number; heartyDinners: number };

function compare(a: Score, b: Score, search: Search) {
  return a.gap - b.gap ||
    (search.heartyLunch ? b.lunchKcal - a.lunchKcal : 0) ||
    (search.savings ? 0 : b.heartyDinners - a.heartyDinners) ||
    (search.savings ? a.price - b.price : b.price - a.price);
}

const calories = (dish: Dish) => dish.nutrition?.kcal ?? 0;

function weekDays(slots: Slot[], dishes: Dish[]) {
  const days: PlanDay[] = dayNames.map((_, i) => ({ day: i + 1, breakfast: [], lunch: [], dinner: [] }));
  for (const [i, slot] of slots.entries()) days[slot.day][slot.meal].push(dishes[i].id);
  return days;
}

function improveWeek(slots: Slot[], chosen: Dish[], settings: Settings, search: Search) {
  const byDay = dayNames.map(() => 0);
  for (const [i, slot] of slots.entries()) byDay[slot.day] += calories(chosen[i]);
  const target = settings.dailyKcal;
  const penalty = (kcal: number) => (target === null ? Math.max(0, automaticKcalGuide - kcal) : target - kcal) ** 2;
  const used = new Set(chosen.map(dish => dish.id));
  let score: Score = {
    gap: byDay.reduce((sum, kcal) => sum + penalty(kcal), 0),
    price: chosen.reduce((sum, dish) => sum + dish.price, 0),
    lunchKcal: slots.reduce((sum, slot, i) => slot.meal === 'lunch' ? sum + calories(chosen[i]) : sum, 0),
    heartyDinners: chosen.filter(isHeartyDinner).length,
  };
  for (let iteration = 0; iteration < 24; iteration++) {
    let best: { score: Score; index: number; dish: Dish; swapWith?: number } | undefined;
    for (const [i, slot] of slots.entries()) {
      const current = chosen[i];
      const kcal = byDay[slot.day];
      for (const dish of slot.options) {
        if (used.has(dish.id)) continue;
        const price = score.price + dish.price - current.price;
        if (price > settings.budget) continue;
        const delta = calories(dish) - calories(current);
        const next = {
          price,
          gap: score.gap - penalty(kcal) + penalty(kcal + delta),
          lunchKcal: score.lunchKcal + (slot.meal === 'lunch' ? delta : 0),
          heartyDinners: score.heartyDinners + Number(isHeartyDinner(dish)) - Number(isHeartyDinner(current)),
        };
        if (compare(next, best?.score ?? score, search) < 0) best = { score: next, index: i, dish };
      }
      for (let j = i + 1; j < slots.length; j++) {
        const other = slots[j];
        const dish = chosen[j];
        if (slot.meal !== other.meal || slot.day === other.day ||
            !slot.options.includes(dish) || !other.options.includes(current)) continue;
        const otherKcal = byDay[other.day];
        const delta = calories(dish) - calories(current);
        const next = { ...score, gap: score.gap - penalty(kcal) - penalty(otherKcal) + penalty(kcal + delta) + penalty(otherKcal - delta) };
        if (compare(next, best?.score ?? score, search) < 0) best = { score: next, index: i, dish, swapWith: j };
      }
    }
    if (!best) break;
    const current = chosen[best.index];
    const delta = calories(best.dish) - calories(current);
    byDay[slots[best.index].day] += delta;
    chosen[best.index] = best.dish;
    if (best.swapWith !== undefined) {
      byDay[slots[best.swapWith].day] -= delta;
      chosen[best.swapWith] = current;
    } else {
      used.delete(current.id);
      used.add(best.dish.id);
    }
    score = best.score;
  }
  const names = dayNames.map((): Record<Meal, string[]> => ({ breakfast: [], lunch: [], dinner: [] }));
  for (const [i, slot] of slots.entries()) names[slot.day][slot.meal].push(chosen[i].name);
  return { days: weekDays(slots, chosen), names, calories: byDay, score, count: chosen.length };
}

const selection = z.object({
  selected_week: z.number().int(),
  comment: z.string().max(500),
}).strict();

function weekVariants(groups: Record<Meal, Dish[]>, settings: Settings, schedule: Schedule) {
  const searches = dayNames.map((_, i) => i === schedule.exception?.index ? schedule.exception.search : schedule.regular);
  const cost = (dishes: Dish[] | undefined) => dishes?.reduce((sum, dish) => sum + dish.price, 0) ?? Infinity;
  const optional = searches.map((search, i) => search.optionalSecondLunch && search.portions.lunch === 2 ? i : -1)
    .filter(i => i >= 0).reverse();
  let variants: ReturnType<typeof improveWeek>[] = [];
  let baseline: PlanDay[] | undefined;
  let minimum = Infinity;
  const tolerance = Math.max(50, (settings.dailyKcal ?? 0) * 0.05);
  for (const day of [...optional, -1]) {
    const slots = slotsFor(groups, searches);
    const seed = cheapestAssignment(slots);
    minimum = Math.min(minimum, cost(seed));
    if (seed && cost(seed) <= settings.budget) {
      let choiceSlots = slots;
      let choiceSeed = seed;
      if (settings.dailyKcal === null && !schedule.regular.savings) {
        // Keep the affordable meal counts and reserve one main dish on each eligible evening.
        const preferred = slots.map((slot, index) => {
          if (slot.meal !== 'dinner' || slots[index - 1]?.meal === 'dinner' || searches[slot.day].lightDinner) return slot;
          const options = slot.options.filter(isHeartyDinner);
          return options.length ? { ...slot, options } : slot;
        });
        const preferredSeed = cheapestAssignment(preferred);
        if (preferredSeed && cost(preferredSeed) <= settings.budget) {
          choiceSlots = preferred;
          choiceSeed = preferredSeed;
        }
      }
      const options = [choiceSeed, cheapestAssignment(choiceSlots, 1), cheapestAssignment(choiceSlots, 3)]
        .filter((variant): variant is Dish[] => variant !== undefined && cost(variant) <= settings.budget)
        .map(variant => improveWeek(choiceSlots, [...variant], settings, schedule.regular))
        .sort((a, b) => compare(a.score, b.score, schedule.regular));
      const target = settings.dailyKcal;
      const withinTarget = options.filter(option => target === null || option.calories.every(kcal => Math.abs(kcal - target) <= tolerance));
      if (withinTarget.length || !variants.length || options[0].score.gap < variants[0].score.gap) {
        variants = withinTarget.length ? withinTarget : options;
        baseline = weekDays(slots, seed);
      }
      if (withinTarget.length) break;
    }
    // Explicit portions are never removed. Try fewer optional second lunches
    // when the full schedule costs too much or misses an explicit calorie goal.
    if (day === -1) break;
    const search = searches[day];
    searches[day] = { ...search, portions: { ...search.portions, lunch: 1 }, lunchStyle: 'any' };
  }
  return { variants, minimum, baseline };
}

export function defaultWeek(groups: Record<Meal, Dish[]>, settings: Settings) {
  return weekVariants(groups, settings, { regular: standard }).baseline;
}

export function prepareWeekChoices(groups: Record<Meal, Dish[]>, settings: Settings) {
  const schedule = scheduleFor(settings);
  if (!schedule) return;
  const { variants, minimum } = weekVariants(groups, settings, schedule);
  if (!variants.length) {
    const error = Number.isFinite(minimum)
      ? `Меню без повторов с этими условиями стоит от ${money(minimum)}. Увеличьте бюджет или измените пожелания.`
      : 'В каталоге недостаточно разных блюд на пять дней с этими условиями. Измените пожелания или исключения.';
    return { error };
  }
  const weeks = [...new Map(variants.map(week => [JSON.stringify(week.days), week])).values()];
  const request = {
    system: 'Выбери один готовый рацион на пять дней. В каждом варианте все блюда за неделю разные. ' +
      'Верни числовой ID из weeks в поле selected_week и короткий comment по-русски. ' +
      'Учитывай пожелания и близость каждого дня к цели по калориям. При сопоставимых калориях предпочитай больше полноценных ужинов и цену ближе к бюджету, при просьбе экономить выбирай дешевле.',
    schema: {
      type: 'object',
      properties: {
        selected_week: { type: 'integer', enum: weeks.map((_, i) => i + 1) },
        comment: { type: 'string' },
      },
      required: ['selected_week', 'comment'],
      additionalProperties: false,
    },
    user: {
      requested_budget: settings.budget,
      daily_kcal_target: settings.dailyKcal,
      wishes: settings.wishes,
      weeks: weeks.map((week, i) => ({
        id: i + 1, price: week.score.price, distinct_dishes: week.count, hearty_dinners: week.score.heartyDinners,
        days: week.names.map((day, d) => ({ ...day, kcal: week.calories[d] })),
      })),
    },
  };

  function read(result: unknown) {
    const decoded = selection.parse(typeof result === 'string' ? JSON.parse(result) : result);
    const week = weeks[decoded.selected_week - 1];
    if (!week) throw new Error('Выбран недопустимый вариант недели.');
    return { days: week.days, comment: decoded.comment };
  }
  return { request, read };
}
