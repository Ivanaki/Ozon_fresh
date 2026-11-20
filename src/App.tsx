import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Leaf,
  MonitorPlay,
  Plus,
  RefreshCw,
  Settings2,
  ShieldCheck,
  ShoppingBasket,
  Sparkles,
  Truck,
  Trash2,
  Utensils,
  X,
} from 'lucide-react';
import { byId, catalogVersion } from '../shared/catalog';
import { mealModel } from '../shared/mealModel';
import {
  alternatives,
  addDish,
  dishNotices,
  noticeLabel,
  planNotices,
  replaceDish,
  removeDish,
  totals,
} from '../shared/plan';
import {
  dayNames,
  defaultSettings,
  exclusions,
  mealNames,
  meals,
  money,
  shortDays,
  type Meal,
  type Notice,
  type Plan,
  type Scenario,
  type Settings,
} from '../shared/types';

import { Modal } from './Modal';
import { AddressDialog } from './Checkout';
import { addressLabel, nextDeliveryDates, type DeliveryAddress } from '../shared/checkout';
import { FreshHeader, FreshHome, FreshMobileNavigation, type StoreTab } from './Storefront';
import {
  CartPage,
  OrdersPage,
  RationSchedule,
  ShopCheckout,
  WeeklyOverview,
  slotControlId,
} from './ShopPages';
import { loadProgress, storageKey, type Stage } from './progress';
import {
  bookableWeeks,
  completePayment,
  emptyShop,
  orderForWeek,
  selectedItems,
  weekLabel,
  type FreshSlot,
  type Product,
  type Slots,
} from './shop';

type AddItem = { week: string } | { product: Product };
type DialogState =
  | { type: 'dish' | 'replace' | 'add'; day: number; meal: Meal; dishIndex: number }
  | { type: 'presenter' | 'regenerate' | 'reset' }
  | { type: 'address'; add?: AddItem }
  | { type: 'product'; product: Product }
  | null;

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
const scenarioNames: Record<Scenario, string> = {
  normal: 'Обычный подбор',
  incomplete: 'Неполные данные',
  conflict: 'Конфликт с исключением',
  budget: 'Недостаточный бюджет',
  unavailable: 'Блюдо закончилось',
};
const modelNames = new Map([
  [mealModel.id, mealModel.name],
  ['openai/gpt-oss-120b', 'GPT-OSS 120B'],
]);

