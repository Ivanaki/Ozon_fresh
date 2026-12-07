import { useSyncExternalStore, type CSSProperties } from 'react';
import { CircleAlert, Moon, Plus, RefreshCw, Sun, Sunrise, Trash2 } from 'lucide-react';
import { caloriesOutsideRange, dailyKcalTolerance } from '../shared/calorieRange';
import { byId } from '../shared/catalog';
import { addCalendarDays } from '../shared/checkout';
import { dishNotices, type totals } from '../shared/plan';
import { rationDayNames } from '../shared/rationDates';
import { rationDeliveryDate, rationDeliveryIndices, type Ration } from './shop';
import { formatNumber, getIncludedMeals, mealNames, money, type Meal, type Plan } from '../shared/types';

export type MealDialog = {
  type: 'dish' | 'replace' | 'add';
  day: number;
  meal: Meal;
  dishIndex: number;
};

const mealBands = {
  breakfast: { title: 'Завтраки', Icon: Sunrise },
  lunch: { title: 'Обеды', Icon: Sun },
  dinner: { title: 'Ужины', Icon: Moon },
};

const phoneViewport = '(max-width: 700px)';
const expiryDateLabel = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});

function demoExpiryDate(deliveryDate: string, dishId: string, days = 2) {
  // Mock lots stay fresh through the day they are planned for.
  const dishSeed = Array.from(dishId).reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return addCalendarDays(deliveryDate, Math.max(days, 2 + dishSeed % 2));
}

