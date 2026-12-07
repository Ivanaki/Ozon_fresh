import { z } from 'zod';
import { caloriesOutsideRange, dailyCalorieRange, dailyKcalTolerance } from '../shared/calorieRange';
import { byId, catalog } from '../shared/catalog';
import { dietSettingsSchema } from '../shared/dietSettings';
import { rationDayNames } from '../shared/rationDates';
import { mealModel, planWaitLimitMs } from '../shared/mealModel';
import { allowedDish, matchingAllergens, planDishIds, totals } from '../shared/plan';
import { calculateWellness, incompleteWellnessProfile, wellnessMealsRequired, wellnessProfileSchema } from '../shared/wellness';
import { budgetInstructions, budgetNote, budgetTarget, compareBudgetPrices } from './budgetTarget';
import { defaultWeek, isMealComplement, minimumDistinctWeek, prepareWeekChoices } from './dayChoices';
import { isHeartyDinner, isLightDinner } from './dinner';
import { isMain, isSoup, lunchStyles, matchesLunchStyle, type LunchStyle } from './lunch';
import { automaticKcalGuide, caloriePenalty, calorieReference, chooseModelReplacements, wrongMealSizes, type MealCounts } from './menuCompletion';
import { wellnessGap } from './wellnessScore';
import {
  exclusions,
  getIncludedMeals,
  meals,
  rationDays,
  rationPriceMinimum,
  formatNumber,
  mealNames,
  mealSelectionRequired,
  minimumBudgetMessage,
  minimumMeals,
  minimumRationPrice,
  minimumShortOrderPrice,
  maxDailyKcal,
  money,
  type Plan,
  type Settings,
  type PlanDay,
  type Dish,
} from '../shared/types';

export const settingsSchema = z
  .object({
    ...dietSettingsSchema.shape,
    includedMeals: dietSettingsSchema.shape.includedMeals.refine((selected) => selected.length >= minimumMeals, mealSelectionRequired),
    budget: z.number().int().max(15000),
    exclusions: z
      .array(z.enum(exclusions))
      .max(exclusions.length)
      .transform((xs) => [...new Set(xs)]),
    wishes: z.string().trim().max(800),
    scenario: z
      .enum(['normal', 'incomplete', 'conflict', 'budget', 'unavailable'])
      .default('normal'),
  })
  .strict()
  .refine(({ budget, scenario, allergens, shortOrder }) =>
    shortOrder || budget >= minimumRationPrice || (budget >= 300 && scenario === 'budget' && allergens === null),
    { path: ['budget'], message: minimumBudgetMessage }
  )
  .refine(({ budget, shortOrder }) => !shortOrder || budget >= minimumShortOrderPrice, {
    path: ['budget'],
    message: `Бюджет на короткий рацион должен быть не меньше ${money(minimumShortOrderPrice)}.`,
  })
  .refine(({ shortOrder, scenario }) => !shortOrder || scenario === 'normal', { path: ['scenario'] });
const planRequestSchema = settingsSchema.safeExtend({
  acceptCalorieBudget: z.boolean().optional(),
  previousWeekDishIds: z.array(z.string().max(20)).max(catalog.length).optional(),
  wellnessProfile: wellnessProfileSchema.optional(),
});
// Accept old single-ID replies, but keep all plans in the same multi-dish format.
const mealSchema = z
  .union([z.string(), z.array(z.string()).max(catalog.length)])
  .transform((value) => (typeof value === 'string' ? [value] : value))
  .refine((ids) => new Set(ids).size === ids.length);
const daySchema = z
  .object({ day: z.number().int(), breakfast: mealSchema, lunch: mealSchema, dinner: mealSchema })
  .strict();
const replacementSchema = z.object({
  day: z.number().int().min(1).max(5),
  meal: z.enum(meals),
  dishes: z.array(z.string()).min(1).max(catalog.length).refine((ids) => new Set(ids).size === ids.length),
}).strict();
const overrideSchema = z.object({
  day: z.number().int().min(0).max(5),
  meal: z.enum(meals),
  count: z.number().int().min(1).max(catalog.length),
  lunch_style: z.enum(['default', ...lunchStyles]).optional(),
}).strict();
const reserveDaySchema = daySchema.omit({ day: true });
const additionSchema = z.object({ day: z.number().int().min(1).max(5), meal: z.enum(meals) }).strict();
const responseSchema = z
  .object({
    days: z.unknown(),
    comment: z.string().max(1000),
    replacements: z.array(z.unknown()).max(4).catch([]).default([]),
    reserve_day: z.array(reserveDaySchema).max(1).catch([]).default([]),
    portion_overrides: z.array(overrideSchema).max(15).default([]),
    automatic_additions: z.array(additionSchema).max(15).default([]),
    prefer_savings: z.boolean().default(false),
  })
  .strict();

function formatFailure(error: z.ZodError, dayNames: string[]): string {
  const issue = error.issues[0];
  const [field, day, meal] = issue.path;
  if (field === 'days') {
    if (typeof day === 'number') {
      const prefix = dayNames[day] || `День ${day + 1}`;
      if (meals.includes(meal as (typeof meals)[number]))
        return `${prefix}, ${mealNames[meal as (typeof meals)[number]].toLowerCase()}: модель не передала блюдо в нужном формате`;
      if (meal === 'day') return `${prefix}: модель не указала корректный номер дня`;
      return `${prefix}: модель вернула неполные или неверно записанные данные дня`;
    }
    return dayNames.length === 5
      ? 'Модель должна вернуть меню ровно на пять дней'
      : 'Модель должна вернуть меню ровно на ' + dayNames.length + ' дня';
  }
  if (field === 'comment')
    return 'Модель не передала текстовое пояснение к меню или превысила его допустимую длину';
  return 'Модель вернула данные, из которых нельзя прочитать меню';
}
export class PlanningError extends Error {
  constructor(
    message: string,
    public status = 502,
    public code = 'MODEL_ERROR'
  ) {
    super(message);
  }
}
export class CalorieBudgetWarning extends PlanningError {
  constructor(public estimatedDailyKcal: number) {
    super(`На этот бюджет получится около ${formatNumber(estimatedDailyKcal)} ккал в день`, 409, 'CALORIE_BUDGET_WARNING');
  }
}
export interface ModelRequest {
  schema: object;
  system: string;
  user: object;
  reasoningEffort?: 'none' | typeof mealModel.reasoningEffort;
  signal?: AbortSignal;
  timeoutMs?: number;
}
export type ModelCall = (request: ModelRequest) => Promise<unknown>;

