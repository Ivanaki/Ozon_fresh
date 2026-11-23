import { z } from 'zod';
import { byId } from '../shared/catalog';
import { dayNames, meals, type Dish, type Meal, type PlanDay, type Settings } from '../shared/types';
import { automaticKcalGuide, type MealCounts } from './menuCompletion';

const mealByName = { завтрак: 'breakfast', обед: 'lunch', ужин: 'dinner' } as const;
const dayInSentence = ['понедельник', 'вторник', 'среду', 'четверг', 'пятницу'];
const singlePortions: MealCounts = { breakfast: 1, lunch: 1, dinner: 1 };
type Search = {
  portions: MealCounts;
  soup?: boolean;
  savings?: boolean;
  variedBreakfasts?: boolean;
  heartyLunch?: boolean;
  vegetables?: boolean;
  categories?: Partial<Record<Meal, RegExp>>;
  requires?: Partial<Record<Meal, RegExp>>;
  forbidden?: RegExp;
};
type Schedule = { regular: Search; exception?: { index: number; search: Search } };

function scheduleFor(settings: Settings, defaults: MealCounts): Schedule | undefined {
  const wishes = settings.wishes.toLowerCase().replaceAll('ё', 'е').replace(/\s+/g, ' ').replace(/[.!]+$/, '');
  if (!wishes) return { regular: { portions: defaults } };
  if (/^(?:каждый день )?на обед (?:каждый день )?суп и (?:второе|горячее)(?: каждый день)?$/u.test(wishes))
    return { regular: { portions: { ...defaults, lunch: 2 }, soup: true } };
  const single = wishes.match(/^(?:хочу )?по одному блюду (?:на каждый|за) прием(?: пищи)?(,? (?:(?:хочу|хочется) )?сэкономить)?$/u);
  if (single) return { regular: { portions: singlePortions, savings: Boolean(single[1]) } };

  const double = wishes.match(/^по одному блюду на (завтрак|обед|ужин) и (завтрак|обед|ужин),? по два(?: блюда)? на (завтрак|обед|ужин)$/u);
  if (double && new Set(double.slice(1)).size === meals.length) {
    const meal = mealByName[double[3] as keyof typeof mealByName];
    return { regular: { portions: { ...singlePortions, [meal]: 2 } } };
  }

  const dayPortion = wishes.match(/^(?:хочу )?(?:по )?два блюда на (завтрак|обед|ужин) в (понедельник|вторник|среду|четверг|пятницу)$/u);
  if (dayPortion) {
    const meal = mealByName[dayPortion[1] as keyof typeof mealByName];
    return {
      regular: { portions: defaults },
      exception: { index: dayInSentence.indexOf(dayPortion[2]), search: { portions: { ...defaults, [meal]: 2 } } },
    };
  }

  if (/^(?:хочу )?разнообразные завтраки(?: и сытные обеды)?$/u.test(wishes))
    return { regular: { portions: defaults, variedBreakfasts: true, heartyLunch: wishes.includes('сытные обеды') } };
  if (settings.exclusions.includes('мясо') && /^без мяса,? на обед (?:что-нибудь |блюдо )?с овощами$/u.test(wishes))
    return { regular: { portions: defaults, vegetables: true } };

  // Use precomputed options when every part of the request is understood.
  const mealRequests = wishes.split(/ и (?=(?:хочу )?(?:кашу|салаты?) на )/u).map(part =>
    part.match(/^(?:хочу )?(кашу|салаты?) на (завтрак|обед|ужин)(?: каждый день)?$/u)
  );
  if (mealRequests.every(request => request !== null) && new Set(mealRequests.map(request => request[2])).size === mealRequests.length) {
    const categories = Object.fromEntries(mealRequests.map(request => [
      mealByName[request[2] as keyof typeof mealByName], request[1] === 'кашу' ? /каша/iu : /салат/iu,
    ]));
    return { regular: { portions: defaults, categories } };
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
    return { regular: { portions: defaults, requires, forbidden } };
  }
}

