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
  const choices: (DayChoice | undefined)[] = [];
  function compare(a: DayChoice, b: DayChoice) {
    return a.gap - b.gap || (search.heartyLunch ? b.lunchKcal - a.lunchKcal : 0) ||
      (search.savings ? a.price - b.price : b.price - a.price);
  }
  for (const [b, breakfast] of breakfasts.entries()) {
    for (const [l, lunch] of lunches.entries()) {
      const mealPrice = breakfast.price + lunch.price;
      const mealKcal = breakfast.kcal + lunch.kcal;
      for (const [d, dinner] of dinners.entries()) {
        const price = mealPrice + dinner.price;
        if (price > budget) continue;
        const kcal = mealKcal + dinner.kcal;
        const gap = target === null ? Math.max(0, automaticKcalGuide - kcal) : Math.abs(target - kcal);
        // Keep winners from different combinations so the model can vary the menu.
        const bucket = search.variedBreakfasts ? b : (b * 17 + l * 7 + d) % choicesPerSchedule;
        const current = choices[bucket];
        if (current) {
          const difference = gap - current.gap || (search.heartyLunch ? current.lunchKcal - lunch.kcal : 0) ||
            (search.savings ? price - current.price : current.price - price);
          if (difference >= 0) continue;
        }
        choices[bucket] = {
          ids: { breakfast: breakfast.ids, lunch: lunch.ids, dinner: dinner.ids },
          price, kcal, gap, lunchKcal: lunch.kcal,
        };
      }
    }
  }
  const ordered = choices.filter(choice => choice !== undefined).sort(compare);
  const bestGap = ordered[0]?.gap ?? 0;
  return ordered.filter(choice => choice.gap <= bestGap + 50).slice(0, choicesPerSchedule);
}

const selection = z.object({
  selected_days: z.array(z.number().int()).length(dayNames.length),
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
  const variedBreakfasts = schedule.regular.variedBreakfasts;
  const regularIds = regular.map((_, i) => i + 1);
  const exceptionIds = exception.map((_, i) => regular.length + i + 1);
  const allowedByDay = dayNames.map((_, i) => i === schedule.exception?.index ? exceptionIds : regularIds);
  const request = {
    system: 'Выбери подходящий рацион по пожеланиям пользователя. Сервер уже проверил состав, цену и калории вариантов. ' +
      'Верни в selected_days пять числовых ID для понедельника–пятницы по порядку. Для каждого дня используй только варианты из allowed_by_day. ' +
      'Сначала соблюдай пожелания и цель по калориям. При сопоставимых калориях выбирай стоимость ближе к бюджету, при просьбе экономить выбирай дешевле. ' +
      'При прочих равных с двумя блюдами на обед предпочитай суп и второе. ' +
      'Используй разные варианты, если это не ухудшает рацион. Для просьбы о разнообразных завтраках выбери хотя бы три разных. ' +
      'Поле comment — одно короткое предложение по-русски.',
    schema: {
      type: 'object',
      properties: {
        selected_days: {
          type: 'array', minItems: dayNames.length, maxItems: dayNames.length,
          items: { type: 'integer', enum: [...regularIds, ...exceptionIds] },
        },
        comment: { type: 'string' },
      },
      required: ['selected_days', 'comment'],
      additionalProperties: false,
    },
    user: {
      requested_budget: settings.budget,
      daily_kcal_target: settings.dailyKcal,
      wishes: settings.wishes,
      allowed_by_day: allowedByDay,
      day_options: choices.map((choice, i) => ({
        id: i + 1, price: choice.price, kcal: choice.kcal,
        ...(schedule.regular.heartyLunch && { lunch_kcal: choice.lunchKcal }),
        ...Object.fromEntries(meals.map(meal => [meal, choice.ids[meal].map(id => byId[id].name)])),
      })),
    },
  };

  function read(result: unknown) {
    const decoded = selection.parse(typeof result === 'string' ? JSON.parse(result) : result);
    const days = decoded.selected_days.map((id, i) => {
      if (!allowedByDay[i].includes(id)) throw new Error(`Выбран недопустимый вариант на день ${i + 1}.`);
      const { breakfast, lunch, dinner } = choices[id - 1].ids;
      return { day: i + 1, breakfast: [...breakfast], lunch: [...lunch], dinner: [...dinner] };
    });
    if (variedBreakfasts && new Set(days.map(day => day.breakfast.join())).size < 3)
      throw new Error('Нужно не менее трёх разных завтраков.');
    return { days, comment: decoded.comment };
  }
  return { request, read };
}