const preparedModelWaitMs = 6_500;

function planTimeout() {
  return new PlanningError('Подбор занял слишком много времени. Попробуйте ещё раз.', 504, 'PLAN_TIMEOUT');
}

export async function createInteractivePlan(
  raw: unknown,
  call: ModelCall,
  waitMs = planWaitLimitMs - 500
) {
  const deadline = performance.now() + waitMs;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(planTimeout()), waitMs);
  const timeLeft = () => deadline - performance.now();
  const timedCall: ModelCall = async ({ timeoutMs, ...request }) => {
    if (timeLeft() <= 0) throw planTimeout();
    const attempt = timeoutMs === undefined ? undefined : new AbortController();
    const attemptTimer = attempt && setTimeout(() => attempt.abort(planTimeout()), timeoutMs);
    const signal = attempt ? AbortSignal.any([controller.signal, attempt.signal]) : controller.signal;
    let onTimeout: (() => void) | undefined;
    try {
      return await new Promise((resolve, reject) => {
        onTimeout = () => reject(signal.reason);
        signal.addEventListener('abort', onTimeout, { once: true });
        Promise.resolve().then(() => call({ ...request, signal })).then(resolve, reject);
      });
    } finally {
      clearTimeout(attemptTimer);
      if (onTimeout) signal.removeEventListener('abort', onTimeout);
    }
  };
  try {
    return await createPlan(raw, timedCall, timeLeft);
  } finally {
    clearTimeout(timer);
  }
}

export function planningContext(settings: Settings) {
  const included = getIncludedMeals(settings);
  const allowed = catalog.filter((d) => included.includes(d.meal) && !d.demoOnly && (!settings.wellnessTargets || d.nutrition) && allowedDish(d, settings));
  const groups = Object.fromEntries(
    meals.map((m) => [m, allowed.filter((d) => d.meal === m)])
  ) as Record<(typeof meals)[number], Dish[]>;
  const fallback = Object.fromEntries(
    meals.map((m) => [
      m,
      catalog.filter((d) => !d.demoOnly && d.meal === m).sort((a, b) => a.price - b.price)[0],
    ])
  ) as Record<(typeof meals)[number], Dish>;
  const minDay = included.reduce(
    (n, m) => n + Math.min(...(groups[m].length ? groups[m] : [fallback[m]]).map((d) => d.price)),
    0
  );
  return {
    allowed,
    groups,
    fallback,
    minimum: minDay * rationDays(settings),
    emptyMeals: included.filter((m) => !groups[m].length),
  };
}

