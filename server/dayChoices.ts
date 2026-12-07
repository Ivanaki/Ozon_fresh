import { z } from 'zod';
import { dailyCalorieRange } from '../shared/calorieRange';
import { getIncludedMeals, meals, money, rationDays, rationPriceMinimum, type Dish, type Meal, type PlanDay, type Settings } from '../shared/types';
import { rationDayNames, rationWeekdays } from '../shared/rationDates';
import { budgetDistance, budgetInstructions, budgetNote, budgetTarget, compareBudgetPrices } from './budgetTarget';
import { isHeartyDinner, isLightDinner } from './dinner';
import { isMain, isSoup, type LunchStyle } from './lunch';
import { automaticKcalGuide, caloriePenalty, type MealCounts } from './menuCompletion';
import type { WellnessTargets } from '../shared/wellness';
import { wellnessGap } from './wellnessScore';

const mealByName = { завтрак: 'breakfast', обед: 'lunch', ужин: 'dinner' } as const;
const dayInSentence = ['понедельник', 'вторник', 'среду', 'четверг', 'пятницу', 'субботу', 'воскресенье'];
const singlePortions: MealCounts = { breakfast: 1, lunch: 1, dinner: 1 };
type Search = {
  portions: MealCounts;
  fixedPortions?: readonly Meal[];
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
  const includedDays = rationWeekdays(settings).map(index => dayInSentence[index]);
  const wishes = settings.wishes.toLowerCase().replaceAll('ё', 'е').replace(/\s+/g, ' ').replace(/[.!]+$/, '');
  if (!wishes) return { regular: standard };
  if (/^(?:(?:хочу|хочется) )?сэкономить$/u.test(wishes)) return { regular: { ...standard, savings: true } };
  if (/^(?:каждый день )?(?:на обед (?:каждый день )?суп и (?:второе|горячее)|суп и (?:второе|горячее) на обед)(?: каждый день)?$/u.test(wishes))
    return { regular: { ...standard, optionalSecondLunch: false, fixedPortions: ['lunch'] } };
  const single = wishes.match(/^(?:хочу )?по одному блюду (?:на каждый|за) прием(?: пищи)?(,? (?:(?:хочу|хочется) )?сэкономить)?$/u);
  if (single) return { regular: { portions: singlePortions, fixedPortions: meals, savings: Boolean(single[1]) } };
  const oneMeal = wishes.match(/^(?:хочу )?(?:(?:ровно|только) )?(?:по одному блюду|одно блюдо) на (завтрак|обед|ужин)(?: каждый день)?$/u);
  if (oneMeal) {
    const meal = mealByName[oneMeal[1] as keyof typeof mealByName];
    return { regular: {
      ...(meal === 'lunch' ? { portions: singlePortions } : standard),
      fixedPortions: [meal],
    } };
  }

  const lightDinner = wishes.match(/^(?:хочу )?(?:каждый день )?(?:легкий ужин|легкие ужины|на ужин (?:что-нибудь |что-то )?легкое)(?: (?:каждый день|на каждый день|в (понедельник|вторник|среду|четверг|пятницу|субботу|воскресенье)))?$/u);
  if (lightDinner) {
    const search = { ...standard, lightDinner: true };
    return lightDinner[1]
      ? { regular: standard, exception: { index: includedDays.indexOf(lightDinner[1]), search } }
      : { regular: search };
  }

  const noSoup = wishes.match(/^(?:на обед )?без супа(?: (?:в (понедельник|вторник|среду|четверг|пятницу|субботу|воскресенье)|каждый день))?$/u);
  if (noSoup) {
    const search: Search = { portions: singlePortions, fixedPortions: ['lunch'], lunchStyle: 'no-soup' };
    return noSoup[1]
      ? { regular: standard, exception: { index: includedDays.indexOf(noSoup[1]), search } }
      : { regular: search };
  }

  const double = wishes.match(/^по одному блюду на (завтрак|обед|ужин) и (завтрак|обед|ужин),? по два(?: блюда)? на (завтрак|обед|ужин)$/u);
  if (double && new Set(double.slice(1)).size === meals.length) {
    const meal = mealByName[double[3] as keyof typeof mealByName];
    return { regular: meal === 'lunch'
      ? { ...standard, optionalSecondLunch: false, fixedPortions: meals }
      : { portions: { ...singlePortions, [meal]: 2 }, fixedPortions: meals } };
  }

  const dayPortion = wishes.match(/^(?:хочу )?(?:по )?два блюда на (завтрак|обед|ужин) в (понедельник|вторник|среду|четверг|пятницу|субботу|воскресенье)$/u);
  if (dayPortion) {
    const meal = mealByName[dayPortion[1] as keyof typeof mealByName];
    return {
      regular: { ...standard, fixedPortions: [meal] },
      exception: {
        index: includedDays.indexOf(dayPortion[2]),
        search: { ...standard, portions: { ...standard.portions, [meal]: 2 }, optionalSecondLunch: meal !== 'lunch', fixedPortions: [meal] },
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
  const mealRequests = wishes.split(/ и (?=(?:хочу )?(?:каш[ау]|салаты?) на )/u).map(part =>
    part.match(/^(?:хочу )?(каш[ау]|салаты?) на (завтрак|обед|ужин)(?: каждый день)?$/u)
  );
  if (mealRequests.every(request => request !== null) && new Set(mealRequests.map(request => request[2])).size === mealRequests.length) {
    const categories = Object.fromEntries(mealRequests.map(request => [
      mealByName[request[2] as keyof typeof mealByName], request[1].startsWith('каш') ? /каша/iu : /салат/iu,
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

type Slot = { day: number; meal: Meal; options: Dish[]; extra?: true };

// An extra dish accompanies the main course of the meal.
const complements: Record<Meal, RegExp> = {
  breakfast: /^(?:йогурт|греческий йогурт|смузи|хумус|салат)/iu,
  lunch: /^(?:салат|картофель (?:фри|дольки))/iu,
  dinner: /^(?:салат|свекольный салат|винегрет|капуста|брокколи|спаржа|рулетики из баклажанов|рататуй)/iu,
};
export const isMealComplement = (dish: Dish) => !isHeartyDinner(dish) && complements[dish.meal].test(dish.name);

function slotsFor(groups: Record<Meal, Dish[]>, searches: Search[], extras: Meal[][], included: readonly Meal[]): Slot[] {
  const slots: Slot[] = searches.flatMap((search, day) => included.flatMap(meal => {
    const category = search.categories?.[meal];
    const forbidden = search.forbidden;
    const required = search.requires?.[meal];
    const available = groups[meal].filter(dish => dish.nutrition !== null &&
      (!forbidden || !matchesIngredient(dish, forbidden))
    ).sort((a, b) => a.price - b.price);
    const eligible = available.filter(dish =>
      (!category || category.test(dish.name)) &&
      (meal !== 'dinner' || !search.lightDinner || isLightDinner(dish)) &&
      (!extras[day].includes(meal) || !isMealComplement(dish))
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
  for (const [day, extraMeals] of extras.entries()) {
    for (const meal of extraMeals) slots.push({
      day, meal, extra: true, options: groups[meal].filter(dish => dish.nutrition && isMealComplement(dish))
        .sort((a, b) => a.price - b.price),
    });
  }
  return slots;
}

function cheapestAssignment(slots: Slot[], shift = 0, days = 5): Dish[] | undefined {
  const order = slots.map((_, i) => i).sort((a, b) =>
    slots[a].options.length - slots[b].options.length ||
    (slots[a].day + shift) % days - (slots[b].day + shift) % days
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

type Edge = { to: number; capacity: number; price: number; reverse: number };

// Find the cheapest complete assignment for a given limit on previously used dishes.
function assignmentWithRepeatLimit(slots: Slot[], previous: ReadonlySet<string>, limit: number) {
  const dishes = [...new Set(slots.flatMap(slot => slot.options))];
  const indexByDish = new Map(dishes.map((dish, index) => [dish.id, slots.length + index]));
  const repeated = slots.length + dishes.length;
  const source = repeated + 1;
  const sink = repeated + 2;
  const graph: Edge[][] = Array.from({ length: sink + 1 }, () => []);
  function connect(from: number, to: number, capacity: number, price = 0) {
    const edge = { to, capacity, price, reverse: graph[to].length };
    graph[to].push({ to: from, capacity: 0, price: -price, reverse: graph[from].length });
    graph[from].push(edge);
    return edge;
  }
  connect(repeated, sink, limit);
  for (const [index, dish] of dishes.entries()) {
    connect(slots.length + index, previous.has(dish.id) ? repeated : sink, 1, dish.price);
  }
  const options = slots.map((slot, index) => {
    connect(source, index, 1);
    return slot.options.map(dish => ({ dish, edge: connect(index, indexByDish.get(dish.id)!, 1) }));
  });
  for (const _ of slots) {
    const prices = Array<number>(graph.length).fill(Infinity);
    const parent: ({ from: number; edge: Edge } | undefined)[] = [];
    const queued = new Set([source]);
    const queue = [source];
    prices[source] = 0;
    for (let i = 0; i < queue.length; i++) {
      const from = queue[i];
      queued.delete(from);
      for (const edge of graph[from]) {
        const price = prices[from] + edge.price;
        if (!edge.capacity || price >= prices[edge.to]) continue;
        prices[edge.to] = price;
        parent[edge.to] = { from, edge };
        if (!queued.has(edge.to)) {
          queued.add(edge.to);
          queue.push(edge.to);
        }
      }
    }
    if (!parent[sink]) return;
    for (let to = sink; to !== source;) {
      const { from, edge } = parent[to]!;
      edge.capacity--;
      graph[to][edge.reverse].capacity++;
      to = from;
    }
  }
  return options.map(row => row.find(({ edge }) => edge.capacity === 0)!.dish);
}

const assignmentCost = (dishes: Dish[] | undefined) => dishes?.reduce((sum, dish) => sum + dish.price, 0) ?? Infinity;
const countRepeated = (dishes: Dish[], previous: ReadonlySet<string>) => dishes.filter(dish => previous.has(dish.id)).length;

function variedAssignment(slots: Slot[], budget: number, previous: ReadonlySet<string>, limit: number) {
  const freshSlots = slots.map(slot => ({ ...slot, options: slot.options.filter(dish => !previous.has(dish.id)) }));
  const fresh = cheapestAssignment(freshSlots);
  if (fresh && assignmentCost(fresh) <= budget) return { slots: freshSlots, seed: fresh };
  for (let repeats = 0; repeats <= limit; repeats++) {
    const seed = assignmentWithRepeatLimit(slots, previous, repeats);
    if (seed && assignmentCost(seed) <= budget) return { slots, seed };
  }
}

export function minimumDistinctWeek(groups: Record<Meal, Dish[]>, portions: MealCounts, days = 5) {
  return meals.reduce((sum, meal) => {
    const count = days * portions[meal];
    const dishes = groups[meal].filter(dish => dish.nutrition !== null)
      .sort((a, b) => a.price - b.price).slice(0, count);
    return dishes.length === count
      ? sum + dishes.reduce((price, dish) => price + dish.price, 0)
      : Infinity;
  }, 0);
}

type Score = { repeated: number; gap: number; outsideKcal: number; price: number; lunchKcal: number; heartyDinners: number; mainCourses: number };
type Change = { index: number; dish: Dish };
type Swap = { first: Change; second: Change; delta: number };

function compareCalories(a: Score, b: Score) {
  const difference = a.outsideKcal - b.outsideKcal;
  return Math.abs(difference) > 1e-7 ? difference : 0;
}

function compare(a: Score, b: Score, search: Search, settings: Settings) {
  const minimumRationPrice = rationPriceMinimum(settings);
  return Math.max(0, minimumRationPrice - a.price) - Math.max(0, minimumRationPrice - b.price) ||
    a.repeated - b.repeated ||
    compareCalories(a, b) ||
    (settings.wellnessTargets ? a.gap - b.gap : 0) ||
    (search.savings ? a.price - b.price : compareBudgetPrices(a.price, b.price, settings.budget)) ||
    a.gap - b.gap ||
    (search.heartyLunch ? b.lunchKcal - a.lunchKcal : 0) ||
    (search.savings ? 0 : b.heartyDinners - a.heartyDinners) ||
    b.mainCourses - a.mainCourses;
}

const calories = (dish: Dish) => dish.nutrition?.kcal ?? 0;
const zeroNutrition = { kcal: 0, protein: 0, fat: 0, carbs: 0 };

function changeNutrition(total: WellnessTargets, add: Dish, remove?: Dish) {
  const added = add.nutrition ?? zeroNutrition;
  const removed = remove?.nutrition ?? zeroNutrition;
  return {
    kcal: total.kcal + added.kcal - removed.kcal,
    protein: total.protein + added.protein - removed.protein,
    fat: total.fat + added.fat - removed.fat,
    carbs: total.carbs + added.carbs - removed.carbs,
  };
}

function weekDays(slots: Slot[], dishes: Dish[], count: number) {
  const days: PlanDay[] = Array.from({ length: count }, (_, i) => ({ day: i + 1, breakfast: [], lunch: [], dinner: [] }));
  for (const [i, slot] of slots.entries()) days[slot.day][slot.meal].push(dishes[i].id);
  return days;
}

function calorieSeed(slots: Slot[], budget: number, direction: number) {
  // Increase the calorie weight while the distinct assignment still fits the budget.
  let low = 0;
  let high = 8;
  let best: Dish[] | undefined;
  for (let attempt = 0; attempt < 12; attempt++) {
    const weight = (low + high) / 2;
    const ranked = slots.map(slot => ({
      ...slot,
      options: [...slot.options].sort((a, b) => a.price - b.price - weight * direction * (calories(a) - calories(b))),
    }));
    const seed = cheapestAssignment(ranked);
    if (seed && seed.reduce((sum, dish) => sum + dish.price, 0) <= budget) {
      best = seed;
      low = weight;
    } else {
      high = weight;
    }
  }
  return best;
}

function improveWeek(slots: Slot[], chosen: Dish[], settings: Settings, search: Search, previous: ReadonlySet<string>) {
  const byDay = Array<number>(rationDays(settings)).fill(0);
  const wellness = settings.wellnessTargets;
  const nutrition = wellness ? byDay.map(() => zeroNutrition) : undefined;
  for (const [i, slot] of slots.entries()) {
    byDay[slot.day] += calories(chosen[i]);
    if (nutrition) nutrition[slot.day] = changeNutrition(nutrition[slot.day], chosen[i]);
  }
  function nutritionChange(index: number, dish: Dish) {
    const current = nutrition![slots[index].day];
    return wellnessGap(changeNutrition(current, dish, chosen[index]), wellness!) - wellnessGap(current, wellness!);
  }
  function pairedNutritionChange(changes: Change[]) {
    const updated = new Map<number, WellnessTargets>();
    for (const { index, dish } of changes) {
      const { day } = slots[index];
      updated.set(day, changeNutrition(updated.get(day) ?? nutrition![day], dish, chosen[index]));
    }
    let gap = 0;
    for (const [day, value] of updated) gap += wellnessGap(value, wellness!) - wellnessGap(nutrition![day], wellness!);
    return gap;
  }
  const target = settings.dailyKcal;
  const penalty = (kcal: number) => target === null ? (kcal - automaticKcalGuide * 1.5) ** 2 : 0;
  const outsideKcal = (kcal: number) => caloriePenalty(kcal, target);
  const mainCourse = (dish: Dish) => Number(!isMealComplement(dish));
  const mainCourses = new Map(slots.flatMap(slot => slot.options.map(dish => [dish.id, mainCourse(dish)])));
  const used = new Set(chosen.map(dish => dish.id));
  let score: Score = {
    repeated: countRepeated(chosen, previous),
    gap: nutrition && wellness ? nutrition.reduce((sum, day) => sum + wellnessGap(day, wellness), 0)
      : byDay.reduce((sum, kcal) => sum + penalty(kcal), 0),
    outsideKcal: byDay.reduce((sum, kcal) => sum + outsideKcal(kcal), 0),
    price: chosen.reduce((sum, dish) => sum + dish.price, 0),
    lunchKcal: slots.reduce((sum, slot, i) => slot.meal === 'lunch' ? sum + calories(chosen[i]) : sum, 0),
    heartyDinners: chosen.filter(isHeartyDinner).length,
    mainCourses: chosen.reduce((sum, dish) => sum + mainCourse(dish), 0),
  };
  for (let iteration = 0; iteration < 24; iteration++) {
    let best: { score: Score; changes: Change[] } | undefined;
    const swaps: Swap[] = [];
    for (const [i, slot] of slots.entries()) {
      const current = chosen[i];
      const kcal = byDay[slot.day];
      for (const dish of slot.options) {
        if (used.has(dish.id)) continue;
        const price = score.price + dish.price - current.price;
        if (price > settings.budget) continue;
        const delta = calories(dish) - calories(current);
        const next = {
          repeated: score.repeated + Number(previous.has(dish.id)) - Number(previous.has(current.id)),
          price,
          gap: wellness ? score.gap + nutritionChange(i, dish) : score.gap - penalty(kcal) + penalty(kcal + delta),
          outsideKcal: score.outsideKcal - outsideKcal(kcal) + outsideKcal(kcal + delta),
          lunchKcal: score.lunchKcal + (slot.meal === 'lunch' ? delta : 0),
          heartyDinners: score.heartyDinners + Number(isHeartyDinner(dish)) - Number(isHeartyDinner(current)),
          mainCourses: score.mainCourses + mainCourses.get(dish.id)! - mainCourses.get(current.id)!,
        };
        if (compare(next, best?.score ?? score, search, settings) < 0) best = { score: next, changes: [{ index: i, dish }] };
      }
      for (let j = i + 1; j < slots.length; j++) {
        const other = slots[j];
        const dish = chosen[j];
        if (slot.meal !== other.meal || slot.day === other.day ||
            !slot.options.includes(dish) || !other.options.includes(current)) continue;
        const otherKcal = byDay[other.day];
        const delta = calories(dish) - calories(current);
        const next = {
          ...score,
          gap: wellness ? score.gap + nutritionChange(i, dish) + nutritionChange(j, current)
            : score.gap - penalty(kcal) - penalty(otherKcal) + penalty(kcal + delta) + penalty(otherKcal - delta),
          outsideKcal: score.outsideKcal - outsideKcal(kcal) - outsideKcal(otherKcal) + outsideKcal(kcal + delta) + outsideKcal(otherKcal - delta),
        };
        const first = { index: i, dish };
        const second = { index: j, dish: current };
        if (target !== null) swaps.push({ first, second, delta });
        if (compare(next, best?.score ?? score, search, settings) < 0) best = { score: next, changes: [first, second] };
      }
    }
    const improveCalories = score.outsideKcal > 1e-7 && compareCalories(best?.score ?? score, score) === 0;
    const improvePrice = !best && !search.savings && budgetDistance(score.price, settings.budget) > 0;
    const meetMinimum = !best && score.price < rationPriceMinimum(settings);
    if (meetMinimum || (target !== null && (improveCalories || improvePrice))) {
      // Paired changes can preserve both the budget and the daily range when single changes stall.
      const penalties = byDay.map(outsideKcal);
      const replacements = slots.map((slot, index) => slot.options.filter(dish => !used.has(dish.id)).map(dish => {
        const current = chosen[index];
        const kcal = calories(dish) - calories(current);
        return { index, dish, kcal, price: dish.price - current.price,
          repeated: Number(previous.has(dish.id)) - Number(previous.has(current.id)),
          gap: outsideKcal(byDay[slot.day] + kcal) - penalties[slot.day],
          heartyDinners: Number(isHeartyDinner(dish)) - Number(isHeartyDinner(current)),
          mainCourses: mainCourses.get(dish.id)! - mainCourses.get(current.id)!,
        };
      }));
      for (const [i, firstSlot] of slots.entries()) {
        const day = firstSlot.day;
        for (let j = i + 1; j < slots.length; j++) {
          const secondSlot = slots[j];
          const sameDay = day === secondSlot.day;
          const improveHere = improveCalories && (penalties[day] > 0 || penalties[secondSlot.day] > 0);
          if (!meetMinimum && !improveHere && !(sameDay && improvePrice)) continue;
          for (const first of replacements[i]) {
            for (const second of replacements[j]) {
              const price = score.price + first.price + second.price;
              if (price > settings.budget || first.dish.id === second.dish.id || (meetMinimum && price <= score.price)) continue;
              const delta = sameDay
                ? outsideKcal(byDay[day] + first.kcal + second.kcal) - penalties[day]
                : first.gap + second.gap;
              if (delta >= -1e-7 && !meetMinimum && !(sameDay && improvePrice)) continue;
              const otherDay = secondSlot.day;
              const gap = wellness ? pairedNutritionChange([first, second]) : sameDay
                ? penalty(byDay[day] + first.kcal + second.kcal) - penalty(byDay[day])
                : penalty(byDay[day] + first.kcal) - penalty(byDay[day]) +
                  penalty(byDay[otherDay] + second.kcal) - penalty(byDay[otherDay]);
              const next = { ...score, price, repeated: score.repeated + first.repeated + second.repeated,
                gap: score.gap + gap, outsideKcal: score.outsideKcal + delta,
                lunchKcal: score.lunchKcal + (firstSlot.meal === 'lunch' ? first.kcal : 0) +
                  (secondSlot.meal === 'lunch' ? second.kcal : 0),
                heartyDinners: score.heartyDinners + first.heartyDinners + second.heartyDinners,
                mainCourses: score.mainCourses + first.mainCourses + second.mainCourses,
              };
              if (compare(next, best?.score ?? score, search, settings) < 0) best = { score: next, changes: [first, second] };
            }
          }
        }
      }
      if (improveCalories) {
        for (const [i, a] of swaps.entries()) {
          const day = slots[a.first.index].day;
          const otherDay = slots[a.second.index].day;
          for (let j = i + 1; j < swaps.length; j++) {
            const b = swaps[j];
            if (a.first.index === b.first.index || a.second.index === b.second.index ||
                slots[b.first.index].day !== day || slots[b.second.index].day !== otherDay) continue;
            const kcal = a.delta + b.delta;
            const delta = outsideKcal(byDay[day] + kcal) + outsideKcal(byDay[otherDay] - kcal) - penalties[day] - penalties[otherDay];
            if (delta >= -1e-7) continue;
            const gap = wellness ? pairedNutritionChange([a.first, a.second, b.first, b.second]) : 0;
            const next = { ...score, outsideKcal: score.outsideKcal + delta, gap: score.gap + gap };
            if (compare(next, best?.score ?? score, search, settings) < 0) {
              best = { score: next, changes: [a.first, a.second, b.first, b.second] };
            }
          }
        }
      }
    }
    if (!best) break;
    for (const { index } of best.changes) used.delete(chosen[index].id);
    for (const { index, dish } of best.changes) {
      const { day } = slots[index];
      byDay[day] += calories(dish) - calories(chosen[index]);
      if (nutrition) nutrition[day] = changeNutrition(nutrition[day], dish, chosen[index]);
      chosen[index] = dish;
      used.add(dish.id);
    }
    score = best.score;
  }
  byDay.fill(0);
  for (const [i, slot] of slots.entries()) byDay[slot.day] += calories(chosen[i]);
  score.outsideKcal = byDay.reduce((sum, kcal) => sum + outsideKcal(kcal), 0);
  const names = byDay.map((): Record<Meal, string[]> => ({ breakfast: [], lunch: [], dinner: [] }));
  for (const [i, slot] of slots.entries()) names[slot.day][slot.meal].push(chosen[i].name);
  return { days: weekDays(slots, chosen, byDay.length), names, calories: byDay, nutrition, score, count: chosen.length };
}

const selection = z.object({
  selected_week: z.number().int(),
  comment: z.string().max(500),
}).strict();

type WeekChoice = ReturnType<typeof improveWeek>;
type DayAddition = { dishes: Dish[]; price: number; kcal: number; penalty: number };

function dayAdditions(day: PlanDay, kcal: number, dishes: Dish[], target: number, budget: number): DayAddition[] {
  const { min, max } = dailyCalorieRange(target);
  const options: DayAddition[] = [];
  function add(from: number, selected: Dish[], price: number, kcal: number) {
    options.push({ dishes: selected, price, kcal, penalty: caloriePenalty(kcal, target) });
    if (selected.length === 3 || kcal >= min) return;
    for (let i = from; i < dishes.length; i++) {
      const dish = dishes[i];
      const nextKcal = kcal + calories(dish);
      if (nextKcal > max || price + dish.price > budget ||
          selected.filter(other => other.meal === dish.meal).length >= 2 ||
          (dish.meal === 'lunch' && day.lunch.length < 2)) continue;
      add(i + 1, [...selected, dish], price + dish.price, nextKcal);
    }
  }
  add(0, [], 0, kcal);
  return options.sort((a, b) => a.penalty - b.penalty || a.price - b.price);
}

function completeCalories(
  week: WeekChoice,
  groups: Record<Meal, Dish[]>,
  settings: Settings,
  previous: ReadonlySet<string>,
) {
  const target = settings.dailyKcal;
  if (target === null || week.score.outsideKcal === 0) return week;
  const { min } = dailyCalorieRange(target);
  if (week.calories.every(kcal => kcal >= min)) return week;
  const used = new Set(week.days.flatMap(day => meals.flatMap(meal => day[meal])));
  const remainingBudget = settings.budget - week.score.price;
  const dishes = getIncludedMeals(settings).flatMap(meal => {
    const available = groups[meal].filter(dish =>
      calories(dish) > 0 && dish.price <= remainingBudget && !used.has(dish.id) && !previous.has(dish.id) &&
      (meal !== 'lunch' || !isSoup(dish))
    );
    // Keep filling and economical options when there are many candidates for a meal.
    const filling = [...available].sort((a, b) => calories(b) - calories(a)).slice(0, 12);
    const economical = available.sort((a, b) => a.price / calories(a) - b.price / calories(b)).slice(0, 12);
    return [...new Set([...filling, ...economical])];
  });
  if (!dishes.length) return week;
  const choices = week.days.map((day, index) => ({
    index, options: dayAdditions(day, week.calories[index], dishes, target, remainingBudget),
  })).sort((a, b) => a.options.length - b.options.length);
  const selected: DayAddition[] = [];
  let best: DayAddition[] | undefined;
  let bestPenalty = week.score.outsideKcal;
  let bestPrice = week.score.price;

  // Try to put every day in range before searching for the closest affordable result.
  function assign(exact: boolean) {
    const options = choices.map(({ options }) => exact ? options.filter(option => option.penalty === 0) : options);
    if (options.some(day => !day.length)) return;
    const costs = [0];
    const penalties = [0];
    for (let i = options.length - 1; i >= 0; i--) {
      costs.unshift(costs[0] + (exact ? options[i][0].price : 0));
      penalties.unshift(penalties[0] + options[i][0].penalty);
    }
    let remainingChecks = 50_000;
    function visit(index: number, price: number, penalty: number): boolean {
      if (index === options.length) {
        const total = week.score.price + price;
        const delta = penalty - bestPenalty;
        if (delta < -1e-7 || (Math.abs(delta) <= 1e-7 && compareBudgetPrices(total, bestPrice, settings.budget) < 0)) {
          best = [...selected];
          bestPenalty = penalty;
          bestPrice = total;
        }
        return exact && budgetDistance(bestPrice, settings.budget) === 0 && bestPrice < settings.budget;
      }
      for (const option of options[index]) {
        if (--remainingChecks < 0) return true;
        const nextPenalty = penalty + option.penalty;
        if (nextPenalty + penalties[index + 1] > bestPenalty + 1e-7) break;
        if (price + option.price + costs[index + 1] > remainingBudget || option.dishes.some(dish => used.has(dish.id))) continue;
        selected[choices[index].index] = option;
        for (const dish of option.dishes) used.add(dish.id);
        const done = visit(index + 1, price + option.price, nextPenalty);
        for (const dish of option.dishes) used.delete(dish.id);
        if (done) return true;
      }
      return false;
    }
    visit(0, 0, 0);
  }
  assign(true);
  if (bestPenalty > 0) assign(false);
  if (!best) return week;
  const days = week.days.map(day => ({ ...day, breakfast: [...day.breakfast], lunch: [...day.lunch], dinner: [...day.dinner] }));
  const names = week.names.map(day => ({ breakfast: [...day.breakfast], lunch: [...day.lunch], dinner: [...day.dinner] }));
  const score = { ...week.score, price: bestPrice, outsideKcal: bestPenalty };
  const nutrition = week.nutrition?.slice();
  let count = week.count;
  for (const [day, { dishes }] of best.entries()) {
    for (const dish of dishes) {
      days[day][dish.meal].push(dish.id);
      names[day][dish.meal].push(dish.name);
      if (nutrition) nutrition[day] = changeNutrition(nutrition[day], dish);
      if (dish.meal === 'lunch') score.lunchKcal += calories(dish);
      score.heartyDinners += Number(isHeartyDinner(dish));
      score.mainCourses += Number(!isMealComplement(dish));
      count++;
    }
  }
  const wellness = settings.wellnessTargets;
  if (wellness && nutrition) score.gap = nutrition.reduce((sum, day) => sum + wellnessGap(day, wellness), 0);
  return { days, names, calories: best.map(option => option.kcal), nutrition, score, count };
}

function weekVariants(groups: Record<Meal, Dish[]>, settings: Settings, schedule: Schedule, previous: ReadonlySet<string>, allowExtras = false) {
  const included = getIncludedMeals(settings);
  const hasLunch = included.includes('lunch');
  const days = rationDayNames(settings);
  const minimumRationPrice = rationPriceMinimum(settings);
  let searches = days.map((_, i) => i === schedule.exception?.index ? schedule.exception.search : schedule.regular);
  const optional = searches.map((search, i) => hasLunch && search.optionalSecondLunch && search.portions.lunch === 2 ? i : -1)
    .filter(i => i >= 0).reverse();
  let variants: WeekChoice[] = [];
  let baseline: PlanDay[] | undefined;
  let minimum = Infinity;
  let bestSearches = searches;
  const extras: Meal[][] = days.map(() => []);
  const shifts = days.length === 5 ? [1, 3] : days.slice(1).map((_, index) => index + 1);
  function trySchedule(extraMeals: Meal[][], shifts: number[]) {
    const slots = slotsFor(groups, searches, extraMeals, included);
    const seed = cheapestAssignment(slots);
    const seedCost = assignmentCost(seed);
    minimum = Math.min(minimum, seedCost);
    if (!seed || seedCost > settings.budget) return;
    const choose = (pool: Slot[], maxRepeats: number) => {
      if (previous.size) return variedAssignment(pool, settings.budget, previous, maxRepeats);
      const seed = cheapestAssignment(pool);
      if (seed && assignmentCost(seed) <= settings.budget) return { slots: pool, seed };
    };
    const original = choose(slots, countRepeated(seed, previous)) ?? { slots, seed };
    let choice = original;
    if (settings.dailyKcal === null && !schedule.regular.savings) {
      // Reserve a main dish for each eligible evening when the budget allows it.
      const preferred = slots.map((slot, index) => {
        if (slot.meal !== 'dinner' || slot.extra || slots[index - 1]?.meal === 'dinner' || searches[slot.day].lightDinner)
          return slot;
        const options = slot.options.filter(isHeartyDinner);
        return options.length ? { ...slot, options } : slot;
      });
      choice = choose(preferred, countRepeated(original.seed, previous)) ?? original;
    }
    const { slots: choiceSlots, seed: choiceSeed } = choice;
    const improve = (pool: Slot[], dishes: Dish[]) => improveWeek(pool, [...dishes], settings, schedule.regular, previous);
    const options = [choiceSeed, ...shifts.map(shift => cheapestAssignment(choiceSlots, shift, days.length))]
      .filter((variant): variant is Dish[] => variant !== undefined && assignmentCost(variant) <= settings.budget)
      .map(variant => improve(choiceSlots, variant))
      .sort((a, b) => compare(a.score, b.score, schedule.regular, settings));
    const target = settings.dailyKcal;
    if (target !== null && options[0].score.outsideKcal > 0) {
      const total = options[0].calories.reduce((sum, kcal) => sum + kcal, 0);
      const direction = Math.sign(target * days.length - total);
      const guided = direction && calorieSeed(original.slots, settings.budget, direction);
      if (guided && direction * (guided.reduce((sum, dish) => sum + calories(dish), 0) - total) > 0) {
        options.push(improve(original.slots, guided));
        options.sort((a, b) => compare(a.score, b.score, schedule.regular, settings));
      }
    }
    if (choice !== original && options[0].score.price < minimumRationPrice) {
      options.push(improve(original.slots, original.seed));
    }
    const valid = options.filter(week => week.score.price >= minimumRationPrice);
    if (!valid.length) return;
    return {
      options: valid,
      baseline: !previous.size && target === null && seedCost >= minimumRationPrice ? weekDays(slots, seed, days.length) : valid[0].days,
    };
  }

  function keepBest(options: WeekChoice[]) {
    return options.sort((a, b) => compare(a.score, b.score, schedule.regular, settings)).slice(0, 3);
  }

  function inRange(week: WeekChoice) {
    return week.score.outsideKcal === 0 && budgetDistance(week.score.price, settings.budget) === 0;
  }

  for (const day of [...optional, -1]) {
    const candidate = trySchedule(extras, shifts);
    if (candidate) {
      const { options } = candidate;
      const target = settings.dailyKcal;
      if (!variants.length || compare(options[0].score, variants[0].score, schedule.regular, settings) < 0) {
        variants = options;
        baseline = candidate.baseline;
        bestSearches = [...searches];
      }
      if (target === null || options[0].score.outsideKcal === 0) break;
    }
    // Explicit portions are never removed. Try fewer optional second lunches
    // when the full schedule costs too much or misses an explicit calorie goal.
    if (day === -1) break;
    const search = searches[day];
    searches[day] = { ...search, portions: { ...search.portions, lunch: 1 }, lunchStyle: 'any' };
  }
  if (allowExtras && variants.length && !variants.some(inRange) &&
      (!hasLunch || settings.dailyKcal !== null || bestSearches.every(search => search.portions.lunch === 2))) {
    searches = bestSearches;
    const order = (['dinner', 'breakfast', 'lunch'] as const).filter(meal => included.includes(meal));
    const capacity = Object.fromEntries(order.map(meal => [meal, groups[meal].filter(dish => dish.nutrition && isMealComplement(dish)).length]));
    const additions = order.map((_, shift) => order.flatMap((_, index) => {
      const meal = order[(index + shift) % order.length];
      return days.map((_, day) => ({ day, meal })).filter(({ day }) =>
        !searches[day].fixedPortions?.includes(meal) &&
        (meal !== 'lunch' || searches[day].portions.lunch === 2)
      ).slice(0, capacity[meal]);
    }));
    for (let count = 1; count <= additions[0].length; count++) {
      for (const sequence of additions) {
        const extraMeals: Meal[][] = days.map(() => []);
        for (const { day, meal } of sequence.slice(0, count)) extraMeals[day].push(meal);
        const candidate = trySchedule(extraMeals, []);
        if (candidate) variants = keepBest([...variants, ...candidate.options]);
      }
      if (variants.some(inRange)) break;
    }
  }
  // Supplement default portions only. Free-text wishes can specify serving sizes or dishes.
  if (allowExtras && !settings.wishes && variants.length && !variants.some(inRange)) {
    for (const variant of variants) {
      const completed = completeCalories(variant, groups, settings, previous);
      if (completed !== variant) variants = keepBest([completed, ...variants]);
      if (variants.some(inRange)) break;
    }
  }
  return { variants, minimum, baseline };
}

export function defaultWeek(groups: Record<Meal, Dish[]>, settings: Settings, previous: ReadonlySet<string> = new Set()) {
  return weekVariants(groups, settings, { regular: standard }, previous).baseline;
}

export function prepareWeekChoices(groups: Record<Meal, Dish[]>, settings: Settings, previous: ReadonlySet<string> = new Set()) {
  const schedule = scheduleFor(settings);
  if (!schedule) return;
  const savings = schedule.regular.savings === true;
  const included = getIncludedMeals(settings);
  const allowExtras = !settings.wishes || (included.length < meals.length &&
    schedule.regular.fixedPortions?.every(meal => !included.includes(meal)));
  const { variants, minimum } = weekVariants(groups, settings, schedule, previous, allowExtras);
  if (!variants.length) {
    const error = !Number.isFinite(minimum)
      ? 'В каталоге недостаточно разных блюд на выбранные дни. Измените пожелания или исключения.'
      : minimum > settings.budget
        ? `Меню без повторов с этими условиями стоит от ${money(minimum)}. Увеличьте бюджет или измените пожелания.`
        : `Не удалось собрать рацион стоимостью от ${money(rationPriceMinimum(settings))} в пределах бюджета. Увеличьте бюджет или измените условия.`;
    return { error };
  }
  const [best] = variants;
  const acceptable = variants.filter(week =>
    week.score.repeated === best.score.repeated &&
    compareCalories(week.score, best.score) === 0 &&
    (savings ? week.score.price === best.score.price :
      compareBudgetPrices(week.score.price, best.score.price, settings.budget) === 0)
  );
  const weeks = [...new Map(acceptable.map(week => [JSON.stringify(week.days), week])).values()];
  const target = settings.dailyKcal;
  const averageKcal = best.calories.reduce((sum, kcal) => sum + kcal, 0) / best.calories.length;
  const request = {
    system: (settings.shortOrder
      ? 'Выбери один готовый рацион на ' + rationDays(settings) + ' дня. В каждом варианте все блюда разные. '
      : 'Выбери один готовый рацион на пять дней. В каждом варианте все блюда за неделю разные. ') +
      'Верни числовой ID из weeks в поле selected_week и короткий comment по-русски. ' +
      (settings.wellnessTargets ? 'Сравни каждый день с daily_nutrition_target по калориям, белкам, жирам и углеводам. ' : '') +
      (target === null ? '' : 'Обе границы daily_kcal_range включены. Варианты уже отобраны по выходу за границы каждого дня. Все суммы в диапазоне равноценны по калориям. ') +
      (included.length < meals.length ? 'Пожелания и цель по калориям относятся только к included_meals. ' : '') +
      'Учитывай пожелания. В сопоставимых вариантах предпочитай больше полноценных ужинов. ' + budgetInstructions,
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
      ...(included.length < meals.length && { included_meals: included }),
      budget_target: budgetTarget(settings.budget),
      daily_kcal_target: target,
      ...(settings.wellnessTargets && { daily_nutrition_target: settings.wellnessTargets }),
      ...(target !== null && { daily_kcal_range: dailyCalorieRange(target) }),
      wishes: settings.wishes,
      ...(settings.shortOrder && { day_names: rationDayNames(settings) }),
      weeks: weeks.map((week, i) => ({
        id: i + 1, price: week.score.price, distinct_dishes: week.count, hearty_dinners: week.score.heartyDinners,
        days: week.names.map((day, d) => ({ ...day, kcal: week.calories[d], ...week.nutrition?.[d] })),
      })),
    },
  };

  function read(result: unknown) {
    const decoded = selection.parse(typeof result === 'string' ? JSON.parse(result) : result);
    const week = weeks[decoded.selected_week - 1];
    if (!week) throw new Error('Выбран недопустимый вариант недели.');
    return {
      days: week.days,
      comment: decoded.comment,
      budgetNote: budgetNote(settings, week.score.price, savings),
    };
  }
  return { request, read, averageKcal };
}
