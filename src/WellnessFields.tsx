import { Leaf } from 'lucide-react';
import {
  calculateWellness,
  wellnessDisclaimer,
  wellnessGoals,
  wellnessLimits,
  wellnessProfileSchema,
  type WellnessProfile,
} from '../shared/wellness';
import { formatNumber } from '../shared/types';

const goalLabels = { lose: 'Похудеть', maintain: 'Держать вес', gain: 'Набрать вес' };
const numberLabels = {
  heightCm: 'Рост, см',
  weightKg: 'Текущий вес, кг',
  age: 'Возраст, лет',
  weightChangeKg: 'На сколько кг?',
};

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
  const parsed = wellnessProfileSchema.safeParse({
    ...profile,
    weightChangeKg: profile.goal === 'maintain' ? undefined : profile.weightChangeKg,
  });
  const result = enabled && parsed.success ? calculateWellness(parsed.data) : undefined;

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
                  <option value="low">Мало двигаюсь</option>
                  <option value="moderate">Много хожу</option>
                  <option value="high">Тренировки или физический труд</option>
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
            {profile.goal && profile.goal !== 'maintain' && numberInput('weightChangeKg')}
            {result?.targets && (
              <div className="wellness-preview">
                {profile.goal !== 'maintain' && (
                  <p>Целевой вес <strong>{formatNumber(result.targetWeight)} кг</strong></p>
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