export async function createPlan(
  raw: unknown,
  call: ModelCall,
  timeLeft?: () => number
): Promise<Plan> {
  const parsed = planRequestSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue.path[0];
    const messages = new Map([
      ['budget', issue.code === 'custom' ? issue.message : 'Укажите бюджет целым числом до 15 000 ₽.'],
      ['wishes', 'Пожелания должны быть текстом длиной до 800 символов.'],
      ['exclusions', 'Среди исключений есть неизвестный продукт. Выберите исключения из списка.'],
      ['allergens', 'Выберите аллергены из списка.'],
      ['includedMeals', issue.code === 'custom' ? issue.message : 'Выберите приёмы пищи из списка.'],
      ['dailyKcal', `Калорийность рациона на день должна быть целым числом от 1 до ${maxDailyKcal} ккал.`],
      ['wellnessProfile', incompleteWellnessProfile],
    ]);
    const reason =
      messages.get(String(field)) ??
      'Настройки подбора переданы в неверном формате. Обновите страницу и повторите.';
    throw new PlanningError(reason, 400, 'INVALID_SETTINGS');
  }
  const { acceptCalorieBudget, previousWeekDishIds, wellnessProfile, ...requestSettings } = parsed.data;
  const settings: Settings = requestSettings;
  let estimatedGoalWeeks: number | undefined;
  if (wellnessProfile) {
    if (getIncludedMeals(settings).length !== meals.length)
      throw new PlanningError(wellnessMealsRequired, 400, 'INVALID_SETTINGS');
    const result = calculateWellness(wellnessProfile);
    if (!result.targets) throw new PlanningError(result.error, 400, 'INVALID_SETTINGS');
    settings.dailyKcal = result.targets.kcal;
    settings.wellnessTargets = result.targets;
    estimatedGoalWeeks = result.estimate?.weeks;
    settings.scenario = 'normal';
  }
  const dayNames = rationDayNames(settings);
  const dayCount = dayNames.length;
  const dayNumbers = dayNames.map((_, index) => index + 1);
  const daysSchema = z.object({ days: z.array(daySchema).length(dayCount) });
  const minimumPrice = rationPriceMinimum(settings);
  const short = Boolean(settings.shortOrder);
  const included = getIncludedMeals(settings);
  const partialWeek = included.length < meals.length;
  const hasLunch = included.includes('lunch');
  if (settings.allergens?.length === 0)
    throw new PlanningError('Выберите хотя бы один аллерген.', 400, 'INVALID_SETTINGS');
  if (settings.allergens) settings.scenario = 'normal';
  const context = planningContext(settings);
  if (settings.scenario === 'normal' && context.emptyMeals.length) {
    const meals = context.emptyMeals.map((meal) => mealNames[meal].toLowerCase()).join(', ');
    throw new PlanningError(
      `В каталоге нет подходящих блюд для следующих приёмов пищи: ${meals}. Проверьте остальные исключения.`,
      422,
      'NO_COMPATIBLE_DISHES'
    );
  }
  const affordable = context.minimum <= settings.budget;
  const requireDistinct = (timeLeft !== undefined || partialWeek || short || Boolean(settings.wellnessTargets)) && settings.scenario === 'normal';
  const previous = new Set(requireDistinct && !short ? previousWeekDishIds?.filter(id => Object.hasOwn(byId, id)) : []);
  const defaultCounts: MealCounts = {
    breakfast: Number(included.includes('breakfast')),
    lunch: Number(hasLunch),
    dinner: Number(included.includes('dinner')),
  };
  if (requireDistinct) {
    const minimum = minimumDistinctWeek(context.groups, defaultCounts, dayCount);
    if (minimum > settings.budget) {
      const options = !wellnessProfile && included.length > minimumMeals
        ? 'Увеличьте бюджет или оставьте два приёма пищи.'
        : 'Увеличьте бюджет или измените ограничения.';
      const error = Number.isFinite(minimum)
        ? `Меню без повторов стоит от ${money(minimum)}. ${options}`
        : 'В каталоге недостаточно разных блюд на выбранные дни. Проверьте пожелания или исключения.';
      throw new PlanningError(error, 422, 'NO_COMPATIBLE_DISHES');
    }
  }
  const canCompleteMenu =
    affordable &&
    settings.scenario === 'normal' &&
    !context.emptyMeals.length;
  const [, secondLunch] = context.groups.lunch.map(({ price }) => price).sort((a, b) => a - b);
  const lunchSize: 1 | 2 =
    secondLunch !== undefined && settings.budget >= context.minimum + dayCount * secondLunch ? 2 : 1;
  const readWishes = canCompleteMenu && settings.wishes.length > 0;
  if (canCompleteMenu && hasLunch) defaultCounts.lunch = lunchSize;
  const target = settings.dailyKcal;
  const wellness = settings.wellnessTargets;
  let lastError = '';
  const started = Date.now();
  let attempts = 0;
  const canRetry = () => !timeLeft || timeLeft() >= 5_000;
  function ask(request: ModelRequest) {
    attempts++;
    return call(request);
  }
  function draft(days: PlanDay[], comment: string, kind: Plan['source']['kind'] = 'polza'): Plan {
    return {
      id: crypto.randomUUID(),
      days,
      comment,
      settings,
      ...(estimatedGoalWeeks !== undefined && { estimatedGoalWeeks }),
      createdAt: new Date().toISOString(),
      source: {
        ...(kind === 'polza' ? { kind, model: mealModel.id, provider: mealModel.provider } : { kind }),
        seconds: 0,
        attempts,
      },
      changes: 0,
    };
  }
  const prepared = requireDistinct ? prepareWeekChoices(context.groups, settings, previous) : undefined;
  if (prepared) {
    if (!prepared.request) throw new PlanningError(prepared.error, 422, 'NO_COMPATIBLE_DISHES');
    if (timeLeft !== undefined && !acceptCalorieBudget && target !== null &&
        target - prepared.averageKcal > Math.max(dailyKcalTolerance, target * 0.05)) {
      throw new CalorieBudgetWarning(Math.round(prepared.averageKcal / 50) * 50);
    }
    const { request, read } = prepared;
    const [onlyWeek] = request.user.weeks;
    const canUseReadyWeek = timeLeft !== undefined && !settings.wishes && target !== null &&
      request.user.weeks.length === 1 && onlyWeek.days.every(day => caloriesOutsideRange(day.kcal, target) === 0);
    function finishWeek(result: unknown, kind: Plan['source']['kind'] = 'polza') {
      const { days, comment, budgetNote } = read(result);
      const plan = { ...draft(days, comment, kind), budgetNote };
      plan.source.seconds = Math.round((Date.now() - started) / 100) / 10;
      return plan;
    }
    while (attempts < 2) {
      try {
        const result = await ask({
          ...request,
          reasoningEffort: 'none',
          ...(canUseReadyWeek && { timeoutMs: preparedModelWaitMs }),
          user: lastError ? { ...request.user, correction: lastError } : request.user,
        });
        return finishWeek(result);
      } catch (error) {
        if (canUseReadyWeek && error instanceof PlanningError && error.code === 'PLAN_TIMEOUT') {
          return finishWeek({
            selected_week: onlyWeek.id,
            comment: 'Ответ модели задержался. Рацион собран по каталогу с учётом ваших настроек.',
          }, 'catalog');
        }
        if (error instanceof PlanningError && error.code !== 'INCOMPLETE_RESPONSE') throw error;
        lastError = 'Верни один ID готовой недели из weeks в поле selected_week.';
        if (!canRetry()) break;
      }
    }
    throw new PlanningError('Не удалось получить подходящий вариант. Попробуйте ещё раз.', 502, 'INVALID_MODEL_RESULT');
  }
  const baseline = requireDistinct ? defaultWeek(context.groups, settings, previous) : undefined;
  const baselineCounts = partialWeek && baseline?.map(day => ({
    breakfast: day.breakfast.length,
    lunch: day.lunch.length,
    dinner: day.dinner.length,
  }));
  const lunchRules = requireDistinct && hasLunch ? dayNames.map((_, index): LunchStyle =>
    baseline?.[index].lunch.length === 2 ? 'soup-and-main' : 'any') : undefined;
  if (lunchRules) defaultCounts.lunch = lunchRules.includes('soup-and-main') ? 2 : 1;
  const allowReserve = canCompleteMenu && !requireDistinct && !partialWeek;
  const defaultReference = allowReserve
    ? calorieReference(context.groups, lunchSize, settings.budget, target)
    : undefined;
  // Without free-text wishes, the reference gives the model a feasible starting point.
  const reference = readWishes ? undefined : defaultReference;
  const allowAdditions = requireDistinct && readWishes;
  const calorieRange = target === null ? undefined : dailyCalorieRange(target);
  // The shortfall demo must show the minimum-price ration and its warning.
  const modelCatalog = settings.scenario === 'budget' && !affordable
    ? included.flatMap(meal => {
      const dishes = context.groups[meal];
      const minimumPrice = Math.min(...dishes.map(dish => dish.price));
      return dishes.filter(dish => dish.price === minimumPrice);
    })
    : context.allowed;
  const properties = Object.fromEntries(
    meals.map((m) => [
      m,
      !included.includes(m) ? { type: 'array', maxItems: 0, items: { type: 'string' } } : {
        type: 'array',
        minItems: readWishes ? 1 : defaultCounts[m],
        maxItems: readWishes ? context.groups[m].length : defaultCounts[m],
        items: {
          type: 'string',
          enum: context.groups[m].length ? modelCatalog.filter(dish => dish.meal === m).map(dish => dish.id) : ['__missing__'],
        },
      },
    ])
  );
  // Constrain the reserve to dishes which can satisfy the chosen numeric
  // reference. The model still returns the actual IDs and the primary menu.
  const reserveProperties = reference ? Object.fromEntries(meals.map((meal) => {
    const choices = context.groups[meal].filter((dish) => {
      const price = reference.price_by_meal[meal] - dish.price;
      const kcal = reference.kcal_by_meal[meal] - (dish.nutrition?.kcal ?? 0);
      if (defaultCounts[meal] === 1) return price === 0 && kcal === 0;
      return context.groups[meal].some((other) =>
        other.id !== dish.id && other.price === price && (other.nutrition?.kcal ?? 0) === kcal
      );
    });
    return [meal, { ...properties[meal], items: { type: 'string', enum: choices.map((dish) => dish.id) } }];
  })) : properties;
  const schema = {
    type: 'object',
    properties: {
      ...(readWishes && {
        prefer_savings: { type: 'boolean' },
        portion_overrides: {
          type: 'array',
          maxItems: 15,
          items: {
            type: 'object',
            properties: {
              day: { type: 'integer', enum: [0, ...dayNumbers] },
              meal: { type: 'string', enum: included },
              count: { type: 'integer', minimum: 1, maximum: Math.max(...meals.map((meal) => context.groups[meal].length)) },
              ...(lunchRules && { lunch_style: { type: 'string', enum: ['default', ...lunchStyles] } }),
            },
            required: ['day', 'meal', 'count', ...(lunchRules ? ['lunch_style'] : [])],
            additionalProperties: false,
          },
        },
      }),
      ...(allowAdditions && {
        automatic_additions: {
          type: 'array', maxItems: 15,
          items: {
            type: 'object',
            properties: { day: { type: 'integer', enum: dayNumbers }, meal: { type: 'string', enum: included } },
            required: ['day', 'meal'],
            additionalProperties: false,
          },
        },
      }),
      ...(allowReserve && {
        reserve_day: {
          type: 'array',
          minItems: reference ? 1 : 0,
          maxItems: 1,
          items: {
            type: 'object',
            properties: reserveProperties,
            required: [...meals],
            additionalProperties: false,
          },
        },
      }),
      days: {
        type: 'array',
        minItems: dayCount,
        maxItems: dayCount,
        items: {
          type: 'object',
          properties: { day: { type: 'integer', enum: dayNumbers }, ...properties },
          required: ['day', ...meals],
          additionalProperties: false,
        },
      },
      ...(canCompleteMenu && {
        replacements: {
          type: 'array',
          maxItems: 4,
          items: {
            type: 'object',
            properties: {
              day: { type: 'integer', enum: dayNumbers },
              meal: { type: 'string', enum: included },
              dishes: {
                type: 'array',
                minItems: 1,
                maxItems: Math.max(...meals.map((meal) => context.groups[meal].length)),
                items: { type: 'string', enum: context.allowed.map((d) => d.id) },
              },
            },
            required: ['day', 'meal', 'dishes'],
            additionalProperties: false,
          },
        },
      }),
      comment: { type: 'string' },
    },
    required: [
      ...(readWishes ? ['portion_overrides', 'prefer_savings'] : []),
      ...(allowAdditions ? ['automatic_additions'] : []),
      ...(allowReserve ? ['reserve_day'] : []),
      'days',
      ...(canCompleteMenu ? ['replacements'] : []),
      'comment',
    ],
    additionalProperties: false,
  };
  const portions =
    wellness
      ? 'Приближай каждый день к daily_nutrition_target. Сравни суммы kcal, protein, fat и carbs из каталога с дневной целью. Учитывай все четыре показателя при выборе блюд. '
      : target !== null
      ? 'Сложи kcal для каждого дня отдельно. Обе границы daily_kcal_range включены, все суммы внутри диапазона равноценны по калориям. Если попасть в диапазон невозможно, уменьши выход за ближайшую границу по каждому дню. Если калории равноценны, учитывай пожелания, сытность, разнообразие и стоимость. '
      : canCompleteMenu
        ? `Старайся собрать около ${automaticKcalGuide} ккал или больше в каждый день. Пожелания о составе, количестве блюд и экономии важнее этих ориентиров. `
        : '';
  const mealSizes = partialWeek
    ? 'Число блюд для включённых приёмов указано в default_portions_by_day, если оно передано, иначе смотри default_portions. Если есть default_lunch_styles, соблюдай состав обеда для каждого дня. '
    : lunchRules
      ? 'По умолчанию завтрак и ужин содержат по одному блюду. Для обедов следуй default_lunch_styles по дням: soup-and-main — ровно один суп и одно второе, any — одно подходящее блюдо. '
      : canCompleteMenu && lunchSize === 2
        ? 'По умолчанию в каждый день выбирай одно блюдо на завтрак, два разных блюда на обед и одно на ужин. Если подходящая пара есть, сочетай суп и горячее. '
        : 'По умолчанию в каждый день выбирай по одному блюду на завтрак, обед и ужин. ';
  const system =
    (short
      ? 'Ты подбираешь демонстрационный рацион из готовых блюд. Верни JSON по схеме: ровно ' + dayCount + ' дня по порядку 1..' + dayCount + '. Сопоставь номера дней с day_names. '
      : 'Ты подбираешь демонстрационный рацион из готовых блюд. Верни JSON по схеме: ровно 5 дней по порядку 1..5, ') +
    (partialWeek
      ? 'в каждом заполни приёмы из included_meals блюдами соответствующего meal. Для остальных ключей верни []. Пожелания о выключенных приёмах пропусти, их порции не меняй. Цель по калориям относится только к included_meals. '
      : 'в каждом завтрак, обед и ужин соответствующего meal. ') +
    'Используй только точные ID переданного каталога. Цены — из каталога. Общая стоимость всех блюд не выше planning_budget. Стоимость отдельных дней может различаться. ' +
    (requireDistinct
      ? 'Одно и то же блюдо можно использовать только один раз. Перед ответом проверь уникальность всех ID в рационе. '
      : '') +
    (affordable
      ? 'Бюджета хватает. При сопоставимых калориях и с учётом пожеланий увеличивай число разных блюд в рационе. ' +
        (partialWeek ? '' : 'Старайся чередовать завтраки, обеды и ужины. ') + mealSizes + portions
      : `Бюджета пользователя НЕ хватает. Выбирай строго самые дешёвые доступные блюда, повторяя их все 5 дней. Целевая минимальная стоимость недели ${context.minimum} рублей. Честно укажи нехватку бюджета. `) +
    (partialWeek ? 'Число блюд на каждый день задано в default_portions_by_day, если оно передано. ' : '') +
    'Внутри приёма все ID разные. average_day_budget — ориентир. Прежде чем вернуть меню, сложи каталожные цены всех выбранных блюд и проверь потолок planning_budget. Для отсутствующих приёмов используй ["__missing__"]. Если пожелание недоступно, кратко объясни это в comment. Комментарий на русском, максимум два предложения, без цен, калорий и количества блюд. ' +
    (affordable ? budgetInstructions : '') +
    (reference
      ? ' day_reference — доступная разбивка цены и калорий на приёмы пищи. Сначала подбери под неё reserve_day из его ограниченных списков. На обед сложи цену и калории двух разных блюд. Используй этот день как основу для всех пяти дней. При замене блюд для разнообразия соблюдай правила для цены и калорий каждого дня. Повторять удачный день можно.'
      : '') +
    (readWishes && defaultReference
      ? ' default_day_reference показывает цену и калории реально доступных приёмов при default_portions. Если пожелания допускают такой расклад, используй цифры как ориентир для выбора блюд, особенно для reserve_day.'
      : '') +
    (readWishes
      ? ' Сначала заполни portion_overrides для всех явных порций в wishes, даже если они совпадают с default_portions. Day=0 применяется ко всему рациону, номер дня — к конкретному дню и имеет приоритет. Пожелание на день вне рациона пропусти. «Суп и второе» означает два блюда. Если условия недостижимы, поясни в comment. В prefer_savings укажи true, только если пользователь просил экономить.'
      : '') +
    (allowAdditions
      ? ' Начни со стандартного числа блюд. Если при нём цена ниже budget_target, можно дополнить свободный приём одним блюдом с can_complement=true, указанным последним в этом приёме. Для завтрака и ужина сначала выбери основное блюдо, для обеда — суп и второе. Укажи такой приём и день в automatic_additions. Дополнения допустимы только без prefer_savings и без явных пожеланий о числе или составе блюд для этого приёма. Проверь число блюд после каждого дополнения. Если задана цель, дополнение ради цены не должно увеличивать выход за границы daily_kcal_range.'
      : '') +
    (lunchRules
      ? ' Для обедов без явных пожеланий о составе или числе блюд соблюдай default_lunch_styles каждого дня, даже если в wishes есть просьбы про завтрак или ужин. Меняй конкретный день только если пожелание к нему относится. В portion_overrides укажи lunch_style: default сохраняет стандарт для указанного числа блюд (при двух — суп и второе), soup — один суп, no-soup — блюда без супа, any — другой явно запрошенный состав, например суп и салат. Для завтрака и ужина используй default. В каталоге lunch_course различает soup, main и side.'
      : '') +
    (requireDistinct
      ? ' Для ужина учитывай dinner_style: main — полноценное блюдо, light — лёгкое блюдо. По умолчанию предпочитай main, если позволяют бюджет и цель по калориям. Если пользователь просит лёгкий ужин, выбирай light в указанные дни.'
      : '') +
    (baseline
      ? ' default_week — доступный в бюджете набор разных блюд с базовым составом обедов. Начни с него, затем замени блюда для выполнения wishes, проверяя разницу в цене. После замен ни одно блюдо не должно повторяться в рационе.'
      : '') +
    (previous.size
      ? ' previous_week_dish_ids — блюда прошлой недели. Сохрани бюджет, пожелания и порции, используй как можно больше других блюд. Возвращай блюдо прошлой недели, только если подходящих новых блюд не хватает.'
      : '') +
    (allowReserve
      ? ' До заполнения days собери reserve_day — один день, который соблюдает пожелания, правила для калорий и укладывается в average_day_budget. Используй этот день как основу. Если пробная замена ухудшает попадание в диапазон калорий или превышает бюджет, оставь проверенный вариант. Если пожелания требуют разного состава по дням и повторение их нарушает, верни пустой reserve_day.'
      : '') +
    (canCompleteMenu
      ? ' В replacements предложи до четырёх проверенных запасных изменений. В каждом укажи номер дня, приём пищи и полный список ID.'
      : '');
  const referenceSystem = reference
    ? 'Подбери рацион на 5 будней. Верни JSON по схеме, дни 1–5 по порядку. ' +
      'Используй точные ID блюд своего приёма. ID внутри приёма должны различаться. ' +
      'Сумма цен всех блюд за неделю не выше planning_budget. Число блюд задано в default_portions. ' +
      (lunchSize === 2 ? 'На обед по возможности сочетай суп и горячее. ' : '') +
      (target === null
        ? `Старайся набрать от ${automaticKcalGuide} ккал в день и приблизить цену к planning_budget. `
        : portions) +
      'Из вариантов схемы собери reserve_day по ценам и калориям приёмов в day_reference. ' +
      'Повтори reserve_day в days для всех пяти дней. Меняй блюда для разнообразия, только если проверил цену и калории нового дня. ' +
      'В replacements укажи до четырёх проверенных альтернатив для отдельных приёмов или верни пустой список. ' +
      'Проверь число блюд, калории каждого дня и цену за неделю. comment — до двух коротких предложений по-русски, без чисел.'
    : undefined;
  const user = {
    requested_budget: settings.budget,
    ...(short && { day_names: dayNames }),
    budget_target: budgetTarget(settings.budget),
    planning_budget: Math.max(settings.budget, context.minimum),
    average_day_budget: Math.floor(Math.max(settings.budget, context.minimum) / dayCount),
    default_portions: defaultCounts,
    ...(partialWeek && { included_meals: included }),
    ...(baselineCounts && { default_portions_by_day: baselineCounts }),
    ...(lunchRules && { default_lunch_styles: lunchRules }),
    ...(baseline && { default_week: baseline }),
    ...(previous.size > 0 && { previous_week_dish_ids: [...previous] }),
    mode: affordable ? 'varied_menu' : 'cheapest_possible',
    excluded: settings.exclusions,
    ...(calorieRange && { daily_kcal_target: target, daily_kcal_range: calorieRange }),
    ...(wellness && { daily_nutrition_target: wellness }),
    ...(reference && { day_reference: reference }),
    ...(readWishes && defaultReference && { default_day_reference: defaultReference }),
    wishes: settings.wishes,
  };
  let firstValid: { plan: Plan; deviation: number; nutritionGap: number; price: number; repeated: number } | undefined;
  const calorieScore = ({ nutrition }: ReturnType<typeof totals>) =>
    nutrition.reduce((sum, { kcal }) => sum + caloriePenalty(kcal, target), 0);
  function finish(plan: Plan, attempts: number) {
    if (settings.scenario === 'incomplete') {
      if (included.includes('dinner')) plan.days[0].dinner[0] = 'X01';
      if (hasLunch) plan.days[1].lunch[0] = 'X02';
    }
    if (settings.scenario === 'conflict') {
      const conflict = catalog.find(
        (d) => included.includes(d.meal) && !d.demoOnly && d.components.some((c) => settings.exclusions.includes(c))
      );
      if (conflict) plan.days[0][conflict.meal][0] = conflict.id;
    }
    if (settings.scenario === 'unavailable' && hasLunch) plan.days[0].lunch[0] = 'X03';
    plan.source.attempts = attempts;
    plan.source.seconds = Math.round((Date.now() - started) / 100) / 10;
    return plan;
  }
  function validateDays(result: { days: unknown }): PlanDay[] {
    return daysSchema.parse(result).days.map((day, i) => {
      if (day.day !== i + 1)
        throw new Error(`${dayNames[i]}: модель перепутала порядок дней меню`);
      const selected = { ...day };
      for (const meal of meals) {
        if ((day[meal].length > 0) !== included.includes(meal)) {
          const issue = included.includes(meal) ? 'нужно хотя бы одно блюдо' : 'приём отключён, нужен пустой список';
          throw new Error(`${dayNames[i]}, ${mealNames[meal].toLowerCase()}: ${issue}`);
        }
        selected[meal] = day[meal].map((id) => {
          if (!context.groups[meal].length && id === '__missing__')
            return context.fallback[meal].id;
          if (!context.groups[meal].some((d) => d.id === id)) {
            const prefix = `${dayNames[i]}, ${mealNames[meal].toLowerCase()}`;
            const dish = Object.hasOwn(byId, id) ? byId[id] : undefined;
            if (!dish)
              throw new Error(`${prefix}: модель выбрала блюдо, которого нет в каталоге`);
            if (matchingAllergens(dish, settings).length)
              throw new Error(`${prefix}: блюдо «${dish.name}» содержит отмеченный аллерген`);
            const conflicts = dish.components.filter((c) => settings.exclusions.includes(c));
            if (conflicts.length)
              throw new Error(
                `${prefix}: блюдо «${dish.name}» содержит исключённые продукты: ${conflicts.join(', ')}`
              );
            if (!dish.available) throw new Error(`${prefix}: блюдо «${dish.name}» закончилось`);
            if (!dish.ingredients || !dish.allergens)
              throw new Error(
                `${prefix}: у блюда «${dish.name}» неизвестны состав или аллергены, нельзя проверить исключения`
              );
            if (dish.meal !== meal)
              throw new Error(
                `${prefix}: блюдо «${dish.name}» относится к другому приёму пищи — «${mealNames[dish.meal]}»`
              );
            throw new Error(`${prefix}: модель выбрала блюдо, недоступное для обычного подбора`);
          }
          return id;
        });
      }
      return selected;
    });
  }
  for (let attempt = 1; attempt <= 2 && (attempt === 1 || canRetry()); attempt++) {
    try {
      const fastRequest = referenceSystem !== undefined && attempt === 1;
      const result = await ask({
        schema,
        system: fastRequest ? referenceSystem : system,
        reasoningEffort: fastRequest || timeLeft ? 'none' : mealModel.reasoningEffort,
        user: {
          ...user,
          catalog: modelCatalog.map((dish) => ({
            id: dish.id,
            name: dish.name,
            meal: dish.meal,
            ...(lunchRules && dish.meal === 'lunch' && { lunch_course: isSoup(dish) ? 'soup' : isMain(dish) ? 'main' : 'side' }),
            ...(requireDistinct && dish.meal === 'dinner' && {
              weight: dish.weight,
              dinner_style: isHeartyDinner(dish) ? 'main' : isLightDinner(dish) ? 'light' : 'other',
            }),
            ...(allowAdditions && isMealComplement(dish) && { can_complement: true }),
            price: dish.price,
            ...(!fastRequest && { ingredients: dish.ingredients }),
            kcal: dish.nutrition?.kcal ?? null,
            ...(wellness && dish.nutrition && {
              protein: dish.nutrition.protein, fat: dish.nutrition.fat, carbs: dish.nutrition.carbs,
            }),
          })),
          ...(attempt === 2 && {
            correction: `Исправь предыдущую ошибку: ${lastError}. Верни полное меню, сохрани пожелания, проверь суммы и порции.`,
          }),
        },
      });
      const decoded = responseSchema.parse(
        typeof result === 'string' ? JSON.parse(result) : result
      );
      const [reserve] = allowReserve ? decoded.reserve_day : [];
      const reserveDays = reserve && dayNames.map((_, index) => ({
        day: index + 1,
        breakfast: [...reserve.breakfast],
        lunch: [...reserve.lunch],
        dinner: [...reserve.dinner],
      }));
      let days: PlanDay[];
      let usedReserve = false;
      try {
        days = validateDays(decoded);
      } catch (error) {
        // A malformed main menu can still contain an independently usable reserve.
        if (!reference || !reserve || !reserveDays || !meals.every((meal) => {
          const dishes = reserve[meal].flatMap((id) => context.groups[meal].filter((dish) => dish.id === id));
          return dishes.length === defaultCounts[meal] &&
            dishes.length === reserve[meal].length &&
            dishes.reduce((sum, dish) => sum + dish.price, 0) === reference.price_by_meal[meal] &&
            dishes.reduce((sum, dish) => sum + (dish.nutrition?.kcal ?? 0), 0) === reference.kcal_by_meal[meal];
        })) throw error;
        days = reserveDays;
        usedReserve = true;
      }
      let plan = draft(
        days,
        usedReserve ? 'Использован запасной вариант рациона, предложенный моделью.' : decoded.comment
      );
      const styles = lunchRules && [...lunchRules];
      const counts = days.map((_, index) => baselineCounts ? { ...baselineCounts[index] } : ({
        ...defaultCounts,
        ...(styles && { lunch: styles[index] === 'soup-and-main' ? 2 : 1 }),
      }));
      const explicitMeals = new Set<string>();
      if (readWishes) {
        for (const override of [...decoded.portion_overrides].sort((a, b) => a.day - b.day)) {
          if (!included.includes(override.meal)) continue;
          if (override.count > context.groups[override.meal].length)
            throw new Error(`Недостаточно разных блюд для приёма «${mealNames[override.meal]}»`);
          for (const [index, dayCounts] of counts.entries()) {
            if (override.day === 0 || override.day === index + 1) {
              explicitMeals.add(`${index + 1}:${override.meal}`);
              dayCounts[override.meal] = override.count;
              if (styles && override.meal === 'lunch') {
                styles[index] = override.lunch_style && override.lunch_style !== 'default'
                  ? override.lunch_style
                  : override.count === 2 ? 'soup-and-main' : 'any';
              }
            }
          }
        }
      }
      const savings = readWishes && decoded.prefer_savings;
      const additions = new Set<string>();
      if (allowAdditions && !savings) {
        for (const { day, meal } of decoded.automatic_additions) {
          if (!included.includes(meal) || day > dayCount) continue;
          const key = `${day}:${meal}`;
          if (explicitMeals.has(key) || additions.has(key) || (meal === 'lunch' && styles?.[day - 1] !== 'soup-and-main'))
            throw new Error(`${dayNames[day - 1]}, ${mealNames[meal].toLowerCase()}: дополнительное блюдо не подходит к заданному составу`);
          additions.add(key);
          counts[day - 1][meal]++;
        }
      }
      function matchesComposition(ids: string[], day: number, meal: (typeof meals)[number]) {
        const dishes = ids.map(id => byId[id]);
        const extra = additions.has(`${day}:${meal}`) ? dishes.pop() : undefined;
        if (additions.has(`${day}:${meal}`) &&
            (!extra || !isMealComplement(extra) || (meal !== 'lunch' && dishes.some(isMealComplement)))) return false;
        return meal !== 'lunch' || !styles || matchesLunchStyle(dishes, styles[day - 1]);
      }
      if (canCompleteMenu) {
        const replacements = decoded.replacements.flatMap((value) => {
          const option = replacementSchema.safeParse(value);
          if (!option.success) return [];
          const { day, meal, dishes } = option.data;
          return day <= dayCount && dishes.length === counts[day - 1][meal] &&
            dishes.every((id) => context.groups[meal].some((dish) => dish.id === id)) &&
            matchesComposition(dishes, day, meal)
            ? [option.data]
            : [];
        });
        plan = chooseModelReplacements(plan, counts, replacements, savings, requireDistinct);
      }
      let prices = totals(plan);
      const needsReserve = prices.week > settings.budget || prices.week < minimumPrice || wrongMealSizes(plan.days, counts).length > 0;
      if (canCompleteMenu && reserve && reserveDays && (needsReserve || (target !== null && calorieScore(prices) > 0))) {
        const allowedReserve = meals.every((meal) =>
          reserve[meal].every((id) => context.groups[meal].some((dish) => dish.id === id))
        );
        if (allowedReserve) {
          const reservePlan = {
            ...plan,
            days: reserveDays,
          };
          const reservePrices = totals(reservePlan);
          if (reservePrices.week >= minimumPrice && reservePrices.week <= settings.budget &&
              !wrongMealSizes(reservePlan.days, counts).length &&
              (needsReserve || calorieScore(reservePrices) < calorieScore(prices))) {
            plan = reservePlan;
            if (!readWishes) plan.comment = 'Использован запасной вариант рациона, предложенный моделью.';
            prices = reservePrices;
          }
        }
      }
      if (context.minimum > settings.budget && prices.week !== context.minimum)
        throw new Error(
          `Бюджет ${settings.budget} ₽ ниже минимальной стоимости ${context.minimum} ₽, а модель не выбрала самый доступный рацион`
        );
      if (context.minimum <= settings.budget && prices.week > settings.budget)
        throw new Error(`Стоимость ${prices.week} ₽ выше бюджета ${settings.budget} ₽`);
      if (settings.scenario === 'normal' && prices.week < minimumPrice)
        throw new Error(`Минимальная стоимость рациона ${money(minimumPrice)}, сумма меню ${money(prices.week)}`);
      if (requireDistinct && prices.distinctDishes !== prices.count) {
        const ids = plan.days.flatMap(day => meals.flatMap(meal => day[meal]));
        const repeated = new Set(ids.filter((id, index) => ids.indexOf(id) !== index));
        throw new Error(`Блюда повторяются в рационе: ${[...repeated].map(id => byId[id].name).join(', ')}.`);
      }
      const [wrongSize] = wrongMealSizes(plan.days, counts);
      if (canCompleteMenu && wrongSize) {
        const { day, meal, expected, actual } = wrongSize;
        throw new Error(`${dayNames[day]}, ${mealNames[meal].toLowerCase()}: блюд ${actual}, требуется ${expected}`);
      }
      if (styles) {
        for (const day of plan.days) {
          for (const meal of meals) {
            if (additions.has(`${day.day}:${meal}`) && !matchesComposition(day[meal], day.day, meal))
              throw new Error(`${dayNames[day.day - 1]}, ${mealNames[meal].toLowerCase()}: подбери дополнение к основному блюду`);
          }
        }
        const wrongLunch = plan.days.findIndex(day => !matchesComposition(day.lunch, day.day, 'lunch'));
        if (wrongLunch !== -1) {
          const style = styles[wrongLunch];
          const expected = style === 'soup-and-main' ? 'один суп и одно второе' : style === 'soup' ? 'один суп' : 'блюда без супа';
          throw new Error(`${dayNames[wrongLunch]}, обед: подбери ${expected}`);
        }
      }
      if (target !== null && additions.size) {
        for (const [index, day] of plan.days.entries()) {
          const extraMeals = meals.filter(meal => additions.has(`${day.day}:${meal}`));
          const extraKcal = extraMeals.reduce((sum, meal) => sum + (byId[day[meal].at(-1)!].nutrition?.kcal ?? 0), 0);
          const { kcal } = prices.nutrition[index];
          if (caloriesOutsideRange(kcal, target) > caloriesOutsideRange(kcal - extraKcal, target)) {
            for (const meal of extraMeals) day[meal] = day[meal].slice(0, -1);
          }
        }
        prices = totals(plan);
      }
      if (requireDistinct) plan.budgetNote = budgetNote(settings, prices.week, savings);
      const repeated = previous.size ? planDishIds(plan).filter(id => previous.has(id)).length : 0;
      const deviation = canCompleteMenu && calorieRange ? calorieScore(prices) : 0;
      const nutritionGap = wellness ? prices.nutrition.reduce((sum, day) => sum + wellnessGap(day, wellness), 0) : 0;
      if (attempt === 1 && repeated) {
        firstValid = { plan, deviation, nutritionGap, price: prices.week, repeated };
        lastError = `Повторено блюд прошлой недели: ${repeated}. Замени как можно больше повторов подходящими новыми блюдами`;
        continue;
      }
      if (attempt === 1 && deviation > 0 && target !== null && calorieRange) {
        const outside = prices.nutrition.flatMap(({ kcal }, day) => caloriesOutsideRange(kcal, target) > 0
          ? [`${dayNames[day]}: ${kcal} ккал`]
          : []);
        firstValid = { plan, deviation, nutritionGap, price: prices.week, repeated };
        lastError = `Цель ${target} ккал, диапазон ${calorieRange.min}–${calorieRange.max} ккал. За пределами: ${outside.join(', ')}. Уменьши выход за границы по этим дням`;
        continue;
      }
      if (firstValid) {
        const priceDifference = savings ? firstValid.price - prices.week : compareBudgetPrices(firstValid.price, prices.week, settings.budget);
        if ((firstValid.repeated - repeated || firstValid.deviation - deviation || firstValid.nutritionGap - nutritionGap || priceDifference) < 0)
          return finish(firstValid.plan, attempt);
      }
      return finish(plan, attempt);
    } catch (error) {
      if (error instanceof PlanningError) {
        if (error.code === 'INCOMPLETE_RESPONSE') {
          lastError = 'Модель вернула неполный ответ';
          continue;
        }
        if (firstValid) return finish(firstValid.plan, attempt);
        throw error;
      }
      lastError =
        error instanceof z.ZodError
          ? formatFailure(error, dayNames)
          : error instanceof SyntaxError
            ? 'Модель вернула ответ, из которого нельзя прочитать список блюд'
            : error instanceof Error
              ? error.message.slice(0, 200)
              : 'Неверный формат меню';
    }
  }
  if (firstValid) return finish(firstValid.plan, attempts);
  throw new PlanningError(
    `Не удалось завершить подбор. ${lastError}. Попробуйте подобрать ещё раз.`,
    502,
    'INVALID_MODEL_RESULT'
  );
}