const isSoup = (dish: Dish) => /суп|^щи |борщ|солянка|рассольник|окрошка|харчо/iu.test(dish.name);
const hasVegetables = (dish: Dish) => [dish.name, ...(dish.ingredients ?? [])].some(value =>
  /овощ|морков|капуст|кабач|баклажан|томат|помидор|огур|св[её]кл|брокколи|сладк[ийого]+ перец/iu.test(value)
);
const matchesIngredient = (dish: Dish, pattern: RegExp) =>
  pattern.test(dish.name) || dish.ingredients?.some(value => pattern.test(value));

type DishesForMeal = { ids: string[]; price: number; kcal: number };

function mealOptions(dishes: Dish[], meal: Meal, search: Search): DishesForMeal[] {
  const category = search.categories?.[meal];
  const required = search.requires?.[meal];
  const { forbidden } = search;
  const available = dishes.filter(dish => dish.nutrition !== null &&
    (!category || category.test(dish.name)) && (!forbidden || !matchesIngredient(dish, forbidden))
  );
  const options = search.portions[meal] === 1
    ? available.map(dish => [dish])
    : available.flatMap((first, index) => available.slice(index + 1).map(second => [first, second]));
  return options.filter(items =>
    (meal !== 'lunch' || !search.soup || items.filter(isSoup).length === 1) &&
    (meal !== 'lunch' || !search.vegetables || items.some(hasVegetables)) &&
    (!required || items.some(dish => matchesIngredient(dish, required)))
  ).map(items => ({
    ids: items.map(dish => dish.id),
    price: items.reduce((sum, dish) => sum + dish.price, 0),
    kcal: items.reduce((sum, dish) => sum + dish.nutrition!.kcal, 0),
  }));
}

type DayChoice = {
  ids: Omit<PlanDay, 'day'>;
  price: number;
  kcal: number;
  lunchKcal: number;
  gap: number;
};
const choicesPerSchedule = 10;

function chooseDays(groups: Record<Meal, Dish[]>, settings: Settings, search: Search): DayChoice[] {
  const budget = Math.floor(settings.budget / dayNames.length);
  const target = settings.dailyKcal;
  const [breakfasts, lunches, dinners] = meals.map(meal => mealOptions(groups[meal], meal, search));
  if (!breakfasts.length || !lunches.length || !dinners.length) return [];
  const choices: (DayChoice | undefined)[] = [];
  function scan(limit: number, visit: (b: number, l: number, d: number, price: number, kcal: number, gap: number) => void) {
    for (let b = 0; b < breakfasts.length; b++) {
      for (let l = 0; l < lunches.length; l++) {
        const mealPrice = breakfasts[b].price + lunches[l].price;
        const mealKcal = breakfasts[b].kcal + lunches[l].kcal;
        for (let d = 0; d < dinners.length; d++) {
          const price = mealPrice + dinners[d].price;
          if (price > limit) continue;
          const kcal = mealKcal + dinners[d].kcal;
          const gap = target === null ? Math.max(0, automaticKcalGuide - kcal) : Math.abs(target - kcal);
          visit(b, l, d, price, kcal, gap);
        }
      }
    }
  }
  function day(b: number, l: number, d: number, price: number, kcal: number, gap: number): DayChoice {
    return {
      ids: { breakfast: breakfasts[b].ids, lunch: lunches[l].ids, dinner: dinners[d].ids },
      price, kcal, gap, lunchKcal: lunches[l].kcal,
    };
  }
  function compare(a: DayChoice, b: DayChoice) {
    return a.gap - b.gap || (search.heartyLunch ? b.lunchKcal - a.lunchKcal : 0) ||
      (search.savings ? a.price - b.price : b.price - a.price);
  }
  scan(budget, (b, l, d, price, kcal, gap) => {
    const bucket = search.variedBreakfasts ? b : (b * 17 + l * 7 + d) % choicesPerSchedule;
    const current = choices[bucket];
    if (current) {
      const difference = gap - current.gap || (search.heartyLunch ? current.lunchKcal - lunches[l].kcal : 0) ||
        (search.savings ? price - current.price : current.price - price);
      if (difference >= 0) return;
    }
    choices[bucket] = day(b, l, d, price, kcal, gap);
  });
  const ordered = choices.filter(choice => choice !== undefined).sort(compare);
  if (!ordered.length) return [];
  const maxGap = ordered[0].gap + 50;
  const nearest = ordered.filter(choice => choice.gap <= maxGap).slice(0, choicesPerSchedule);
  const cheapestDay = [breakfasts, lunches, dinners]
    .reduce((sum, options) => sum + Math.min(...options.map(option => option.price)), 0);
  const limit = Math.max(budget, settings.budget - (dayNames.length - 1) * cheapestDay);
  const affordable: (DayChoice | undefined)[][] = [[], [], []];
  scan(limit, (b, l, d, price, kcal, gap) => {
    if (gap > maxGap) return;
    const indices = [b, l, d];
    let candidate: DayChoice | undefined;
    for (let meal = 0; meal < meals.length; meal++) {
      const index = indices[meal];
      const current = affordable[meal][index];
      if (!current || price < current.price || (price === current.price && gap < current.gap)) {
        affordable[meal][index] = candidate ??= day(b, l, d, price, kcal, gap);
      }
    }
  });
  const alternatives = affordable.flatMap(options => options.filter(option => option !== undefined)
    .sort((a, b) => a.price - b.price || compare(a, b)).slice(0, 8));
  return [...new Map([...nearest, ...alternatives].map(choice =>
    [meals.map(meal => choice.ids[meal].join(',')).join('|'), choice]
  )).values()];
}

