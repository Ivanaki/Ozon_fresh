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
  RefreshCw,
  Settings2,
  ShieldCheck,
  ShoppingBasket,
  Sparkles,
  Truck,
  Utensils,
  X,
} from 'lucide-react';
import { byId, catalogVersion } from '../shared/catalog';
import { rationDayNames } from '../shared/rationDates';
import { planWaitLimitMs } from '../shared/mealModel';
import {
  calculateWellness,
  closeToWellnessMacros,
  incompleteWellnessProfile,
  parseWellnessForm,
  wellnessDisclaimer,
  wellnessMealsRequired,
  type WellnessProfile,
} from '../shared/wellness';
import {
  alternatives,
  addDish,
  dishNotices,
  noticeLabel,
  planDishIds,
  planNotices,
  rationMinimumIssue,
  replaceDish,
  removeDish,
  totals,
} from '../shared/plan';
import {
  allergenLabels,
  allergens,
  defaultSettings,
  exclusions,
  formatNumber,
  getIncludedMeals,
  maxDailyKcal,
  mealNames,
  meals,
  mealSelectionRequired,
  minimumMeals,
  money,
  rationDays,
  rationPriceMinimum,
  type ShortOrder,
  type Meal,
  type Notice,
  type Plan,
  type Scenario,
  type Settings,
} from '../shared/types';

import { Modal } from './Modal';
import { WeekMenu, type MealDialog } from './WeekMenu';
import { formatGoalWeeks, WellnessFields } from './WellnessFields';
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
  missingDeliverySlot,
  rationIsCurrent,
  shortOrderStartingTomorrow,
  shortRationKey,
  previousWeekDishIds,
  selectedItems,
  weekLabel,
  type FreshSlot,
  type Product,
  type Slots,
} from './shop';

type AddItem = { week: string } | { product: Product };
type DialogState =
  | MealDialog
  | { type: 'presenter' | 'reset' }
  | { type: 'regenerate'; profile: WellnessProfile | null }
  | { type: 'address'; add?: AddItem }
  | { type: 'product'; product: Product }
  | null;

