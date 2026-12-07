import { useState } from 'react';
import { Leaf } from 'lucide-react';
import {
  calculateWellness,
  defaultWeeklyChangeKg,
  parseWellnessForm,
  wellnessDisclaimer,
  wellnessGoals,
  wellnessLimits,
  type WellnessProfile,
} from '../shared/wellness';
import { formatNumber } from '../shared/types';

const goalLabels = { lose: 'Похудеть', maintain: 'Держать вес', gain: 'Набрать вес' };
const activityLabels = {
  low: 'Почти весь день сижу',
  moderate: 'Подолгу стою',
  high: 'Много хожу',
  veryHigh: 'Тяжёлая физическая работа',
};
const numberLabels = {
  heightCm: 'Рост, см',
  weightKg: 'Текущий вес, кг',
  age: 'Возраст, лет',
  weightChangeKg: 'На сколько кг?',
};
export const formatGoalWeeks = new Intl.NumberFormat('ru-RU', {
  style: 'unit', unit: 'week', unitDisplay: 'long',
}).format;
const formatWeeklyChange = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format;

export function WellnessFields({
  enabled,
  profile,
  error,
  onToggle,
  onChange,
}: {
  enabled: boolean;
  profile: Partial<WellnessProfile>;
  error: string;
  onToggle: (enabled: boolean) => void;
  onChange: (profile: Partial<WellnessProfile>) => void;
}) {
  const [checkGoalWeeks, setCheckGoalWeeks] = useState(false);
  const parsed = parseWellnessForm(profile);
  const result = enabled && parsed.success ? calculateWellness(parsed.data) : undefined;
  const goalWeeksError = result?.field === 'goalWeeks' && (checkGoalWeeks || error) ? result.error : undefined;
  const goalWeeksHelp = goalWeeksError
    ? `wellness-weeks-help ${error ? 'wellness-error' : 'wellness-weeks-error'}`
    : 'wellness-weeks-help';

  function numberInput(field: keyof typeof numberLabels) {
    return (
      <label className="wellness-input" key={field}>
        {numberLabels[field]}
        <input
          name={field}
          type="number"
          inputMode={wellnessLimits[field].step === 1 ? 'numeric' : 'decimal'}
          {...wellnessLimits[field]}
          value={profile[field] ?? ''}
          required
          onChange={(e) => {
            const value = e.currentTarget.valueAsNumber;
            onChange({ ...profile, [field]: Number.isFinite(value) ? value : undefined });
          }}
        />
      </label>
    );
  }

  return (
    <div className="wellness">
      <label className="wellness-toggle">
        <Leaf size={21} aria-hidden="true" />
        <span>
          <strong id="wellness-title">Я слежу за питанием</strong>
          <small id="wellness-intro">Рассчитаем КБЖУ под вашу цель</small>
        </span>
        <input
          type="checkbox"
          name="wellness"
          role="switch"
          checked={enabled}
          aria-labelledby="wellness-title"
          aria-describedby="wellness-intro"
          aria-controls="wellness-fields"
          onChange={(e) => onToggle(e.currentTarget.checked)}
        />
      </label>
      <div id="wellness-fields" hidden={!enabled}>
        {enabled && (
          <fieldset className="wellness-fields" aria-describedby="wellness-help">
            <legend>Данные для расчёта</legend>
            <div className="wellness-grid">
              {numberInput('heightCm')}
              {numberInput('weightKg')}
              {numberInput('age')}
            </div>
            <div className="wellness-grid wellness-grid-selects">
              <label className="wellness-input">
                Пол для расчёта
                <select
                  name="wellness-sex"
                  required
                  value={profile.sex ?? ''}
                  onChange={(e) => onChange({ ...profile, sex: e.currentTarget.value as WellnessProfile['sex'] })}
                >
                  <option value="" disabled>Выберите</option>
                  <option value="female">Женский</option>
                  <option value="male">Мужской</option>
                </select>
              </label>
              <label className="wellness-input">
                Обычная активность
                <select
                  name="wellness-activity"
                  required
                  value={profile.activity ?? ''}
                  onChange={(e) => onChange({ ...profile, activity: e.currentTarget.value as WellnessProfile['activity'] })}
                >
                  <option value="" disabled>Выберите</option>
                  {Object.entries(activityLabels).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </label>
            </div>
            <fieldset className="wellness-goals">
              <legend>Цель</legend>
              <div className="wellness-goal-options">
                {wellnessGoals.map((goal) => (
                  <label key={goal}>
                    <input
                      type="radio"
                      name="wellness-goal"
                      value={goal}
                      required
                      checked={profile.goal === goal}
                      onChange={() => onChange({ ...profile, goal })}
                    />
                    {goalLabels[goal]}
                  </label>
                ))}
              </div>
            </fieldset>
            {profile.goal && profile.goal !== 'maintain' && (
              <>
                <div className="wellness-grid wellness-grid-goal">
                  {numberInput('weightChangeKg')}
                  <label className="wellness-input">
                    Желаемый срок, недель
                    <input
                      name="goalWeeks"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      step={1}
                      aria-describedby={goalWeeksHelp}
                      aria-invalid={Boolean(goalWeeksError)}
                      value={profile.goalWeeks ?? ''}
                      onBlur={() => setCheckGoalWeeks(true)}
                      onChange={(e) => {
                        const value = e.currentTarget.valueAsNumber;
                        setCheckGoalWeeks(false);
                        onChange({ ...profile, goalWeeks: Number.isFinite(value) ? value : undefined });
                      }}
                    />
                  </label>
                </div>
                <p id="wellness-weeks-help" className="wellness-note">
                  Укажите срок, чтобы пересчитать КБЖУ. Если оставить поле пустым, возьмём темп до {formatNumber(defaultWeeklyChangeKg)} кг в неделю.
                </p>
                {goalWeeksError && !error && (
                  <p id="wellness-weeks-error" className="wellness-error" role="status">{goalWeeksError}</p>
                )}
              </>
            )}
            {result?.targets && (
              <div className="wellness-preview">
                {result.estimate && (
                  <p>
                    Целевой вес <strong>{formatNumber(result.targetWeight)} кг</strong> примерно через{' '}
                    <strong>{formatGoalWeeks(result.estimate.weeks)}</strong>
                    <span className="wellness-estimate-pace">
                      Темп расчёта {result.estimate.weeklyChangeKg < 0.01 ? 'менее 0,01' : formatWeeklyChange(result.estimate.weeklyChangeKg)} кг в неделю. Срок может меняться.
                    </span>
                  </p>
                )}
                <output aria-live="off">
                  <strong>{formatNumber(result.targets.kcal)} ккал</strong> на день
                  <span>Б {result.targets.protein} г · Ж {result.targets.fat} г · У {result.targets.carbs} г</span>
                </output>
              </div>
            )}
            {error && <p id="wellness-error" className="wellness-error" role="alert" tabIndex={-1}>{error}</p>}
            <p id="wellness-help" className="wellness-note">
              КБЖУ на весь день. Расчёт для взрослых вне беременности и грудного вскармливания.
              <span>{wellnessDisclaimer}</span>
            </p>
          </fieldset>
        )}
      </div>
    </div>
  );
}