type WeekChoice = {
  dayIds: number[];
  dishes: Set<string>;
  breakfasts: Set<string>;
  price: number;
  gap: number;
  differentDays: number;
  variedMeals: Set<Meal>;
};

function chooseWeeks(choices: DayChoice[], idsByDay: number[][], budget: number, search: Search) {
  function compare(a: WeekChoice, b: WeekChoice) {
    return (search.variedBreakfasts ? Math.min(3, b.breakfasts.size) - Math.min(3, a.breakfasts.size) : 0) ||
      (search.savings ? a.gap - b.gap || a.price - b.price : 0) ||
      b.variedMeals.size - a.variedMeals.size || b.dishes.size - a.dishes.size ||
      b.differentDays - a.differentDays || a.gap - b.gap || b.price - a.price;
  }
  const dishesByChoice = choices.map(choice => meals.flatMap(meal => choice.ids[meal]));
  const mealKeys = choices.map(choice => meals.map(meal => choice.ids[meal].join(',')));
  let weeks: WeekChoice[] = [{
    dayIds: [], dishes: new Set(), breakfasts: new Set(), variedMeals: new Set(), price: 0, gap: 0, differentDays: 0,
  }];
  const minimum = idsByDay.map(ids => Math.min(...ids.map(id => choices[id].price)));
  for (const [dayIndex, ids] of idsByDay.entries()) {
    const remaining = minimum.slice(dayIndex + 1).reduce((sum, price) => sum + price, 0);
    const options = new Map<string, WeekChoice>();
    for (const week of weeks) {
      for (const id of ids) {
        const choice = choices[id];
        const price = week.price + choice.price;
        if (price + remaining > budget) continue;
        const dayIds = [...week.dayIds, id];
        const key = [...dayIds].sort((a, b) => a - b).join(',');
        if (options.has(key)) continue;
        const first = mealKeys[dayIds[0]];
        options.set(key, {
          dayIds,
          price,
          gap: week.gap + choice.gap ** 2,
          dishes: new Set([...week.dishes, ...dishesByChoice[id]]),
          breakfasts: new Set([...week.breakfasts, mealKeys[id][0]]),
          variedMeals: new Set([...week.variedMeals, ...meals.filter((_, i) => first[i] !== mealKeys[id][i])]),
          differentDays: week.differentDays + Number(!week.dayIds.includes(id)),
        });
      }
    }
    // Keep a bounded set of promising partial weeks; every one can fit the remaining days.
    weeks = [...options.values()].sort(compare).slice(0, 64);
  }
  const best = weeks[0];
  if (!best || (search.variedBreakfasts && best.breakfasts.size < 3)) return [];
  return weeks.filter(week =>
    week.variedMeals.size === best.variedMeals.size &&
    week.dishes.size === best.dishes.size &&
    week.differentDays === best.differentDays &&
    (!search.variedBreakfasts || week.breakfasts.size >= 3) &&
    (!search.savings || (week.price === best.price && week.gap === best.gap))
  ).slice(0, 4);
}