function Notices({ notices, settings, onSelect }: { notices: Notice[]; settings: Settings; onSelect?: (n: Notice) => void }) {
  return (
    <ul className="notice-list">
      {notices.map((n, i) => (
        <li key={`${n.code}-${n.day}-${n.meal}-${i}`}>
          <CircleAlert size={18} />
          <div>
            <strong>{noticeLabel(n, settings)}</strong>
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
export default function App({
  demo,
  onPhonePreview,
}: {
  demo: boolean;
  onPhonePreview?: () => void;
}) {
  const [initial] = useState(loadProgress);
  const [stage, setStage] = useState<Stage>(initial.stage);
  const [storeTab, setStoreTab] = useState<StoreTab>(initial.storeTab);
  const [settings, setSettings] = useState(initial.settings);
  const [mealError, setMealError] = useState(false);
  const included = getIncludedMeals(settings);
  const [wellnessEnabled, setWellnessEnabled] = useState(
    Boolean(initial.shop.drafts[initial.week]?.plan.settings.wellnessTargets)
  );
  const [wellnessProfile, setWellnessProfile] = useState<Partial<WellnessProfile>>({ goal: 'maintain' });
  const [wellnessError, setWellnessError] = useState('');
  const [allergenError, setAllergenError] = useState(false);
  const [shop, setShop] = useState(initial.shop);
  const [week, setWeek] = useState(initial.week);
  const [orderId, setOrderId] = useState(initial.orderId);
  const [activeDay, setActiveDay] = useState(initial.activeDay);
  const [checkoutIssue, setCheckoutIssue] = useState('');
  const [missingSlots, setMissingSlots] = useState(false);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [loading, setLoading] = useState(false);
  const [calorieBudget, setCalorieBudget] = useState<{
    message: string;
    settings: Settings;
    week: string;
    profile: WellnessProfile | null;
    dailyKcal: number | null;
  } | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');
  const [storageError, setStorageError] = useState(false);
  const [toast, setToast] = useState('');
  const [demoScenario, setDemoScenario] = useState<Scenario>('normal');
  const requestRef = useRef<AbortController | null>(null);
  const planningHeading = useRef<HTMLHeadingElement>(null);
  const paymentLock = useRef(false);
  const ration = shop.drafts[week];
  const plan = ration?.plan;
  const displayedSettings = stage === 'menu' && plan ? plan.settings : settings;
  const short = displayedSettings.shortOrder;
  const dayCount = rationDays(displayedSettings);
  const duration = short ? short.days + ' дня' : '5 дней';
  const minimumPrice = rationPriceMinimum(displayedSettings);
  const prices = plan ? totals(plan) : null;
  const wellnessTargets = plan?.settings.wellnessTargets;
  const wellnessDeviates = wellnessTargets && prices?.nutrition.some(day => day.complete && (
    Math.abs(day.kcal - wellnessTargets.kcal) > wellnessTargets.kcal * 0.1 ||
    !closeToWellnessMacros(day, wellnessTargets)
  ));
  const notices = plan ? planNotices(plan) : [];
  const previousDishes = new Set(plan?.settings.scenario === 'normal' ? previousWeekDishIds(shop, week) : []);
  const newDishCount = plan && previousDishes.size ? planDishIds(plan).filter(id => !previousDishes.has(id)).length : null;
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
    if (loading || calorieBudget) planningHeading.current?.focus();
  }, [loading, calorieBudget]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 4000);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [stage, storeTab]);
  useEffect(() => () => requestRef.current?.abort(), []);
  useEffect(() => {
    if (error && !loading && stage === 'form') document.getElementById('plan-error')?.focus();
  }, [error, loading, stage]);

  function cancelGeneration() {
    requestRef.current?.abort();
    requestRef.current = null;
    setLoading(false);
  }

  function go(next: Stage) {
    if (next !== 'form' && requestRef.current) cancelGeneration();
    setCalorieBudget(null);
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

  function openShortOrder(days: ShortOrder['days']) {
    const short = shortOrderStartingTomorrow(days);
    openWeek(shortRationKey(short), short);
  }

  function openWeek(next: string, shortOrder?: ShortOrder) {
    const paid = orderForWeek(shop, next);
    if (paid) {
      openOrder(paid.id);
      return;
    }
    const draft = shop.drafts[next];
    setWeek(next);
    setActiveDay(0);
    setMealError(false);
    const budget = shortOrder
      ? defaultSettings.budget * shortOrder.days / 5
      : settings.shortOrder ? defaultSettings.budget : settings.budget;
    if (draft) {
      const { wellnessTargets, ...saved } = draft.plan.settings;
      setSettings({
        ...saved,
        dailyKcal: wellnessTargets ? settings.dailyKcal : saved.dailyKcal,
        scenario: 'normal',
      });
      setWellnessEnabled(Boolean(wellnessTargets));
    } else {
      setSettings({ ...settings, budget, shortOrder, scenario: 'normal' });
    }
    setWellnessError('');
    go(draft ? 'menu' : 'form');
  }

  function savePlan(target: string, next: Plan) {
    setShop((current) => {
      if (orderForWeek(current, target)) return current;
      const slots: Slots = current.drafts[target]?.slots ?? ['', ''];
      return {
        ...current,
        drafts: { ...current.drafts, [target]: { ...current.drafts[target], week: target, plan: next, slots } },
      };
    });
  }

  async function generate(next = settings, target = week, acceptedCalorieBudget = false, profile: WellnessProfile | null = null) {
    if (requestRef.current) return;
    if (next.shortOrder && next.shortOrder.startDate !== shortOrderStartingTomorrow(next.shortOrder.days).startDate) {
      setError('Даты короткого рациона обновились. Вернитесь к выбору рациона и начните заново.');
      return;
    }
    const requestSettings = demo && !profile ? next : { ...next, scenario: 'normal' };
    const previous = requestSettings.scenario === 'normal' ? previousWeekDishIds(shop, target) : [];
    setLoading(true);
    setCalorieBudget(null);
    setElapsed(0);
    setError('');
    setDialog(null);
    setStage('form');
    window.scrollTo({ top: 0, behavior: 'instant' });
    const controller = new AbortController();
    requestRef.current = controller;
    const deadline = AbortSignal.timeout(planWaitLimitMs);
    const signal = AbortSignal.any([controller.signal, deadline]);
    try {
      const response = await fetch('/api/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...requestSettings,
          ...(profile && {
            dailyKcal: null,
            wellnessProfile: profile,
          }),
          ...(previous.length > 0 && { previousWeekDishIds: previous }),
          ...(acceptedCalorieBudget && { acceptCalorieBudget: true }),
        }),
        signal,
      });
      const body = await response.json();
      if (requestRef.current !== controller) return;
      if (response.status === 409 && body.code === 'CALORIE_BUDGET_WARNING' && typeof body.error === 'string') {
        const dailyKcal = profile ? calculateWellness(profile).targets?.kcal ?? null : next.dailyKcal;
        setCalorieBudget({ message: body.error, settings: next, week: target, profile, dailyKcal });
        return;
      }
      if (!response.ok) {
        const message =
          demo || ['INVALID_SETTINGS', 'NO_COMPATIBLE_DISHES', 'RATE_LIMIT', 'PLAN_TIMEOUT'].includes(body.code)
            ? body.error
            : 'Попробуйте ещё раз через несколько секунд.';
        setError(message || 'Попробуйте повторить подбор.');
        return;
      }
      const generated = body as Plan;
      savePlan(target, generated);
      const { wellnessTargets, ...generatedSettings } = generated.settings;
      setSettings({
        ...generatedSettings,
        dailyKcal: wellnessTargets ? next.dailyKcal : generatedSettings.dailyKcal,
      });
      setActiveDay(0);
      setStage('menu');
      requestAnimationFrame(() => document.querySelector<HTMLElement>('.menu-heading h1')?.focus());
    } catch {
      if (requestRef.current !== controller) return;
      setError(
        deadline.aborted
          ? 'Подбор занял слишком много времени. Попробуйте ещё раз.'
          : 'Проверьте подключение к интернету и попробуйте ещё раз.'
      );
    } finally {
      if (requestRef.current === controller) {
        requestRef.current = null;
        setLoading(false);
      }
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (included.length < (wellnessEnabled ? meals.length : minimumMeals)) {
      setMealError(true);
      const missing = meals.find(meal => !included.includes(meal));
      document.getElementById(`included-meal-${missing}`)?.focus();
      return;
    }
    if (settings.allergens?.length === 0) {
      setAllergenError(true);
      document.getElementById('allergen-0')?.focus();
      return;
    }
    let profile: WellnessProfile | null = null;
    if (wellnessEnabled) {
      const parsed = parseWellnessForm(wellnessProfile);
      const result = parsed.success ? calculateWellness(parsed.data) : { error: incompleteWellnessProfile };
      if (result.error) {
        setWellnessError(result.error);
        requestAnimationFrame(() => document.getElementById('wellness-error')?.focus());
        return;
      }
      if (parsed.success) profile = parsed.data;
    }
    if (plan) setDialog({ type: 'regenerate', profile });
    else void generate(settings, week, false, profile);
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
      `«${byId[id].name}» ${adding ? 'добавлено' : 'выбрано'}. Стоимость ${plan.settings.shortOrder ? 'рациона' : 'недели'}: ${money(totals(next).week)}.`
    );
  }

  function applyRemoval(day: number, meal: Meal, dishIndex: number) {
    if (!plan) return;
    const next = removeDish(plan, day, meal, dishIndex);
    savePlan(week, next);
    setToast(`Блюдо удалено. Стоимость ${plan.settings.shortOrder ? 'рациона' : 'недели'}: ${money(totals(next).week)}.`);
    requestAnimationFrame(() => document.getElementById(`add-${day}-${meal}`)?.focus());
  }

  function startScenario() {
    const next: Settings = {
      ...defaultSettings,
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
    setMealError(false);
    setSettings(next);
    setWellnessEnabled(false);
    setWellnessError('');
    void generate(next, target);
  }

  function reset() {
    cancelGeneration();
    setStoreTab('products');
    setWeek(nextDeliveryDates()[0]);
    setActiveDay(0);
    setMealError(false);
    setSettings({ ...defaultSettings });
    setWellnessEnabled(false);
    setWellnessProfile({ goal: 'maintain' });
    setWellnessError('');
    setShop(emptyShop);
    setOrderId(null);
    go('home');
    window.scrollTo({ top: 0, behavior: 'instant' });
    setToast('Прогресс сброшен. Можно начать сначала.');
  }

  function addItem(item: AddItem, address = shop.address) {
    if ('week' in item) {
      const draft = shop.drafts[item.week];
      if (!draft || !rationIsCurrent(draft) || orderForWeek(shop, item.week)) {
        go('weekly');
        setToast(draft?.plan.settings.shortOrder
          ? 'Даты короткого рациона обновились. Подберите новый рацион.'
          : 'Выберите доступную неделю для нового заказа.');
        return;
      }
      const issue = rationMinimumIssue(draft.plan);
      if (issue) {
        setToast(issue);
        return;
      }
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

  function setSlot(target: string, index: 0 | 1, slot: string, shortDeliveryDate?: string) {
    setShop((current) => {
      const draft = current.drafts[target];
      if (!draft) return current;
      const slots: Slots = draft.plan.settings.shortOrder ? ['', ''] : [...draft.slots];
      slots[index] = slot;
      return { ...current, drafts: { ...current.drafts, [target]: { ...draft, slots, shortDeliveryDate } } };
    });
    setCheckoutIssue('');
    setMissingSlots(false);
  }

  function setFreshSlot(freshSlot: FreshSlot) {
    setShop((current) => ({ ...current, freshSlot }));
  }

  function validateCheckout(now = new Date()) {
    const { rations, amount } = selectedItems(shop);
    if (!amount) return false;
    if (!shop.address) {
      setDialog({ type: 'address' });
      return false;
    }
    for (const ration of rations) {
      if (!rationIsCurrent(ration, now) || orderForWeek(shop, ration.week)) {
        setCheckoutIssue(ration.plan.settings.shortOrder
          ? 'Даты короткого рациона обновились. Уберите его из корзины и подберите новый.'
          : 'Неделя больше недоступна для заказа. Выберите другую неделю.');
        return false;
      }
      const issue = rationMinimumIssue(ration.plan);
      if (issue) {
        setCheckoutIssue(issue);
        return false;
      }
      const index = missingDeliverySlot(ration, now);
      if (index !== undefined) {
        setMissingSlots(true);
        setCheckoutIssue(ration.plan.settings.shortOrder
          ? 'Выберите доступное время доставки короткого рациона.'
          : 'Выберите время для обеих доставок каждого рациона.');
        requestAnimationFrame(() => document.getElementById(slotControlId(ration.week, index))?.focus());
        return false;
      }
    }
    return true;
  }

  function pay() {
    const now = new Date();
    if (paymentLock.current || stage !== 'checkout' || !validateCheckout(now)) return;
    const result = completePayment(shop, now);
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
            <span>Не удалось сохранить изменения. После закрытия страницы они могут потеряться.</span>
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
            onShortOrder={openShortOrder}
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
              <span>{weekLabel(week, short)}</span>
            </div>
            <div className="steps" aria-label="Этапы подбора">
              {['Ваши предпочтения', 'Меню на ' + duration].map((name, i) => {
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

        {stage === 'form' && !loading && !calorieBudget && (
          <div className="settings-layout">
            <section className="settings-story panel">
              <span className="hero-label">
                <Leaf size={16} />
                Подстроимся под вас
              </span>
              <h1 tabIndex={-1}>
                Что вам
                <br />
                по вкусу?
              </h1>
              <p>
                {short ? 'Выберите блюда на ' + weekLabel(week, short) + '.' : <>Всего несколько деталей —<br />и мы соберём вашу неделю.</>}
              </p>
              <img src="/images/bowl.webp" alt="Готовый боул с овощами" />
              <div className="story-facts">
                <span>
                  <CheckCircle2 size={18} />{short ? duration + ' с завтрашнего дня' : '5 будних дней, 15 приёмов пищи'}
                </span>
                <span>
                  <CheckCircle2 size={18} />
                  Любое блюдо можно заменить
                </span>
                <span>
                  <CheckCircle2 size={18} />{short ? '1 бесплатная доставка' : '2 доставки без доплаты'}
                </span>
              </div>
            </section>
            <form className="settings-form panel" method="post" aria-labelledby="preferences-title" onSubmit={submit}>
              <div className="section-heading">
                <h2 id="preferences-title">Ваши предпочтения</h2>
                <span className="subtle">На одного человека</span>
              </div>
              <label className="field-label" htmlFor="budget">
                {short ? 'Бюджет на весь рацион' : 'Бюджет на всю неделю'}
              </label>
              <p id="budget-help" className="field-help">
                Подберём рацион на {duration} близко к этой сумме и в её пределах.
                {' Минимум ' + money(minimumPrice) + '.'}
              </p>
              <div className="budget-input">
                <input
                  id="budget"
                  type="number"
                  inputMode="numeric"
                  name="budget"
                  min={minimumPrice}
                  max="15000"
                  aria-describedby="budget-help"
                  step="1"
                  required
                  value={settings.budget || ''}
                  onChange={(e) => setSettings({ ...settings, budget: Number(e.target.value) })}
                />
                <span>₽ / {duration}</span>
              </div>
              <div className="budget-presets">
                {[3500, 4000, 4500, 5000].map(budget => budget * dayCount / 5).map((n) => (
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
              <fieldset className="meal-fieldset">
                <legend>Какие приёмы пищи включить?</legend>
                <p id="included-meals-help" className="field-help">
                  {wellnessEnabled ? wellnessMealsRequired : 'Выберите минимум два приёма на каждый день.'}
                </p>
                <div className="meal-options">
                  {meals.map((meal) => (
                    <label key={meal}>
                      <input
                        id={`included-meal-${meal}`}
                        name="includedMeals"
                        value={meal}
                        type="checkbox"
                        checked={included.includes(meal)}
                        aria-invalid={mealError || undefined}
                        aria-describedby={mealError ? 'included-meals-error' : 'included-meals-help'}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setMealError(false);
                          setSettings({
                            ...settings,
                            includedMeals: meals.filter((option) => option === meal ? checked : included.includes(option)),
                          });
                        }}
                      />
                      {mealNames[meal]}
                    </label>
                  ))}
                </div>
                {mealError && (
                  <p id="included-meals-error" className="field-help red-text" role="alert">
                    {wellnessEnabled ? wellnessMealsRequired : mealSelectionRequired}
                  </p>
                )}
              </fieldset>
              <WellnessFields
                enabled={wellnessEnabled}
                profile={wellnessProfile}
                error={wellnessError}
                onToggle={(enabled) => {
                  setWellnessEnabled(enabled);
                  setMealError(false);
                  setWellnessError('');
                  setError('');
                }}
                onChange={(profile) => {
                  setWellnessProfile(profile);
                  setWellnessError('');
                }}
              />
              {!wellnessEnabled && (
                <div className="calorie-field">
                  <label className="field-label" htmlFor="daily-kcal">
                    Сколько калорий в день вы хотите получать от рациона? <span>(необязательно)</span>
                  </label>
                  {included.length < meals.length && (
                    <p id="daily-kcal-help" className="field-help">Укажите сумму калорий за выбранные приёмы пищи.</p>
                  )}
                  <div className="budget-input calorie-input">
                    <input
                      id="daily-kcal"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={maxDailyKcal}
                      step={1}
                      aria-describedby={included.length < meals.length ? 'daily-kcal-help' : undefined}
                      value={settings.dailyKcal ?? ''}
                      onChange={(e) => setSettings({
                        ...settings,
                        dailyKcal: e.target.value === '' ? null : e.target.valueAsNumber,
                      })}
                    />
                    <span>ккал / день</span>
                  </div>
                </div>
              )}
              <div className="allergy-fields">
                <fieldset className="allergy-question">
                  <legend>Есть ли у вас пищевая аллергия?</legend>
                  <div className="allergy-answers">
                    {([true, false] as const).map((yes) => (
                      <label key={String(yes)}>
                        <input
                          type="radio"
                          name="has-allergy"
                          checked={(settings.allergens !== null) === yes}
                          onChange={() => {
                            setAllergenError(false);
                            setSettings({ ...settings, allergens: yes ? [] : null });
                          }}
                        />
                        {yes ? 'Да' : 'Нет'}
                      </label>
                    ))}
                  </div>
                </fieldset>
                {settings.allergens !== null && (
                  <fieldset className="allergen-options" aria-describedby="allergens-help">
                    <legend>На какие продукты?</legend>
                    <p id="allergens-help" className="field-help">
                      Выберите аллергены. Перед едой проверьте состав на упаковке.
                    </p>
                    <div className="allergen-list">
                      {allergens.map((allergen, i) => (
                        <label key={allergen}>
                          <input
                            id={`allergen-${i}`}
                            type="checkbox"
                            checked={settings.allergens?.includes(allergen)}
                            aria-describedby={allergenError ? 'allergens-error' : undefined}
                            onChange={(e) => {
                              const selected = settings.allergens ?? [];
                              setAllergenError(false);
                              setSettings({
                                ...settings,
                                allergens: e.target.checked
                                  ? [...selected, allergen]
                                  : selected.filter((x) => x !== allergen),
                              });
                            }}
                          />
                          {allergenLabels[allergen]}
                        </label>
                      ))}
                    </div>
                    {allergenError && (
                      <p id="allergens-error" className="field-help red-text" role="alert">
                        Выберите хотя бы один аллерген.
                      </p>
                    )}
                  </fieldset>
                )}
              </div>
              <fieldset className="exclusion-fieldset">
                <legend className="field-label">
                  Что исключить? <span>(необязательно)</span>
                </legend>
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
                Какие блюда вам нравятся? <span>(необязательно)</span>
              </label>
              <textarea
                id="wishes"
                maxLength={800}
                rows={3}
                placeholder="Например, кашу на завтрак, суп и второе на обед. Не люблю острое."
                value={settings.wishes}
                onChange={(e) => setSettings({ ...settings, wishes: e.target.value })}
              />
              <p className="textarea-help">{settings.wishes.length}/800</p>
              {demo && settings.scenario !== 'normal' && (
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
                <div id="plan-error" className="error-box" role="alert" tabIndex={-1}>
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
            </form>
          </div>
        )}

        {(loading || calorieBudget) && (
          <section className="loading-panel panel" aria-busy={loading || undefined}>
            <img className="loading-mascot" src="/images/ration-robot.webp" width={400} height={488} alt="" />
            <h1 key={calorieBudget ? 'warning' : 'loading'} ref={planningHeading} tabIndex={-1}>
              {calorieBudget ? calorieBudget.message : (short ? 'Подбираем блюда на ' + duration : 'Подбираем блюда на неделю')}
            </h1>
            {calorieBudget ? (
              <>
                {calorieBudget.dailyKcal !== null && (
                  <p>Ваша цель — {formatNumber(calorieBudget.dailyKcal)} ккал в день.</p>
                )}
                <div className="calorie-budget-actions">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => {
                      setCalorieBudget(null);
                      requestAnimationFrame(() => document.getElementById('budget')?.focus());
                    }}
                  >
                    Изменить настройки
                  </button>
                  <button
                    type="button"
                    className="primary"
                    onClick={() => void generate(calorieBudget.settings, calorieBudget.week, true, calorieBudget.profile)}
                  >
                    Продолжить так
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="loading-days" aria-hidden="true">
                  {rationDayNames(settings, true).map((d, i) => (
                    <span key={d} className={`loading-day delay-${i}`}>
                      {d}
                      <Utensils size={18} />
                    </span>
                  ))}
                </div>
                {elapsed >= 20 && (
                  <p className="loading-note">Подбор занимает чуть больше времени. Оставьте страницу открытой.</p>
                )}
              </>
            )}
          </section>
        )}

        {stage === 'menu' && ration && plan && prices && (
          <>
            <div className="menu-heading">
              <h1 tabIndex={-1}>Меню на {weekLabel(week, plan.settings.shortOrder)}</h1>
              <button className="secondary" onClick={() => go('form')}>
                <Settings2 size={18} />
                Изменить настройки
              </button>
            </div>
            <div className="plan-meta">
              <span>
                <ShoppingBasket size={16} />
                {money(plan.settings.budget)} {plan.settings.shortOrder ? 'на рацион' : 'на неделю'}
              </span>
              {plan.settings.exclusions.length > 0 && (
                <span>
                  <ShieldCheck size={16} />
                  Исключено: {plan.settings.exclusions.join(', ')}
                </span>
              )}
              {!!plan.settings.allergens?.length && (
                <span>
                  <ShieldCheck size={16} />
                  Учтены аллергии: {plan.settings.allergens.map((x) => allergenLabels[x].toLowerCase()).join(', ')}
                </span>
              )}
              {wellnessTargets ? (
                <span>
                  <Utensils size={16} aria-hidden="true" />
                  {formatNumber(wellnessTargets.kcal)} ккал на весь день
                </span>
              ) : plan.settings.dailyKcal != null && (
                <span>
                  <Utensils size={16} />
                  Цель {formatNumber(plan.settings.dailyKcal)} ккал в день
                  {getIncludedMeals(plan.settings).length < meals.length && ' за выбранные приёмы'}
                </span>
              )}
              <span data-testid="week-variety">
                <Utensils size={16} aria-hidden="true" />
                Различные блюда: {prices.distinctDishes} из {prices.count}
              </span>
              {newDishCount !== null && newDishCount < prices.count && (
                <span>
                  <Utensils size={16} aria-hidden="true" />
                  Новых блюд с прошлой недели: {newDishCount} из {prices.count}
                </span>
              )}
            </div>
            {plan.source.kind === 'catalog' && (
              <p className="menu-budget-note" data-testid="catalog-plan-note">{plan.comment}</p>
            )}
            {wellnessTargets && (
              <>
                <p className="wellness-menu-note">
                  {plan.estimatedGoalWeeks !== undefined && (
                    <><strong>До цели примерно {formatGoalWeeks(plan.estimatedGoalWeeks)} при соблюдении дневных КБЖУ.</strong>{' '}</>
                  )}
                  {wellnessDisclaimer}.
                </p>
                {wellnessDeviates && (
                  <p className="wellness-gap-note">
                    <CircleAlert size={18} aria-hidden="true" />
                    В меню есть заметные отклонения от цели. Фактические КБЖУ указаны для каждого дня.
                  </p>
                )}
              </>
            )}
            {demo && plan.settings.scenario !== 'normal' && (
              <div className="scenario-tag">
                <MonitorPlay size={16} />
                Сценарий показа: {scenarioNames[plan.settings.scenario]}. Проблемные блюда добавлены
                после ИИ-подбора.
              </div>
            )}
            {notices.length > 0 && (
              <details className="warning-summary" open>
                <summary>
                  <CircleAlert size={20} />
                  <strong>Есть замечания: {notices.length}</strong>
                  <span>Проверьте перед подтверждением</span>
                </summary>
                <Notices notices={notices} settings={plan.settings} onSelect={openNotice} />
              </details>
            )}
            <WeekMenu
              ration={ration}
              plan={plan}
              prices={prices}
              activeDay={activeDay}
              onDayChange={setActiveDay}
              onDishAction={setDialog}
              onRemoveDish={applyRemoval}
            />
            <section className="menu-delivery-note menu-delivery-picker">
              <h2>
                <Truck size={21} /> {plan.settings.shortOrder ? 'Одна бесплатная доставка' : 'Две доставки без доплаты'}
              </h2>
              <RationSchedule
                key={week}
                ration={ration}
                onSlot={(index, slot, date) => setSlot(week, index, slot, date)}
              />
            </section>
            {plan.changes === 0 && plan.budgetNote && (
              <p className="menu-budget-note">{plan.budgetNote}</p>
            )}
            <div className="menu-total-bar">
              <div>
                <span>{prices.count} готовых блюд на {duration}</span>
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
            invalid={missingSlots}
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
        <b>Ozon fresh</b>
        {demo && (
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
        )}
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
          demo={demo}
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
            <h2>Подобрать меню заново?</h2>
            <p>Новое меню заменит все блюда, включая добавленные вами.</p>
            <div className="dialog-actions">
              <button className="secondary" onClick={() => setDialog(null)}>
                Оставить меню
              </button>
              <button className="primary" onClick={() => void generate(settings, week, false, dialog.profile)}>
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
  dialog: MealDialog;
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
  const short = Boolean(plan.settings.shortOrder);
  const budgetPeriod = short ? 'рациона' : 'недели';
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
              {mealNames[dish.meal]} · {rationDayNames(plan.settings)[dialog.day]}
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
                  : 'В составе не указаны.'
                : 'Сведения отсутствуют.'}
            </p>
            <h3>Хранение</h3>
            <p>{dish.storage}</p>
            <button className="primary full" onClick={onReplace}>
              <RefreshCw size={18} />
              Заменить это блюдо
            </button>
          </div>
        </>
      ) : (
        <div className="dialog-content replacement-dialog">
          <span className="small-fresh-label">
            {rationDayNames(plan.settings)[dialog.day]} · {mealNames[dialog.meal]}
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
                          Выше бюджета {budgetPeriod}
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
                    <span>{short ? 'Рацион' : 'Неделя'} {adding ? 'после добавления' : 'после замены'}</span>
                    <b className={choice.week > plan.settings.budget ? 'red-text' : ''}>
                      {money(choice.week)}
                    </b>
                    <small>Этот день: {money(choice.day)}</small>
                    {choice.week > plan.settings.budget && (
                      <p className="red-text">
                        {adding ? 'Добавление' : 'Замена'} превысит бюджет {budgetPeriod}. В меню появится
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
