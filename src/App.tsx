import { useEffect, useRef, useState, type ReactNode, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Clock3,
  CookingPot,
  Home,
  Leaf,
  MapPin,
  MonitorPlay,
  PackageCheck,
  RefreshCw,
  Settings2,
  ShieldCheck,
  ShoppingBasket,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Truck,
  Utensils,
  X,
} from 'lucide-react';
import { catalog, byId, catalogVersion } from '../shared/catalog';
import {
  alternatives,
  dishNotices,
  noticeLabel,
  planNotices,
  replaceDish,
  totals,
} from '../shared/plan';
import {
  address,
  dayNames,
  defaultSettings,
  exclusions,
  mealNames,
  meals,
  money,
  shortDays,
  type Dish,
  type Exclusion,
  type Meal,
  type Notice,
  type Plan,
  type Scenario,
  type Settings,
} from '../shared/types';

type Stage = 'home' | 'form' | 'menu' | 'review' | 'confirmed';
type DialogState =
  | { type: 'dish' | 'replace'; day: number; meal: Meal }
  | { type: 'presenter' }
  | { type: 'regenerate' }
  | null;
const storageKey = 'fresh-week-v1';
interface Saved {
  version: string;
  stage: Stage;
  settings: Settings;
  plan: Plan | null;
  confirmedAt: string | null;
}
function load(): Saved {
  const empty: Saved = {
    version: catalogVersion,
    stage: 'home',
    settings: { ...defaultSettings },
    plan: null,
    confirmedAt: null,
  };
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return empty;
    const data = JSON.parse(raw) as Saved;
    if (
      data.version !== catalogVersion ||
      !['home', 'form', 'menu', 'review', 'confirmed'].includes(data.stage)
    )
      return empty;
    const s = data.settings;
    if (
      !s ||
      !Number.isInteger(s.budget) ||
      s.budget < 300 ||
      s.budget > 15000 ||
      typeof s.wishes !== 'string' ||
      !Array.isArray(s.exclusions) ||
      s.exclusions.some((x) => !exclusions.includes(x)) ||
      !['normal', 'incomplete', 'conflict', 'budget', 'unavailable'].includes(s.scenario)
    )
      return empty;
    if (data.plan) {
      const p = data.plan;
      if (
        p.settings === undefined ||
        !Array.isArray(p.days) ||
        p.days.length !== 5 ||
        p.days.some(
          (d, i) => d.day !== i + 1 || meals.some((m) => !byId[d[m]] || byId[d[m]].meal !== m)
        ) ||
        !p.source ||
        typeof p.comment !== 'string' ||
        !Array.isArray(p.settings.exclusions)
      )
        return empty;
    } else if (['menu', 'review', 'confirmed'].includes(data.stage)) data.stage = 'home';
    return data;
  } catch {
    return empty;
  }
}