function subscribeToViewport(onChange: () => void) {
  const query = window.matchMedia(phoneViewport);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

function isPhoneViewport() {
  return window.matchMedia(phoneViewport).matches;
}

export function WeekMenu({
  ration,
  plan,
  prices,
  activeDay,
  onDayChange,
  onDishAction,
  onRemoveDish,
}: {
  ration: Ration;
  plan: Plan;
  prices: ReturnType<typeof totals>;
  activeDay: number;
  onDayChange: (day: number) => void;
  onDishAction: (action: MealDialog) => void;
  onRemoveDish: (day: number, meal: Meal, dishIndex: number) => void;
}) {
  const isPhone = useSyncExternalStore(subscribeToViewport, isPhoneViewport);
  const included = getIncludedMeals(plan.settings);
  const dayNames = rationDayNames(plan.settings);
  const shortDays = rationDayNames(plan.settings, true);
  const short = plan.settings.shortOrder;
  const dayCountClass = 'ration-days-' + plan.days.length;

  function dayHeading(dayIndex: number) {
    return (
      <div className="day-heading" key={dayIndex}>
        <h2>{dayNames[dayIndex]}</h2>
        <span>
          {money(prices.days[dayIndex])}
          <small>за день</small>
        </span>
      </div>
    );
  }

  function dayNutrition(dayIndex: number) {
    const { complete, kcal, protein, fat, carbs } = prices.nutrition[dayIndex];
    const { dailyKcal, wellnessTargets } = plan.settings;
    const roundedKcal = Math.round(kcal);
    if (wellnessTargets) {
      const { kcal: targetKcal, protein: targetProtein, fat: targetFat, carbs: targetCarbs } = wellnessTargets;
      return (
        <p className="day-nutrition wellness-day">
          {!complete && <span>Часть данных отсутствует</span>}
          {isPhone && <span className="wellness-day-label">КБЖУ за день, факт / цель</span>}
          <span className="day-nutrition-energy">{formatNumber(roundedKcal)} / {formatNumber(targetKcal)} ккал</span>
          <span>Белки {Math.round(protein)} / {targetProtein} г</span>
          <span>Жиры {Math.round(fat)} / {targetFat} г</span>
          <span>Углеводы {Math.round(carbs)} / {targetCarbs} г</span>
        </p>
      );
    }
    const remaining = dailyKcal == null ? 0 : dailyKcal - kcal;
    const outsideRange = dailyKcal != null && caloriesOutsideRange(kcal, dailyKcal) > 0;
    return (
      <p className="day-nutrition">
        {complete ? '' : 'Известные КБЖУ: '}
        <span className="day-nutrition-energy">
          {dailyKcal == null ? formatNumber(roundedKcal) : `${roundedKcal}/${dailyKcal}`} ккал
        </span>
        {complete && dailyKcal != null && (
          <span>{outsideRange
            ? `${remaining > 0 ? 'До цели ' : 'Выше цели на '}${formatNumber(Math.abs(remaining))} ккал`
            : `В пределах ±${dailyKcalTolerance} ккал от цели`}</span>
        )}
        <span>Б {Math.round(protein)} · Ж {Math.round(fat)} · У {Math.round(carbs)} г</span>
        {!complete && <span>Часть данных отсутствует</span>}
      </p>
    );
  }

  function mealGroup(dayIndex: number, meal: Meal) {
    const dishIds = plan.days[dayIndex][meal];
    const dayName = dayNames[dayIndex];
    const mealName = mealNames[meal].toLowerCase();
    // The Wednesday delivery contains Thursday and Friday meals.
    const deliveryIndex = short ? rationDeliveryIndices(ration)[0] : dayIndex < 3 ? 0 : 1;
    const deliveryDate = rationDeliveryDate(ration, deliveryIndex);
    const mealDate = short && addCalendarDays(short.startDate, dayIndex);

    return (
      <div className="meal-group" key={isPhone ? meal : dayIndex} data-meal={meal}>
        <h3 className="meal-group-title">
          {isPhone ? mealNames[meal] : dayName}
          {isPhone && <span>Блюд: {dishIds.length}</span>}
        </h3>
        <ul className="meal-dishes" role="list">
          {dishIds.map((id, dishIndex) => {
            const dish = byId[id];
            const hasWarning = dishNotices(dish, plan.settings).length > 0;
            const metadataId = `dish-meta-${dayIndex}-${meal}-${id}`;
            const expiry = demoExpiryDate(deliveryDate, id);
            const expiryDate = mealDate && mealDate > expiry
              ? demoExpiryDate(deliveryDate, id, 3) : expiry;
            return (
              <li key={id}>
                <article
                  className={`dish-card ${hasWarning ? 'dish-warning' : ''}`}
                  data-day={dayIndex}
                  data-meal={meal}
                  data-dish={dish.id}
                >
                  <button
                    className="dish-open"
                    onClick={() => onDishAction({ type: 'dish', day: dayIndex, meal, dishIndex })}
                    aria-label={`Подробнее: ${dish.name}`}
                    aria-describedby={metadataId}
                  >
                    <div className="dish-image">
                      <img
                        src={dish.image}
                        alt={dish.name}
                        loading={dayIndex > 1 ? 'lazy' : 'eager'}
                      />
                      {hasWarning && (
                        <span className="dish-alert">
                          <CircleAlert size={16} />
                          Есть замечание
                        </span>
                      )}
                    </div>
                    <div className="dish-info">
                      <b className="dish-price">{money(dish.price)}</b>
                      <h4>{dish.name}</h4>
                      <div className="dish-meta" id={metadataId}>
                        <p className="dish-measurements">
                          <span>{dish.weight} г</span>
                          <span>{dish.nutrition ? `${dish.nutrition.kcal} ккал` : 'КБЖУ не указаны'}</span>
                        </p>
                        <p className="dish-expiry">
                          Годен до <time dateTime={expiryDate}>{expiryDateLabel.format(new Date(expiryDate))}</time>
                        </p>
                      </div>
                    </div>
                  </button>
                  <button
                    id={`replace-${dayIndex}-${meal}-${id}`}
                    className="replace-button"
                    aria-label={`Заменить: ${dayName}, ${mealName}${dishIndex ? `, ${dish.name}` : ''}`}
                    onClick={() => onDishAction({ type: 'replace', day: dayIndex, meal, dishIndex })}
                  >
                    <RefreshCw size={15} />
                    Заменить
                  </button>
                  {dishIds.length > 1 && (
                    <button
                      className="remove-dish"
                      aria-label={`Убрать: ${dayName}, ${mealName}, ${dish.name}`}
                      onClick={() => onRemoveDish(dayIndex, meal, dishIndex)}
                    >
                      <Trash2 size={14} /> Убрать
                    </button>
                  )}
                </article>
              </li>
            );
          })}
        </ul>
        <button
          id={`add-${dayIndex}-${meal}`}
          className="add-dish"
          aria-label={`Добавить блюдо: ${dayName}, ${mealName}`}
          onClick={() => onDishAction({ type: 'add', day: dayIndex, meal, dishIndex: 0 })}
        >
          <Plus size={16} /> Добавить блюдо
        </button>
      </div>
    );
  }

  if (isPhone) {
    return (
      <>
        <div className={'mobile-days ' + dayCountClass} role="tablist" aria-label="День рациона">
          {shortDays.map((day, i) => (
            <button
              role="tab"
              id={`day-tab-${i}`}
              aria-selected={activeDay === i}
              aria-controls={`day-panel-${i}`}
              tabIndex={activeDay === i ? 0 : -1}
              key={day}
              onClick={() => onDayChange(i)}
              onKeyDown={(e) => {
                if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
                  e.preventDefault();
                  const last = shortDays.length - 1;
                  const next =
                    e.key === 'Home'
                      ? 0
                      : e.key === 'End'
                        ? last
                        : (i + (e.key === 'ArrowRight' ? 1 : last)) % shortDays.length;
                  onDayChange(next);
                  document.getElementById(`day-tab-${next}`)?.focus();
                }
              }}
            >
              <b>{day}</b>
              <small>{money(prices.days[i])}</small>
            </button>
          ))}
        </div>
        <div>
          {plan.days.map((day, dayIndex) => (
            <section
              id={`day-panel-${dayIndex}`}
              aria-label={dayNames[dayIndex]}
              key={day.day}
              className={`day-column ${activeDay === dayIndex ? 'day-active' : ''}`}
            >
              {dayHeading(dayIndex)}
              {plan.settings.wellnessTargets && dayNutrition(dayIndex)}
              <div className="day-meals">{included.map((meal) => mealGroup(dayIndex, meal))}</div>
              {!plan.settings.wellnessTargets && dayNutrition(dayIndex)}
            </section>
          ))}
        </div>
      </>
    );
  }

  return (
    <div className={'week-menu-desktop ' + dayCountClass}>
      <div className="week-menu-row week-menu-days">
        {plan.days.map((_, dayIndex) => dayHeading(dayIndex))}
      </div>
      {included.map((meal) => {
        const { title, Icon } = mealBands[meal];
        const dishRowCount = Math.max(...plan.days.map((day) => day[meal].length));
        return (
          <section
            key={meal}
            className="week-meal-band"
            data-meal={meal}
            aria-labelledby={`week-meal-${meal}`}
          >
            <h2 id={`week-meal-${meal}`} className="week-meal-title">
              <Icon aria-hidden="true" size={19} /> {title}
            </h2>
            <div
              className="week-menu-row week-menu-dishes"
              style={{ '--meal-dish-rows': dishRowCount } as CSSProperties}
            >
              {plan.days.map((_, dayIndex) => mealGroup(dayIndex, meal))}
            </div>
          </section>
        );
      })}
      <section className="week-menu-nutrition" aria-labelledby="week-menu-nutrition-title">
        <h2 id="week-menu-nutrition-title">КБЖУ по дням</h2>
        {plan.settings.wellnessTargets && <p className="wellness-day-label">Факт / цель</p>}
        <div className="week-menu-row">
          {plan.days.map((day, dayIndex) => (
            <div key={day.day}>
              <h3>{dayNames[dayIndex]}</h3>
              {dayNutrition(dayIndex)}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