const selection = z.object({
  selected_week: z.number().int(),
  comment: z.string().max(500),
}).strict();

export function prepareDayChoices(groups: Record<Meal, Dish[]>, settings: Settings, defaults: MealCounts) {
  const schedule = scheduleFor(settings, defaults);
  if (!schedule) return;
  const regular = chooseDays(groups, settings, schedule.regular);
  if (!regular.length && defaults.lunch === 2 && (schedule.regular.categories || schedule.regular.requires)) {
    regular.push(...chooseDays(groups, settings, { ...schedule.regular, portions: { ...defaults, lunch: 1 } }));
  }
  const exception = schedule.exception ? chooseDays(groups, settings, schedule.exception.search) : [];
  if (!regular.length || (schedule.exception && !exception.length)) return;
  if (schedule.regular.variedBreakfasts && regular.length < 3) return;

  const choices = [...regular, ...exception];
  const regularIds = regular.map((_, i) => i);
  const exceptionIds = exception.map((_, i) => regular.length + i);
  const allowedByDay = dayNames.map((_, i) => i === schedule.exception?.index ? exceptionIds : regularIds);
  const weeks = chooseWeeks(choices, allowedByDay, settings.budget, schedule.regular);
  if (!weeks.length) return;
  const usedDayIds = [...new Set(weeks.flatMap(week => week.dayIds))];
  const request = {
    system: 'Выбери подходящий рацион по пожеланиям пользователя. Сервер уже проверил состав, цену и калории вариантов. ' +
      'Верни в selected_week числовой ID одной полной недели из weeks. day_ids идут с понедельника по пятницу. ' +
      'Сначала соблюдай пожелания и цель по калориям. При сопоставимых калориях выбирай стоимость ближе к бюджету, при просьбе экономить выбирай дешевле. ' +
      'При прочих равных с двумя блюдами на обед предпочитай суп и второе. ' +
      'Поле comment — одно короткое предложение по-русски.',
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
        id: i + 1, price: week.price, distinct_dishes: week.dishes.size, day_ids: week.dayIds,
      })),
      day_options: usedDayIds.map(id => {
        const choice = choices[id];
        return {
          id, price: choice.price, kcal: choice.kcal,
          ...(schedule.regular.heartyLunch && { lunch_kcal: choice.lunchKcal }),
          ...Object.fromEntries(meals.map(meal => [meal, choice.ids[meal].map(id => byId[id].name)])),
        };
      }),
    },
  };

  function read(result: unknown) {
    const decoded = selection.parse(typeof result === 'string' ? JSON.parse(result) : result);
    const week = weeks[decoded.selected_week - 1];
    if (!week) throw new Error('Выбран недопустимый вариант недели.');
    const days = week.dayIds.map((id, i) => {
      const { breakfast, lunch, dinner } = choices[id].ids;
      return { day: i + 1, breakfast: [...breakfast], lunch: [...lunch], dinner: [...dinner] };
    });
    return { days, comment: decoded.comment };
  }
  return { request, read };
}