function Modal({
  children,
  onClose,
  label,
  wide = false,
}: {
  children: ReactNode;
  onClose: () => void;
  label: string;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => {
      el.close();
    };
  }, []);
  return (
    <dialog
      className={`modal ${wide ? 'modal-wide' : ''}`}
      ref={ref}
      aria-label={label}
      onClose={onClose}
    >
      <button
        type="button"
        className="close-modal icon-button"
        aria-label="Закрыть"
        autoFocus
        onClick={() => ref.current?.close()}
      >
        <X size={22} />
      </button>
      {children}
    </dialog>
  );
}
function Notices({ notices, onSelect }: { notices: Notice[]; onSelect?: (n: Notice) => void }) {
  return (
    <ul className="notice-list">
      {notices.map((n, i) => (
        <li key={`${n.code}-${n.day}-${n.meal}-${i}`}>
          <CircleAlert size={18} />
          <div>
            <strong>{noticeLabel(n)}</strong>
            <p>{n.message}</p>
            {onSelect && n.meal && n.day !== undefined && (
              <button className="text-button" onClick={() => onSelect(n)}>
                Посмотреть и заменить
                <ChevronRight size={15} />
              </button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
function DeliveryCards({ plan }: { plan: Plan }) {
  const prices = totals(plan);
  return (
    <div className="delivery-grid">
      {[
        [0, 3],
        [3, 5],
      ].map(([from, to], i) => (
        <section className="delivery-card" key={from}>
          <div className="delivery-top">
            <span className="delivery-icon">
              <Truck size={22} />
            </span>
            <span className="free-label">Без доплаты</span>
          </div>
          <h3>{i === 0 ? 'Понедельник' : 'Среда'}</h3>
          <p>Еда на {i === 0 ? 'понедельник–среду' : 'четверг–пятницу'}</p>
          <div className="delivery-bottom">
            <span>{(to - from) * 3} блюд</span>
            <b>{money(prices.days.slice(from, to).reduce((a, b) => a + b, 0))}</b>
          </div>
        </section>
      ))}
    </div>
  );
}
const scenarioNames: Record<Scenario, string> = {
  normal: 'Обычный подбор',
  incomplete: 'Неполные данные',
  conflict: 'Конфликт с исключением',
  budget: 'Недостаточный бюджет',
  unavailable: 'Блюдо закончилось',
};

export default function App({ onPhonePreview }: { onPhonePreview?: () => void }) {
  const [initial] = useState(load);
  const [stage, setStage] = useState<Stage>(initial.stage);
  const [settings, setSettings] = useState<Settings>(initial.settings);
  const [plan, setPlan] = useState<Plan | null>(initial.plan);
  const [confirmedAt, setConfirmedAt] = useState<string | null>(initial.confirmedAt);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [activeDay, setActiveDay] = useState(0);
  const [loading, setLoading] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');
  const [storageError, setStorageError] = useState(false);
  const [toast, setToast] = useState('');
  const [demoScenario, setDemoScenario] = useState<Scenario>('normal');
  const busyRef = useRef(false);
  const savedRef = useRef<Saved>(initial);
  const requestRef = useRef<AbortController | null>(null);
  const pageHeading = useRef<HTMLHeadingElement>(null);
  const prices = plan ? totals(plan) : null;
  const notices = plan ? planNotices(plan) : [];

  useEffect(() => {
    const value = { version: catalogVersion, stage, settings, plan, confirmedAt };
    savedRef.current = value;
    try {
      localStorage.setItem(storageKey, JSON.stringify(value));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, [stage, settings, plan, confirmedAt]);
  useEffect(() => {
    if (!loading) return;
    const timer = setInterval(() => setElapsed((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [loading]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 4000);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [stage]);
  useEffect(() => () => requestRef.current?.abort(), []);

  function go(next: Stage) {
    setError('');
    setStage(next);
  }
  function openForm() {
    go('form');
  }
  async function generate(next = settings) {
    if (busyRef.current) return;
    busyRef.current = true;
    setLoading(true);
    setElapsed(0);
    setError('');
    setDialog(null);
    setStage('form');
    const controller = new AbortController();
    requestRef.current = controller;
    const timer = setTimeout(() => controller.abort(), 100000);
    try {
      const response = await fetch('/api/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(next),
        signal: controller.signal,
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Подбор не выполнен. Попробуйте ещё раз.');
      setPlan(body as Plan);
      setSettings(next);
      setConfirmedAt(null);
      setActiveDay(0);
      setStage('menu');
    } catch (err) {
      if (!controller.signal.aborted)
        setError(err instanceof Error ? err.message : 'Проверьте подключение и повторите подбор.');
      else setError('Время ожидания истекло. Проверьте интернет и повторите подбор.');
    } finally {
      clearTimeout(timer);
      requestRef.current = null;
      busyRef.current = false;
      setLoading(false);
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    if (plan) setDialog({ type: 'regenerate' });
    else void generate();
  }
  function applyReplacement(day: number, meal: Meal, id: string) {
    if (!plan) return;
    const previous = byId[plan.days[day][meal]];
    const next = replaceDish(plan, day, meal, id);
    setPlan(next);
    setConfirmedAt(null);
    if (stage === 'confirmed') setStage('menu');
    setDialog(null);
    setToast(
      `${mealNames[meal]} заменён. Стоимость недели: ${money(totals(next).week)} (${byId[id].price - previous.price > 0 ? '+' : ''}${byId[id].price - previous.price} ₽).`
    );
  }
  function startScenario() {
    const next: Settings = {
      budget: demoScenario === 'budget' ? 1800 : 4000,
      exclusions:
        demoScenario === 'conflict'
          ? ['яйца', 'молоко', 'рыба', 'орехи']
          : demoScenario === 'incomplete'
            ? ['орехи']
            : [],
      wishes: 'Разнообразные завтраки, сытные обеды и ужины с овощами.',
      scenario: demoScenario,
    };
    setSettings(next);
    void generate(next);
  }
  function reset() {
    setPlan(null);
    setSettings({ ...defaultSettings });
    setConfirmedAt(null);
    setStage('home');
    setDialog(null);
    setError('');
    setToast('Демонстрация сброшена. Можно начать сначала.');
  }
  const openNotice = (n: Notice) => {
    if (n.day !== undefined && n.meal) {
      setActiveDay(n.day);
      setDialog({ type: 'dish', day: n.day, meal: n.meal });
    }
  };

  return (
    <div className={`app stage-${stage}`}>
      <a className="skip-link" href="#main-content">
        Перейти к содержимому
      </a>
      <header className="site-header">
        <div className="desktop-header wrap">
          <button className="brand" aria-label="Ozon Fresh — главная" onClick={() => go('home')}>
            <span>OZON</span>
            <em>
              fresh
              <span className="brand-leaf" />
            </em>
          </button>
          <div className="header-product">
            <Utensils size={20} />
            <div>
              <strong>Готовая еда</strong>
              <span>Ваши будни со вкусом</span>
            </div>
          </div>
          <div className="header-address">
            <MapPin size={19} />
            <span>
              {address}
              <small>Адрес для демонстрации</small>
            </span>
          </div>
          {onPhonePreview && (
            <button className="phone-preview-button" onClick={onPhonePreview} disabled={loading}>
              <Smartphone size={20} />
              <span>Телефонная версия</span>
            </button>
          )}
        </div>
        <div className="mobile-header">
          <button className="mobile-brand" onClick={() => go('home')} aria-label="Fresh — главная">
            <span className="fresh-icon">
              <Leaf size={23} />
            </span>
            <span>
              <b>
                fresh <span>· готовая еда</span>
              </b>
              <small>Тверская улица, 12, стр. 2</small>
            </span>
          </button>
          <span className="demo-tag">Демо</span>
        </div>
        <nav className="top-nav wrap" aria-label="Разделы">
          <button className={stage === 'home' ? 'active' : ''} onClick={() => go('home')}>
            <Leaf size={17} />
            Ozon fresh
          </button>
          <button
            className={stage !== 'home' ? 'active' : ''}
            onClick={() => go(plan ? 'menu' : 'form')}
          >
            <Utensils size={17} />
            Рацион на неделю<span className="new-tag">Новое</span>
          </button>
          <span className="nav-note">Учебная демонстрация</span>
        </nav>
      </header>

      <main id="main-content" className="wrap main-content">
        {storageError && (
          <div className="notice-banner" role="status">
            <CircleAlert size={19} />
            <span>Браузер не разрешает сохранять данные. Меню доступно до закрытия страницы.</span>
          </div>
        )}
        {stage === 'home' && (
          <>
            <div className="page-intro">
              <h1 ref={pageHeading}>Ozon fresh</h1>
              <span>Готовим мы. Живёте вы.</span>
            </div>
            {plan && (
              <button
                className="resume-banner"
                onClick={() => go(confirmedAt ? 'confirmed' : 'menu')}
              >
                <PackageCheck size={24} />
                <span>
                  <strong>Ваш рацион сохранён</strong>
                  <small>15 блюд · {money(prices!.week)}</small>
                </span>
                <span>
                  Продолжить
                  <ChevronRight size={20} />
                </span>
              </button>
            )}
            <section className="hero panel">
              <div className="hero-copy">
                <span className="hero-label">
                  <Sparkles size={16} />
                  Рацион на неделю
                </span>
                <h2>
                  Будни заняты.
                  <br />
                  Меню уже готово.
                </h2>
                <p>
                  Завтраки, обеды и ужины на 5 дней.
                  <br />
                  Подберём под ваш вкус и бюджет.
                </p>
                <button className="primary large" onClick={openForm}>
                  Собрать мой рацион
                  <ArrowRight size={20} />
                </button>
                <span className="hero-footnote">15 готовых блюд · 2 доставки без доплаты</span>
              </div>
              <div className="hero-art" aria-label="Готовые блюда для вашей недели">
                <div className="hero-circle" />
                <img
                  className="hero-dish main-dish"
                  src="/images/salad.webp"
                  alt="Свежий салат в тарелке"
                  fetchPriority="high"
                />
                <img
                  className="hero-dish breakfast-dish"
                  src="/images/pancakes.webp"
                  alt="Готовый завтрак"
                />
                <span className="food-sticker">
                  Вкусно.
                  <br />
                  Каждый день.
                </span>
                <span className="hero-price">
                  <small>Ваш ориентир на неделю</small>
                  <b>4 000 ₽</b>
                </span>
                <span className="fresh-word">fresh</span>
              </div>
            </section>
            <div className="benefit-strip">
              <div>
                <Clock3 />
                <span>
                  <b>Без готовки</b>
                  <small>Только разогреть и наслаждаться</small>
                </span>
              </div>
              <div>
                <SlidersHorizontal />
                <span>
                  <b>По вашему вкусу</b>
                  <small>Любое блюдо можно заменить</small>
                </span>
              </div>
              <div>
                <Truck />
                <span>
                  <b>Свежая еда в два этапа</b>
                  <small>В понедельник и среду, без доплаты</small>
                </span>
              </div>
            </div>
            <section className="panel taste-section">
              <div className="section-heading">
                <div>
                  <h2>Вся неделя — на ваш вкус</h2>
                  <p>Готовая еда для каждого момента дня</p>
                </div>
                <button className="text-button" onClick={openForm}>
                  Выбрать своё
                  <ChevronRight size={18} />
                </button>
              </div>
              <div className="taste-grid">
                {[
                  {
                    image: 'pancakes',
                    title: 'Завтраки',
                    text: 'Хорошее начало дня',
                    meal: 'breakfast',
                  },
                  {
                    image: 'chicken',
                    title: 'Сытные обеды',
                    text: 'Сил хватит на всё',
                    meal: 'lunch',
                  },
                  {
                    image: 'salad',
                    title: 'Ужины с овощами',
                    text: 'Вечер без хлопот',
                    meal: 'dinner',
                  },
                ].map((item, i) => (
                  <button key={item.meal} className={`taste-tile taste-${i}`} onClick={openForm}>
                    <span>
                      <b>{item.title}</b>
                      <small>{item.text}</small>
                    </span>
                    <img src={`/images/${item.image}.webp`} alt="" loading="lazy" />
                    <span className="tile-arrow">
                      <ArrowRight size={20} />
                    </span>
                  </button>
                ))}
              </div>
            </section>
            <section className="how-section">
              <h2>От «что поесть?» до готовой недели</h2>
              <div className="how-grid">
                {[
                  { title: 'Расскажите о себе', text: 'Укажите бюджет, исключения и пожелания.' },
                  {
                    title: 'Выберите свою неделю',
                    text: 'Посмотрите меню и замените то, что хочется.',
                  },
                  {
                    title: 'Встречайте доставки',
                    text: 'Один рацион. Две доставки. Никакой подписки.',
                  },
                ].map((x, i) => (
                  <div key={x.title}>
                    <span className="step-number">{i + 1}</span>
                    <h3>{x.title}</h3>
                    <p>{x.text}</p>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}

        {stage !== 'home' && (
          <>
            <div className="breadcrumb">
              <button onClick={() => go('home')}>Ozon fresh</button>
              <ChevronRight size={13} />
              <span>Рацион на неделю</span>
            </div>
            <div className="steps" aria-label="Этапы подбора">
              {['Ваши предпочтения', 'Меню на 5 дней', 'Две доставки'].map((name, i) => {
                const current = stage === 'form' ? 0 : stage === 'menu' ? 1 : 2;
                return (
                  <span
                    key={name}
                    className={i === current ? 'current' : i < current ? 'done' : ''}
                  >
                    <i>{i < current ? <Check size={14} /> : i + 1}</i>
                    {name}
                    {i < 2 && <ChevronRight size={15} />}
                  </span>
                );
              })}
            </div>
          </>
        )}

        {stage === 'form' && !loading && (
          <div className="settings-layout">
            <section className="settings-story panel">
              <span className="hero-label">
                <Leaf size={16} />
                Подстроимся под вас
              </span>
              <h1>
                Что вам
                <br />
                по вкусу?
              </h1>
              <p>
                Всего несколько деталей —<br />и мы соберём вашу неделю.
              </p>
              <img src="/images/bowl.webp" alt="Готовый боул с овощами" />
              <div className="story-facts">
                <span>
                  <CheckCircle2 size={18} />5 будних дней, 15 блюд
                </span>
                <span>
                  <CheckCircle2 size={18} />
                  Любое блюдо можно заменить
                </span>
                <span>
                  <CheckCircle2 size={18} />2 доставки без доплаты
                </span>
              </div>
            </section>
            <form className="settings-form panel" onSubmit={submit}>
              <div className="section-heading">
                <h2>Ваши предпочтения</h2>
                <span className="subtle">На одного человека</span>
              </div>
              <label className="field-label" htmlFor="budget">
                Бюджет на всю неделю
              </label>
              <p className="field-help">
                На 5 дней. Стоимость дней может отличаться, до 1 000 ₽ в день.
              </p>
              <div className="budget-input">
                <input
                  id="budget"
                  type="number"
                  inputMode="numeric"
                  min="300"
                  max="15000"
                  step="1"
                  required
                  value={settings.budget || ''}
                  onChange={(e) => setSettings({ ...settings, budget: Number(e.target.value) })}
                />
                <span>₽ / 5 дней</span>
              </div>
              <div className="budget-presets">
                {[3500, 4000, 4500, 5000].map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={settings.budget === n ? 'chosen' : ''}
                    onClick={() => setSettings({ ...settings, budget: n })}
                  >
                    {money(n)}
                  </button>
                ))}
              </div>
              <fieldset className="exclusion-fieldset">
                <legend>Что исключить?</legend>
                <p className="field-help">Эти компоненты не должны входить в состав блюд.</p>
                <div className="exclusion-chips">
                  {exclusions.map((x) => (
                    <label key={x} className={settings.exclusions.includes(x) ? 'checked' : ''}>
                      <input
                        type="checkbox"
                        aria-label={x[0].toUpperCase() + x.slice(1)}
                        checked={settings.exclusions.includes(x)}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            exclusions: e.target.checked
                              ? [...settings.exclusions, x]
                              : settings.exclusions.filter((y) => y !== x),
                          })
                        }
                      />
                      {settings.exclusions.includes(x) ? (
                        <Check size={16} />
                      ) : (
                        <span className="chip-plus" aria-hidden="true">
                          +
                        </span>
                      )}
                      {x[0].toUpperCase() + x.slice(1)}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="field-label" htmlFor="wishes">
                Какие блюда вам нравятся? <span>Необязательно</span>
              </label>
              <textarea
                id="wishes"
                maxLength={800}
                rows={3}
                placeholder="Например, кашу на завтрак и салаты на ужин. Не люблю острое."
                value={settings.wishes}
                onChange={(e) => setSettings({ ...settings, wishes: e.target.value })}
              />
              <div className="textarea-help">
                <span>Пожелания учитывает ИИ. Строгие исключения выберите выше.</span>
                <span>{settings.wishes.length}/800</span>
              </div>
              {settings.scenario !== 'normal' && (
                <div className="scenario-tag">
                  <MonitorPlay size={16} />
                  Сценарий показа: {scenarioNames[settings.scenario]}
                  <button
                    type="button"
                    onClick={() => setSettings({ ...settings, scenario: 'normal' })}
                    aria-label="Обычный сценарий"
                  >
                    <X size={15} />
                  </button>
                </div>
              )}
              {error && (
                <div className="error-box" role="alert">
                  <CircleAlert size={22} />
                  <div>
                    <b>Не удалось собрать рацион</b>
                    <p>{error}</p>
                  </div>
                </div>
              )}
              <button type="submit" className="primary large full">
                <Sparkles size={19} />
                {error ? 'Повторить подбор' : plan ? 'Подобрать заново' : 'Подобрать мой рацион'}
                <ArrowRight size={20} />
              </button>
              {plan && (
                <button
                  type="button"
                  className="text-button back-to-menu"
                  onClick={() => go('menu')}
                >
                  <ArrowLeft size={16} />
                  Вернуться к сохранённому меню
                </button>
              )}
              <p className="privacy-note">
                <ShieldCheck size={15} />
                Настройки и меню сохраняются только в вашем браузере.
              </p>
            </form>
          </div>
        )}

        {loading && (
          <section className="loading-panel panel" aria-live="polite" aria-busy="true">
            <div className="plate-loader">
              <img src="/images/salad.webp" alt="" />
              <span>
                <Sparkles size={24} />
              </span>
            </div>
            <span className="hero-label">Немного заботы о вашей неделе</span>
            <h1>Собираем вкусный план</h1>
            <p>
              {elapsed < 4
                ? 'Передаём ваши предпочтения и подходящие блюда модели.'
                : elapsed < 10
                  ? 'Модель выбирает завтраки, обеды и ужины.'
                  : 'Ждём ответ модели и проверяем состав и стоимость.'}
            </p>
            <div className="loading-days">
              {shortDays.map((d, i) => (
                <span key={d} className={`loading-day delay-${i}`}>
                  {d}
                  <Utensils size={18} />
                </span>
              ))}
            </div>
            <p className="loading-note">
              Настоящий подбор обычно занимает несколько секунд.
              <br />
              {elapsed >= 20
                ? 'Сейчас ответ занимает дольше обычного. Не закрывайте страницу.'
                : 'Проверим 15 блюд и пересчитаем всё до рубля.'}
            </p>
          </section>
        )}

        {stage === 'menu' && plan && prices && (
          <>
            <div className="menu-heading">
              <div>
                <span className="small-fresh-label">
                  <CheckCircle2 size={16} />
                  Ваша неделя готова
                </span>
                <h1>Пять дней. Всё вкусное.</h1>
                <p>Меняйте блюда, а мы сразу пересчитаем стоимость.</p>
              </div>
              <button className="secondary" onClick={openForm}>
                <Settings2 size={18} />
                Изменить настройки
              </button>
            </div>
            <div className="plan-meta">
              <span>
                <ShoppingBasket size={16} />
                {money(plan.settings.budget)} на неделю
              </span>
              <span>
                <Truck size={17} />2 доставки без доплаты
              </span>
              {plan.settings.exclusions.length > 0 && (
                <span>
                  <ShieldCheck size={16} />
                  Исключено: {plan.settings.exclusions.join(', ')}
                </span>
              )}
              <span className="saved-meta">
                <Check size={15} />
                Сохранено в браузере
              </span>
            </div>
            {plan.settings.scenario !== 'normal' && (
              <div className="scenario-tag">
                <MonitorPlay size={16} />
                Сценарий показа: {scenarioNames[plan.settings.scenario]}. Проблемные блюда добавлены
                после ИИ-подбора.
              </div>
            )}
            <div className="ai-comment">
              <Sparkles size={21} />
              <p>
                {notices.length
                  ? 'Меню заполнено на все 5 дней. Проверьте замечания ниже: для проблемных блюд можно выбрать замену.'
                  : plan.changes
                    ? 'Вы внесли замены в меню. Стоимость недели и соответствие исключениям пересчитаны.'
                    : plan.comment}
              </p>
            </div>
            {notices.length > 0 && (
              <details className="warning-summary" open>
                <summary>
                  <CircleAlert size={20} />
                  <strong>Есть замечания: {notices.length}</strong>
                  <span>Проверьте перед подтверждением</span>
                </summary>
                <Notices notices={notices} onSelect={openNotice} />
              </details>
            )}
            <div className="mobile-days" role="tablist" aria-label="День рациона">
              {shortDays.map((day, i) => (
                <button
                  role="tab"
                  id={`day-tab-${i}`}
                  aria-selected={activeDay === i}
                  aria-controls={`day-panel-${i}`}
                  tabIndex={activeDay === i ? 0 : -1}
                  key={day}
                  onClick={() => setActiveDay(i)}
                  onKeyDown={(e) => {
                    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
                      e.preventDefault();
                      const next =
                        e.key === 'Home'
                          ? 0
                          : e.key === 'End'
                            ? 4
                            : (i + (e.key === 'ArrowRight' ? 1 : 4)) % 5;
                      setActiveDay(next);
                      document.getElementById(`day-tab-${next}`)?.focus();
                    }
                  }}
                >
                  <b>{day}</b>
                  <small>{money(prices.days[i])}</small>
                </button>
              ))}
            </div>
            <div className="week-grid">
              {plan.days.map((day, dayIndex) => (
                <section
                  id={`day-panel-${dayIndex}`}
                  aria-label={dayNames[dayIndex]}
                  key={day.day}
                  className={`day-column ${activeDay === dayIndex ? 'day-active' : ''}`}
                >
                  <div className="day-heading">
                    <h2>{dayNames[dayIndex]}</h2>
                    <span className={prices.days[dayIndex] > 1000 ? 'red-text' : ''}>
                      {money(prices.days[dayIndex])}
                      <small>за день</small>
                    </span>
                  </div>
                  <div className="day-meals">
                    {meals.map((meal) => {
                      const dish = byId[day[meal]],
                        issues = dishNotices(dish, plan.settings);
                      return (
                        <article
                          className={`dish-card ${issues.length ? 'dish-warning' : ''}`}
                          key={meal}
                          data-day={dayIndex}
                          data-meal={meal}
                          data-dish={dish.id}
                        >
                          <div className="meal-label">
                            {mealNames[meal]}
                            <span>
                              {meal === 'breakfast'
                                ? 'Начните день вкусно'
                                : meal === 'lunch'
                                  ? 'Время подкрепиться'
                                  : 'Вечер для себя'}
                            </span>
                          </div>
                          <button
                            className="dish-open"
                            onClick={() => setDialog({ type: 'dish', day: dayIndex, meal })}
                            aria-label={`Подробнее: ${dish.name}`}
                          >
                            <div className="dish-image">
                              <img
                                src={dish.image}
                                alt={dish.name}
                                loading={dayIndex > 1 ? 'lazy' : 'eager'}
                              />
                              {issues.length > 0 && (
                                <span className="dish-alert">
                                  <CircleAlert size={16} />
                                  Есть замечание
                                </span>
                              )}
                            </div>
                            <div className="dish-info">
                              <b className="dish-price">{money(dish.price)}</b>
                              <h3>{dish.name}</h3>
                              <p>
                                {dish.weight} г <span>·</span>{' '}
                                {dish.nutrition ? `${dish.nutrition.kcal} ккал` : 'КБЖУ не указаны'}
                              </p>
                            </div>
                          </button>
                          <button
                            className="replace-button"
                            aria-label={`Заменить: ${dayNames[dayIndex]}, ${mealNames[meal].toLowerCase()}`}
                            onClick={() => setDialog({ type: 'replace', day: dayIndex, meal })}
                          >
                            <RefreshCw size={15} />
                            Заменить
                          </button>
                        </article>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
            <div className="menu-delivery-note">
              <Truck size={20} />
              <span>
                <b>Свежая еда — в два этапа</b>Понедельник: на Пн–Ср. Среда: на Чт–Пт. Обе доставки
                без доплаты.
              </span>
            </div>
            <div className="menu-total-bar">
              <div>
                <span>15 блюд на 5 дней</span>
                <strong
                  className={prices.week > plan.settings.budget ? 'red-text' : ''}
                  data-testid="week-total"
                >
                  {money(prices.week)}
                </strong>
                <small>
                  {prices.week <= plan.settings.budget
                    ? `На ${money(plan.settings.budget - prices.week)} ниже бюджета`
                    : `На ${money(prices.week - plan.settings.budget)} выше бюджета`}
                </small>
              </div>
              <button className="primary" onClick={() => go('review')}>
                К двум доставкам
                <ArrowRight size={19} />
              </button>
            </div>
            <p className="model-source">
              Подобрано настоящей моделью GPT-OSS 120B · {plan.source.seconds} с
              {plan.changes ? ` · Заменено блюд: ${plan.changes}` : ''}
            </p>
          </>
        )}

        {(stage === 'review' || stage === 'confirmed') && plan && prices && (
          <div className="review-layout">
            <div>
              {stage === 'confirmed' ? (
                <section className="confirmation-hero panel">
                  <div className="confirmation-check">
                    <Check size={34} />
                  </div>
                  <span className="small-fresh-label">Демонстрация завершена</span>
                  <h1>Неделя под заботой.</h1>
                  <p>Ваш рацион сохранён. Две доставки показаны ниже.</p>
                  <div className="confirmation-caveat">
                    <ShieldCheck size={18} />
                    <span>
                      Это демозаказ. Деньги не списывались,
                      <br />
                      настоящие доставки не оформлялись.
                    </span>
                  </div>
                </section>
              ) : (
                <div className="review-heading">
                  <button className="text-button" onClick={() => go('menu')}>
                    <ArrowLeft size={16} />
                    Вернуться к меню
                  </button>
                  <h1>
                    Один рацион.
                    <br />
                    Две свежие доставки.
                  </h1>
                  <p>Привезём еду частями, чтобы она оставалась свежей.</p>
                </div>
              )}
              <DeliveryCards plan={plan} />
              <div className="address-card panel">
                <MapPin size={23} />
                <div>
                  <strong>{address}</strong>
                  <p>Фиксированный адрес для демонстрации</p>
                </div>
              </div>
              {notices.length > 0 && (
                <section className="review-warnings panel">
                  <h2>
                    <CircleAlert size={22} />
                    Замечания перед подтверждением: {notices.length}
                  </h2>
                  <p>
                    Демо можно подтвердить с замечаниями. Это не означает, что проблемные блюда
                    подходят под ваши условия.
                  </p>
                  <Notices notices={notices} onSelect={openNotice} />
                </section>
              )}
              <section className="review-menu panel">
                <h2>{stage === 'confirmed' ? 'Ваше итоговое меню' : 'Что входит в рацион'}</h2>
                {plan.days.map((day, i) => (
                  <details key={day.day}>
                    <summary>
                      <span>
                        {dayNames[i]}
                        <small>{meals.map((m) => byId[day[m]].name).join(' · ')}</small>
                      </span>
                      <strong>{money(prices.days[i])}</strong>
                    </summary>
                    <div className="review-day-dishes">
                      {meals.map((m) => (
                        <button
                          key={m}
                          onClick={() => setDialog({ type: 'dish', day: i, meal: m })}
                        >
                          <img src={byId[day[m]].image} alt="" />
                          <span>
                            <small>{mealNames[m]}</small>
                            <b>{byId[day[m]].name}</b>
                          </span>
                          <strong>{money(byId[day[m]].price)}</strong>
                        </button>
                      ))}
                    </div>
                  </details>
                ))}
              </section>
            </div>
            <aside className="order-summary panel">
              <h2>{stage === 'confirmed' ? 'Ваш демозаказ' : 'Ваш рацион'}</h2>
              <div className="summary-line">
                <span>15 готовых блюд</span>
                <b>{money(prices.week)}</b>
              </div>
              <div className="summary-line">
                <span>2 доставки</span>
                <b className="teal-text">0 ₽</b>
              </div>
              <div className="summary-line">
                <span>Бюджет недели</span>
                <b>{money(plan.settings.budget)}</b>
              </div>
              <div className="summary-total">
                <span>Итого</span>
                <strong className={prices.week > plan.settings.budget ? 'red-text' : ''}>
                  {money(prices.week)}
                </strong>
              </div>
              {notices.length > 0 && (
                <div className="summary-warning">
                  <CircleAlert size={18} />С замечаниями: {notices.length}. Полный список — на этой
                  странице.
                </div>
              )}
              {stage === 'confirmed' ? (
                <>
                  <button className="primary full" onClick={() => go('menu')}>
                    Посмотреть мою неделю
                    <ArrowRight size={18} />
                  </button>
                  <button className="secondary full" onClick={openForm}>
                    Собрать следующую неделю
                  </button>
                  <p className="summary-note">
                    Без автопродления и подписки.
                    <br />
                    Следующую неделю выбираете сами.
                  </p>
                </>
              ) : (
                <>
                  <button
                    className="primary full"
                    onClick={() => {
                      setConfirmedAt(new Date().toISOString());
                      setStage('confirmed');
                    }}
                  >
                    Подтвердить демозаказ
                    <Check size={18} />
                  </button>
                  <p className="summary-note">
                    Без оплаты и регистрации.
                    <br />
                    Настоящий заказ в Ozon не создаётся.
                  </p>
                </>
              )}
            </aside>
          </div>
        )}
      </main>

      <footer className="site-footer wrap">
        <div>
          <b>Ozon fresh</b>
          <p>
            Учебный прототип «Рацион на неделю».
            <br />
            Цены, состав, КБЖУ и наличие — демонстрационные. Фотографии иллюстрируют блюда.
          </p>
        </div>
        <button
          className="presenter-button"
          onClick={() => {
            setDemoScenario(settings.scenario);
            setDialog({ type: 'presenter' });
          }}
          disabled={loading}
        >
          <MonitorPlay size={17} />
          Панель показа
        </button>
      </footer>
      {!loading && (
        <nav className="mobile-bottom-nav" aria-label="Мобильная навигация">
          <button className={stage === 'home' ? 'active' : ''} onClick={() => go('home')}>
            <Home size={22} />
            <span>Главная</span>
          </button>
          <button className={stage === 'form' ? 'active' : ''} onClick={openForm}>
            <SlidersHorizontal size={22} />
            <span>Настройки</span>
          </button>
          <button
            className={stage === 'menu' ? 'active' : ''}
            onClick={() => go(plan ? 'menu' : 'form')}
          >
            <CookingPot size={24} />
            <span>Мой рацион</span>
          </button>
          <button
            className={stage === 'review' || stage === 'confirmed' ? 'active' : ''}
            disabled={!plan}
            onClick={() => go(confirmedAt ? 'confirmed' : 'review')}
          >
            <ShoppingBasket size={22} />
            <span>Итог</span>
          </button>
        </nav>
      )}
      {toast && (
        <div className="toast" role="status">
          <CheckCircle2 size={20} />
          {toast}
        </div>
      )}

      {dialog?.type === 'regenerate' && (
        <Modal label="Новый подбор" onClose={() => setDialog(null)}>
          <div className="dialog-content">
            <span className="dialog-icon">
              <RefreshCw size={26} />
            </span>
            <h2>Подобрать новую неделю?</h2>
            <p>
              Новое меню заменит все 15 блюд, включая ваши ручные замены. Пока подбор идёт, прежнее
              меню останется сохранённым. При ошибке вы сможете к нему вернуться.
            </p>
            <div className="dialog-actions">
              <button className="secondary" onClick={() => setDialog(null)}>
                Оставить меню
              </button>
              <button className="primary" onClick={() => void generate()}>
                Подобрать заново
              </button>
            </div>
          </div>
        </Modal>
      )}
      {dialog?.type === 'presenter' && (
        <Modal label="Панель показа" onClose={() => setDialog(null)}>
          <div className="dialog-content">
            <span className="hero-label">
              <MonitorPlay size={17} />
              Для демонстрации
            </span>
            <h2>Панель показа</h2>
            <p>
              Каждый сценарий запускает настоящий подбор. Затем программа добавляет выбранную
              проблему и выделяет её в меню.
            </p>
            <fieldset className="scenario-options">
              <legend className="sr-only">Сценарий</legend>
              {(Object.keys(scenarioNames) as Scenario[]).map((s) => (
                <label key={s}>
                  <input
                    type="radio"
                    name="scenario"
                    value={s}
                    checked={demoScenario === s}
                    onChange={() => setDemoScenario(s)}
                  />
                  <span>
                    <b>{scenarioNames[s]}</b>
                    <small>
                      {s === 'normal'
                        ? 'Бюджет 4 000 ₽, без исключений'
                        : s === 'incomplete'
                          ? 'Нет КБЖУ у ужина, неизвестен состав обеда'
                          : s === 'conflict'
                            ? 'В первом завтраке есть исключённые яйца и молоко'
                            : s === 'budget'
                              ? 'Бюджет 1 800 ₽ ниже минимальной стоимости'
                              : 'Первый обед недоступен, нужна замена'}
                    </small>
                  </span>
                </label>
              ))}
            </fieldset>
            <button className="primary full" onClick={startScenario}>
              Подобрать сценарий
              <Sparkles size={18} />
            </button>
            {plan && <p className="muted small">Текущее меню и ручные замены будут заменены.</p>}
            <button className="reset-button" onClick={reset}>
              Сбросить демонстрацию к началу
            </button>
          </div>
        </Modal>
      )}
      {(dialog?.type === 'dish' || dialog?.type === 'replace') && plan && (
        <DishDialog
          key={`${dialog.type}-${dialog.day}-${dialog.meal}`}
          dialog={dialog}
          plan={plan}
          close={() => setDialog(null)}
          onReplace={() => setDialog({ ...dialog, type: 'replace' })}
          onPick={(id) => applyReplacement(dialog.day, dialog.meal, id)}
        />
      )}
    </div>
  );
}

function DishDialog({
  dialog,
  plan,
  close,
  onReplace,
  onPick,
}: {
  dialog: { type: 'dish' | 'replace'; day: number; meal: Meal };
  plan: Plan;
  close: () => void;
  onReplace: () => void;
  onPick: (id: string) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const dish = byId[plan.days[dialog.day][dialog.meal]],
    issues = dishNotices(dish, plan.settings);
  const options = alternatives(plan, dialog.day, dialog.meal);
  const choice = options.find((x) => x.dish.id === selected);
  return (
    <Modal
      label={dialog.type === 'dish' ? dish.name : 'Выберите замену'}
      onClose={close}
      wide={dialog.type === 'replace'}
    >
      {dialog.type === 'dish' ? (
        <>
          <div className="detail-image">
            <img src={dish.image} alt={dish.name} />
            <span>
              {mealNames[dish.meal]} · {dayNames[dialog.day]}
            </span>
          </div>
          <div className="dialog-content dish-detail">
            <div className="detail-heading">
              <h2>{dish.name}</h2>
              <strong>{money(dish.price)}</strong>
            </div>
            <p className="muted">Готовое блюдо · {dish.weight} г · 1 порция</p>
            {issues.length > 0 && (
              <div className="detail-warnings">
                <h3>
                  <CircleAlert size={20} />
                  Требует внимания
                </h3>
                {issues.map((n) => (
                  <p key={n.code}>{n.message}</p>
                ))}
              </div>
            )}
            <h3>Пищевая ценность на порцию</h3>
            {dish.nutrition ? (
              <div className="nutrition">
                {[
                  [dish.nutrition.kcal, 'ккал'],
                  [dish.nutrition.protein, 'белки, г'],
                  [dish.nutrition.fat, 'жиры, г'],
                  [dish.nutrition.carbs, 'углеводы, г'],
                ].map(([value, label]) => (
                  <div key={label}>
                    <b>{value}</b>
                    <small>{label}</small>
                  </div>
                ))}
              </div>
            ) : (
              <p className="red-text">КБЖУ не указаны в каталоге.</p>
            )}
            <h3>Состав</h3>
            <p>
              {dish.ingredients
                ? dish.ingredients.join(', ') + '.'
                : 'Состав неизвестен — соответствие исключениям не подтверждено.'}
            </p>
            <h3>Аллергены</h3>
            <p>
              {dish.allergens
                ? dish.allergens.length
                  ? dish.allergens.join(', ') + '.'
                  : 'В демонстрационном составе не указаны.'
                : 'Сведения отсутствуют.'}
            </p>
            <h3>Хранение</h3>
            <p>{dish.storage}</p>
            <p className="detail-demo">
              Данные и пищевая ценность созданы для демонстрации. Фотография иллюстративная.
            </p>
            <button className="primary full" onClick={onReplace}>
              <RefreshCw size={18} />
              Заменить это блюдо
            </button>
          </div>
        </>
      ) : (
        <div className="dialog-content replacement-dialog">
          <span className="small-fresh-label">
            {dayNames[dialog.day]} · {mealNames[dialog.meal]}
          </span>
          <h2>Что попробуем вместо?</h2>
          <p className="muted">Меняем только «{dish.name}». Остальные 14 блюд сохранятся.</p>
          {options.length === 0 ? (
            <div className="empty-options">
              <CircleAlert size={28} />
              <h3>Подходящих замен пока нет</h3>
              <p>
                В каталоге нет других блюд для этого приёма пищи с вашими исключениями. Вернитесь к
                настройкам, чтобы изменить условия.
              </p>
            </div>
          ) : (
            <>
              <div className="replacement-grid">
                {options.map((o) => (
                  <button
                    key={o.dish.id}
                    className={`replacement-option ${selected === o.dish.id ? 'selected' : ''}`}
                    onClick={() => setSelected(o.dish.id)}
                    aria-pressed={selected === o.dish.id}
                  >
                    <div>
                      <img src={o.dish.image} alt="" />
                      {selected === o.dish.id && (
                        <span className="selection-check">
                          <Check size={18} />
                        </span>
                      )}
                    </div>
                    <strong>
                      {money(o.dish.price)}
                      <small>
                        {o.dish.price - dish.price > 0 ? '+' : ''}
                        {o.dish.price - dish.price} ₽
                      </small>
                    </strong>
                    <h3>{o.dish.name}</h3>
                    <p>
                      {o.dish.weight} г · {o.dish.nutrition?.kcal} ккал
                    </p>
                    <span
                      className={
                        o.week > plan.settings.budget || o.day > 1000
                          ? 'option-budget-warning'
                          : 'option-budget-ok'
                      }
                    >
                      {o.week > plan.settings.budget || o.day > 1000 ? (
                        <>
                          <CircleAlert size={14} />
                          Выше лимита
                        </>
                      ) : (
                        <>
                          <Check size={14} />В пределах бюджета
                        </>
                      )}
                    </span>
                  </button>
                ))}
              </div>
              <div className="replacement-confirm">
                {choice ? (
                  <div aria-live="polite">
                    <span>Неделя после замены</span>
                    <b className={choice.week > plan.settings.budget ? 'red-text' : ''}>
                      {money(choice.week)}
                    </b>
                    <small>
                      Этот день: {money(choice.day)}
                      {choice.day > 1000 ? ' — выше 1 000 ₽' : ''}
                    </small>
                    {(choice.week > plan.settings.budget || choice.day > 1000) && (
                      <p className="red-text">
                        Замена превысит лимит. В меню появится предупреждение.
                      </p>
                    )}
                  </div>
                ) : (
                  <span className="muted">Выберите блюдо из списка</span>
                )}
                <button
                  className="primary"
                  disabled={!choice}
                  onClick={() => selected && onPick(selected)}
                >
                  Выбрать замену
                  <Check size={18} />
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