export default function App({ onPhonePreview }: { onPhonePreview?: () => void }) {
  const [initial] = useState(loadProgress);
  const [stage, setStage] = useState<Stage>(initial.stage);
  const [storeTab, setStoreTab] = useState<StoreTab>(initial.storeTab);
  const [settings, setSettings] = useState(initial.settings);
  const [shop, setShop] = useState(initial.shop);
  const [week, setWeek] = useState(initial.week);
  const [orderId, setOrderId] = useState(initial.orderId);
  const [activeDay, setActiveDay] = useState(initial.activeDay);
  const [checkoutIssue, setCheckoutIssue] = useState('');
  const [missingSlots, setMissingSlots] = useState(false);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [loading, setLoading] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');
  const [storageError, setStorageError] = useState(false);
  const [toast, setToast] = useState('');
  const [demoScenario, setDemoScenario] = useState<Scenario>('normal');
  const requestRef = useRef<AbortController | null>(null);
  const paymentLock = useRef(false);
  const ration = shop.drafts[week];
  const plan = ration?.plan;
  const prices = plan ? totals(plan) : null;
  const notices = plan ? planNotices(plan) : [];
  const menuComment =
    plan &&
    /(?:дневн[а-яё]*\s+(?:лимит|бюджет|потолок)|(?:лимит|бюджет|потолок)\s+на\s+день)/i.test(
      plan.comment
    )
      ? 'Меню заполнено на все 5 дней.'
      : plan?.comment;
  const cartCount =
    Object.keys(shop.cart).length + shop.products.reduce((sum, p) => sum + p.quantity, 0);

  useEffect(() => {
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({
          version: catalogVersion,
          stage,
          storeTab,
          settings,
          shop,
          week,
          orderId,
          activeDay,
        })
      );
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, [stage, storeTab, settings, shop, week, orderId, activeDay]);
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
  }, [stage, storeTab]);
  useEffect(() => () => requestRef.current?.abort(), []);

  function cancelGeneration() {
    requestRef.current?.abort();
    requestRef.current = null;
    setLoading(false);
  }

  function go(next: Stage) {
    if (next !== 'form' && requestRef.current) cancelGeneration();
    setError('');
    setCheckoutIssue('');
    setMissingSlots(false);
    setDialog(null);
    if (next === 'checkout') paymentLock.current = false;
    setStage(next);
    if (next !== stage)
      requestAnimationFrame(() => {
        document
          .querySelector<HTMLElement>('#main-content h1[tabindex="-1"]')
          ?.focus({ preventScroll: true });
      });
  }

  function openTab(tab: StoreTab) {
    if (tab === 'cart') go('cart');
    else if (tab === 'orders') {
      setOrderId(null);
      go('orders');
    } else {
      setStoreTab(tab);
      go('home');
    }
  }

  function openOrder(id: string) {
    setOrderId(id);
    go('orders');
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function openWeek(next: string) {
    const paid = orderForWeek(shop, next);
    if (paid) {
      openOrder(paid.id);
      return;
    }
    const draft = shop.drafts[next];
    setWeek(next);
    setActiveDay(0);
    setSettings({ ...(draft?.plan.settings ?? settings), scenario: 'normal' });
    go(draft ? 'menu' : 'form');
  }

  function savePlan(target: string, next: Plan) {
    setShop((current) => {
      if (orderForWeek(current, target)) return current;
      const slots: Slots = current.drafts[target]?.slots ?? ['', ''];
      return {
        ...current,
        drafts: { ...current.drafts, [target]: { week: target, plan: next, slots } },
      };
    });
  }

  async function generate(next = settings, target = week) {
    if (requestRef.current) return;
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
      if (requestRef.current !== controller) return;
      if (!response.ok) throw new Error(body.error || 'Подбор не выполнен. Попробуйте ещё раз.');
      savePlan(target, body as Plan);
      setSettings(next);
      setActiveDay(0);
      setStage('menu');
    } catch (err) {
      if (requestRef.current !== controller) return;
      setError(
        controller.signal.aborted
          ? 'Время ожидания истекло. Проверьте интернет и повторите подбор.'
          : err instanceof Error
            ? err.message
            : 'Проверьте подключение и повторите подбор.'
      );
    } finally {
      clearTimeout(timer);
      if (requestRef.current === controller) {
        requestRef.current = null;
        setLoading(false);
      }
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (plan) setDialog({ type: 'regenerate' });
    else void generate();
  }

  function applyPick(day: number, meal: Meal, id: string, dishIndex: number, adding: boolean) {
    if (!plan) return;
    const next = adding
      ? addDish(plan, day, meal, id)
      : replaceDish(plan, day, meal, id, dishIndex);
    savePlan(week, next);
    setDialog(null);
    requestAnimationFrame(() =>
      document
        .getElementById(adding ? `add-${day}-${meal}` : `replace-${day}-${meal}-${id}`)
        ?.focus()
    );
    setToast(
      `«${byId[id].name}» ${adding ? 'добавлено' : 'выбрано'}. Стоимость недели: ${money(totals(next).week)}.`
    );
  }

  function applyRemoval(day: number, meal: Meal, dishIndex: number) {
    if (!plan) return;
    const next = removeDish(plan, day, meal, dishIndex);
    savePlan(week, next);
    setToast(`Блюдо удалено. Стоимость недели: ${money(totals(next).week)}.`);
    requestAnimationFrame(() => document.getElementById(`add-${day}-${meal}`)?.focus());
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
    const target = bookableWeeks(shop).includes(week) ? week : bookableWeeks(shop)[0];
    setWeek(target);
    setSettings(next);
    void generate(next, target);
  }

  function reset() {
    cancelGeneration();
    setStoreTab('products');
    setWeek(nextDeliveryDates()[0]);
    setActiveDay(0);
    setSettings({ ...defaultSettings });
    setShop(emptyShop);
    setOrderId(null);
    go('home');
    window.scrollTo({ top: 0, behavior: 'instant' });
    setToast('Прогресс сброшен. Можно начать сначала.');
  }

  function addItem(item: AddItem, address = shop.address) {
    if ('week' in item && (item.week < nextDeliveryDates()[0] || orderForWeek(shop, item.week))) {
      go('weekly');
      setToast('Выберите доступную неделю для нового заказа.');
      return;
    }
    if (!address) {
      setDialog({ type: 'address', add: item });
      return;
    }
    if ('week' in item) {
      setShop((current) => ({
        ...current,
        address,
        cart: { ...current.cart, [item.week]: true },
      }));
      go('cart');
      setToast('Рацион в корзине.');
      return;
    }
    const { image, name, price } = item.product;
    setShop((current) => {
      const existing = current.products.find((product) => product.image === image);
      const products = existing
        ? current.products.map((product) =>
            product === existing
              ? { ...product, quantity: Math.min(product.quantity + 1, 99), selected: true }
              : product
          )
        : [...current.products, { image, name, price, quantity: 1, selected: true }];
      return { ...current, address, products };
    });
    setDialog(null);
    setToast('Товар в корзине.');
  }

  function saveAddress(address: DeliveryAddress, item?: AddItem) {
    if (item) addItem(item, address);
    else {
      setShop((current) => ({ ...current, address }));
      setDialog(null);
      setToast('Адрес доставки сохранён.');
    }
  }

  function setSlot(target: string, index: 0 | 1, slot: string) {
    setShop((current) => {
      const draft = current.drafts[target];
      if (!draft) return current;
      const slots: Slots = [...draft.slots];
      slots[index] = slot;
      return { ...current, drafts: { ...current.drafts, [target]: { ...draft, slots } } };
    });
    setCheckoutIssue('');
    setMissingSlots(false);
  }

  function setFreshSlot(freshSlot: FreshSlot) {
    setShop((current) => ({ ...current, freshSlot }));
  }

  function validateCheckout() {
    const { rations, amount } = selectedItems(shop);
    if (!amount) return false;
    if (!shop.address) {
      setDialog({ type: 'address' });
      return false;
    }
    if (
      rations.some((item) => item.week < nextDeliveryDates()[0] || orderForWeek(shop, item.week))
    ) {
      setCheckoutIssue('Неделя больше недоступна для заказа. Выберите другую неделю.');
      return false;
    }
    const unplanned = rations.find((item) => item.slots.some((slot) => !slot));
    if (unplanned) {
      setMissingSlots(true);
      setCheckoutIssue('Выберите время для обеих доставок каждого рациона.');
      document.getElementById(slotControlId(unplanned.week, unplanned.slots[0] ? 1 : 0))?.focus();
      return false;
    }
    return true;
  }

  function pay() {
    if (paymentLock.current || stage !== 'checkout' || !validateCheckout()) return;
    const result = completePayment(shop);
    if (!result) return;
    paymentLock.current = true;
    setShop(result.shop);
    openOrder(result.order.id);
  }

  const openNotice = (n: Notice) => {
    if (n.day !== undefined && n.meal) {
      setActiveDay(n.day);
      setDialog({ type: 'dish', day: n.day, meal: n.meal, dishIndex: n.dishIndex ?? 0 });
    }
  };

  return (
    <div className={`app stage-${stage}`}>
      <a className="skip-link" href="#main-content">
        Перейти к содержимому
      </a>
      <FreshHeader
        onHome={() => openTab('products')}
        onPhone={onPhonePreview}
        busy={loading}
        deliveryAddress={shop.address ? addressLabel(shop.address) : null}
        onAddress={() => setDialog({ type: 'address' })}
        onCart={() => openTab('cart')}
        onOrders={() => openTab('orders')}
        cartCount={cartCount}
      />
      <main id="main-content" className="wrap main-content">
        {storageError && (
          <div className="notice-banner" role="status">
            <CircleAlert size={19} />
            <span>Браузер не разрешает сохранять данные. Меню доступно до закрытия страницы.</span>
          </div>
        )}
        {stage === 'home' && (
          <FreshHome
            tab={storeTab}
            onTab={openTab}
            start={() => go('weekly')}
            onProduct={(product) => setDialog({ type: 'product', product })}
            onAdd={(product) => addItem({ product })}
          />
        )}

        {stage === 'weekly' && (
          <WeeklyOverview
            shop={shop}
            onWeek={openWeek}
            onOrder={openOrder}
            onCart={() => go('cart')}
          />
        )}

        {(stage === 'form' || stage === 'menu') && (
          <>
            <div className="breadcrumb">
              <button onClick={() => openTab('products')}>Ozon fresh</button>
              <ChevronRight size={13} />
              <button onClick={() => go('weekly')}>Рацион на неделю</button>
              <ChevronRight size={13} />
              <span>{weekLabel(week)}</span>
            </div>
            <div className="steps" aria-label="Этапы подбора">
              {['Ваши предпочтения', 'Меню на 5 дней'].map((name, i) => {
                const current = stage === 'form' ? 0 : 1;
                return (
                  <span
                    key={name}
                    className={i === current ? 'current' : 'done'}
                    aria-current={i === current ? 'step' : undefined}
                  >
                    <i>{i < current ? <Check size={14} /> : i + 1}</i>
                    {name}
                    {i === 0 && <ChevronRight size={15} />}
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
                  <CheckCircle2 size={18} />5 будних дней, 15 приёмов пищи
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
                Общий лимит на 5 дней. Стоимость каждого дня может отличаться.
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
                placeholder="Например, кашу на завтрак, суп и второе на обед. Не люблю острое."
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
                : 'Проверим все блюда и пересчитаем всё до рубля.'}
            </p>
          </section>
        )}

        {stage === 'menu' && ration && plan && prices && (
          <>
            <div className="menu-heading">
              <div>
                <span className="small-fresh-label">
                  <CheckCircle2 size={16} />
                  Ваша неделя готова
                </span>
                <h1>Меню на {weekLabel(week)}</h1>
                <p>Добавляйте несколько блюд на один приём пищи, меняйте и убирайте лишнее.</p>
              </div>
              <button className="secondary" onClick={() => go('form')}>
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
                    ? 'Вы изменили меню. Стоимость недели, КБЖУ и соответствие исключениям пересчитаны.'
                    : menuComment}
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
                    <span>
                      {money(prices.days[dayIndex])}
                      <small>за день</small>
                    </span>
                  </div>
                  <div className="day-meals">
                    {meals.map((meal) => (
                      <div className="meal-group" key={meal} data-meal={meal}>
                        <h3 className="meal-group-title">
                          {mealNames[meal]} <span>Блюд: {day[meal].length}</span>
                        </h3>
                        <ul className="meal-dishes" role="list">
                          {day[meal].map((id, dishIndex) => {
                            const dish = byId[id],
                              issues = dishNotices(dish, plan.settings);
                            return (
                              <li key={id}>
                                <article
                                  className={`dish-card ${issues.length ? 'dish-warning' : ''}`}
                                  data-day={dayIndex}
                                  data-meal={meal}
                                  data-dish={dish.id}
                                >
                                  <button
                                    className="dish-open"
                                    onClick={() =>
                                      setDialog({ type: 'dish', day: dayIndex, meal, dishIndex })
                                    }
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
                                      <h4>{dish.name}</h4>
                                      <p>
                                        {dish.weight} г <span>·</span>{' '}
                                        {dish.nutrition
                                          ? `${dish.nutrition.kcal} ккал`
                                          : 'КБЖУ не указаны'}
                                      </p>
                                    </div>
                                  </button>
                                  <button
                                    id={`replace-${dayIndex}-${meal}-${id}`}
                                    className="replace-button"
                                    aria-label={`Заменить: ${dayNames[dayIndex]}, ${mealNames[meal].toLowerCase()}${dishIndex ? `, ${dish.name}` : ''}`}
                                    onClick={() =>
                                      setDialog({ type: 'replace', day: dayIndex, meal, dishIndex })
                                    }
                                  >
                                    <RefreshCw size={15} />
                                    Заменить
                                  </button>
                                  {day[meal].length > 1 && (
                                    <button
                                      className="remove-dish"
                                      aria-label={`Убрать: ${dayNames[dayIndex]}, ${mealNames[meal].toLowerCase()}, ${dish.name}`}
                                      onClick={() => applyRemoval(dayIndex, meal, dishIndex)}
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
                          aria-label={`Добавить блюдо: ${dayNames[dayIndex]}, ${mealNames[meal].toLowerCase()}`}
                          onClick={() =>
                            setDialog({ type: 'add', day: dayIndex, meal, dishIndex: 0 })
                          }
                        >
                          <Plus size={16} /> Добавить блюдо
                        </button>
                      </div>
                    ))}
                  </div>
                  <p className="day-nutrition">
                    {prices.nutrition[dayIndex].complete ? '' : 'Известные КБЖУ: '}
                    {prices.nutrition[dayIndex].kcal} ккал · Б{' '}
                    {Math.round(prices.nutrition[dayIndex].protein)} · Ж{' '}
                    {Math.round(prices.nutrition[dayIndex].fat)} · У{' '}
                    {Math.round(prices.nutrition[dayIndex].carbs)} г
                    {!prices.nutrition[dayIndex].complete && ' · часть данных отсутствует'}
                  </p>
                </section>
              ))}
            </div>
            <section className="menu-delivery-note menu-delivery-picker">
              <div>
                <h2>
                  <Truck size={21} /> Две доставки без доплаты
                </h2>
                <p>Можно выбрать время сейчас или указать его позже в корзине.</p>
              </div>
              <RationSchedule
                key={week}
                ration={ration}
                onSlot={(index, slot) => setSlot(week, index, slot)}
              />
            </section>
            <div className="menu-total-bar">
              <div>
                <span>{prices.count} готовых блюд на 5 дней</span>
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
              <button
                className="primary"
                onClick={() => (Object.hasOwn(shop.cart, week) ? go('cart') : addItem({ week }))}
              >
                {Object.hasOwn(shop.cart, week) ? 'Вернуться в корзину' : 'В корзину'}
                <ArrowRight size={19} />
              </button>
            </div>
            <p className="model-source">
              Подобрано моделью {modelNames.get(plan.source.model) ?? plan.source.model} ·{' '}
              {plan.source.seconds} с
              {plan.changes ? ` · Изменений меню: ${plan.changes}` : ''}
            </p>
          </>
        )}

        {stage === 'cart' && (
          <CartPage
            shop={shop}
            onProducts={() => openTab('products')}
            onWeekly={() => go('weekly')}
            onEdit={openWeek}
            onSlot={setSlot}
            onFreshSlot={setFreshSlot}
            onSelect={(target, selected) =>
              setShop((current) => ({
                ...current,
                cart: { ...current.cart, [target]: selected },
              }))
            }
            onProductSelect={(image, selected) =>
              setShop((current) => ({
                ...current,
                products: current.products.map((product) =>
                  product.image === image ? { ...product, selected } : product
                ),
              }))
            }
            onQuantity={(image, difference) =>
              setShop((current) => ({
                ...current,
                products: current.products
                  .map((product) =>
                    product.image === image
                      ? { ...product, quantity: Math.min(99, product.quantity + difference) }
                      : product
                  )
                  .filter((product) => product.quantity > 0),
              }))
            }
            onRemove={(target) => {
              setShop((current) => {
                const cart = { ...current.cart };
                delete cart[target];
                return { ...current, cart };
              });
              setCheckoutIssue('');
              setMissingSlots(false);
              setToast('Рацион убран из корзины. Меню сохранено.');
            }}
            onCheckout={() => {
              if (validateCheckout()) go('checkout');
            }}
            onAddress={() => setDialog({ type: 'address' })}
            error={checkoutIssue}
            invalid={missingSlots}
          />
        )}
        {stage === 'checkout' && (
          <ShopCheckout
            shop={shop}
            onBack={() => go('cart')}
            onAddress={() => setDialog({ type: 'address' })}
            onSlot={setSlot}
            onFreshSlot={setFreshSlot}
            onPay={pay}
            error={checkoutIssue}
          />
        )}
        {stage === 'orders' && (
          <OrdersPage
            shop={shop}
            order={shop.orders.find((order) => order.id === orderId)}
            onOpen={openOrder}
            onBack={() => openTab('orders')}
            onWeek={openWeek}
            onShop={() => openTab('products')}
          />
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
        <button className="footer-reset" onClick={() => setDialog({ type: 'reset' })}>
          Сбросить прогресс
        </button>
      </footer>
      {!loading && (
        <FreshMobileNavigation
          tab={
            stage === 'home'
              ? storeTab
              : stage === 'cart' || stage === 'checkout'
                ? 'cart'
                : stage === 'orders'
                  ? 'orders'
                  : 'ready'
          }
          onTab={openTab}
        />
      )}
      {toast && (
        <div className="toast" role="status">
          <CheckCircle2 size={20} />
          {toast}
        </div>
      )}

      {dialog?.type === 'address' && (
        <AddressDialog
          address={shop.address}
          onClose={() => setDialog(null)}
          onSave={(address) => saveAddress(address, dialog.add)}
        />
      )}
      {dialog?.type === 'product' && (
        <Modal label={dialog.product.name} onClose={() => setDialog(null)}>
          <div className="dialog-content shop-product-detail">
            <img src={`/storefront/${dialog.product.image}.webp?v=2`} alt="" />
            <h2>{dialog.product.name}</h2>
            <p>Курьерская доставка Ozon Fresh</p>
            <button className="primary full" onClick={() => addItem({ product: dialog.product })}>
              В корзину · {money(dialog.product.price)}
            </button>
          </div>
        </Modal>
      )}
      {dialog?.type === 'reset' && (
        <Modal label="Сбросить прогресс" onClose={() => setDialog(null)}>
          <div className="dialog-content">
            <h2>Сбросить прогресс?</h2>
            <p>Адрес, настройки, черновики, корзина и заказы будут удалены из этого браузера.</p>
            <div className="dialog-actions">
              <button className="secondary" onClick={() => setDialog(null)}>
                Отмена
              </button>
              <button className="primary" onClick={reset}>
                Сбросить и начать заново
              </button>
            </div>
          </div>
        </Modal>
      )}
      {dialog?.type === 'regenerate' && (
        <Modal label="Новый подбор" onClose={() => setDialog(null)}>
          <div className="dialog-content">
            <span className="dialog-icon">
              <RefreshCw size={26} />
            </span>
            <h2>Подобрать новую неделю?</h2>
            <p>
              Новое меню заменит все блюда, включая добавленные вами. Пока подбор идёт, прежнее меню
              останется сохранённым. При ошибке вы сможете к нему вернуться.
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
            <button className="reset-button" onClick={() => setDialog({ type: 'reset' })}>
              Сбросить демонстрацию к началу
            </button>
          </div>
        </Modal>
      )}
      {(dialog?.type === 'dish' || dialog?.type === 'replace' || dialog?.type === 'add') &&
        plan && (
          <DishDialog
            key={`${dialog.type}-${dialog.day}-${dialog.meal}-${dialog.dishIndex}`}
            dialog={dialog}
            plan={plan}
            close={() => setDialog(null)}
            onReplace={() => setDialog({ ...dialog, type: 'replace' })}
            onPick={(id) =>
              applyPick(dialog.day, dialog.meal, id, dialog.dishIndex, dialog.type === 'add')
            }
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
  dialog: { type: 'dish' | 'replace' | 'add'; day: number; meal: Meal; dishIndex: number };
  plan: Plan;
  close: () => void;
  onReplace: () => void;
  onPick: (id: string) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const adding = dialog.type === 'add';
  const dish = byId[plan.days[dialog.day][dialog.meal][dialog.dishIndex]],
    issues = dishNotices(dish, plan.settings);
  const options = alternatives(plan, dialog.day, dialog.meal, adding ? null : dialog.dishIndex);
  const currentPrice = adding ? 0 : dish.price;
  const choice = options.find((x) => x.dish.id === selected);
  return (
    <Modal
      label={dialog.type === 'dish' ? dish.name : adding ? 'Добавить блюдо' : 'Выберите замену'}
      onClose={close}
      wide={dialog.type !== 'dish'}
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
          <h2>{adding ? 'Что добавим к приёму пищи?' : 'Что попробуем вместо?'}</h2>
          <p className="muted">
            {adding
              ? 'Выберите ещё одно готовое блюдо. Все выбранные позиции сохранятся.'
              : `Меняем только «${dish.name}». Все остальные блюда сохранятся.`}
          </p>
          {options.length === 0 ? (
            <div className="empty-options">
              <CircleAlert size={28} />
              <h3>{adding ? 'Все подходящие блюда уже выбраны' : 'Подходящих замен пока нет'}</h3>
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
                        {o.dish.price - currentPrice > 0 ? '+' : ''}
                        {o.dish.price - currentPrice} ₽
                      </small>
                    </strong>
                    <h3>{o.dish.name}</h3>
                    <p>
                      {o.dish.weight} г ·{' '}
                      {o.dish.nutrition ? `${o.dish.nutrition.kcal} ккал` : 'КБЖУ не указаны'}
                    </p>
                    <span
                      className={
                        o.week > plan.settings.budget ? 'option-budget-warning' : 'option-budget-ok'
                      }
                    >
                      {o.week > plan.settings.budget ? (
                        <>
                          <CircleAlert size={14} />
                          Выше бюджета недели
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
                    <span>{adding ? 'Неделя после добавления' : 'Неделя после замены'}</span>
                    <b className={choice.week > plan.settings.budget ? 'red-text' : ''}>
                      {money(choice.week)}
                    </b>
                    <small>Этот день: {money(choice.day)}</small>
                    {choice.week > plan.settings.budget && (
                      <p className="red-text">
                        {adding ? 'Добавление' : 'Замена'} превысит бюджет недели. В меню появится
                        предупреждение.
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
                  {adding ? 'Добавить в меню' : 'Выбрать замену'}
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
