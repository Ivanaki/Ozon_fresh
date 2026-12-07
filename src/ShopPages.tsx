import {
  useEffect,
  useId,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import {
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  MapPin,
  Minus,
  Plus,
  ShoppingBasket,
  Sparkles,
  Trash2,
  Truck,
} from 'lucide-react';
import {
  addCalendarDays,
  addressDetails,
  addressLabel,
  deliveryDayOptions,
  type DeliverySlot,
  moscowDate,
} from '../shared/checkout';
import { byId } from '../shared/catalog';
import { planNotices, totals } from '../shared/plan';
import { rationDayNames } from '../shared/rationDates';
import { getIncludedMeals, money, type Plan, type ShortOrder } from '../shared/types';
import {
  bookableWeeks,
  freshDeliveryDate,
  freshSlots,
  missingDeliverySlot,
  orderForWeek,
  rationDeliveryDate,
  rationDeliveryIndices,
  rationDeliveryStatus,
  rationIsCurrent,
  shortDeliveryOptions,
  shortOrderStartingTomorrow,
  shortRationKey,
  selectedItems,
  weekLabel,
  type FreshSlot,
  type Ration,
  type Shop,
  type ShopOrder,
} from './shop';

const dateLabel = (date: string) =>
  new Intl.DateTimeFormat('ru-RU', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'Europe/Moscow',
  }).format(new Date(`${date}T12:00:00Z`));
const nightDateLabel = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'long',
  timeZone: 'Europe/Moscow',
});
const paidDateLabel = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'Europe/Moscow',
});
const dishPlural = new Intl.PluralRules('ru-RU');
export const slotControlId = (week: string, index: number) => `ration-slot-${week}-${index}`;

function dishCount(count: number) {
  const endings = {
    one: 'блюдо',
    few: 'блюда',
    many: 'блюд',
    other: 'блюд',
    zero: 'блюд',
    two: 'блюда',
  };
  return `${count} ${endings[dishPlural.select(count)]}`;
}

function deliveredDays(plan: Plan, index: 0 | 1) {
  return plan.settings.shortOrder ? plan.days : plan.days.slice(index ? 3 : 0, index ? 5 : 3);
}

function deliveryContents(plan: Plan, index: 0 | 1) {
  const included = getIncludedMeals(plan.settings);
  const count = deliveredDays(plan, index)
    .reduce((sum, day) => sum + included.reduce((total, meal) => total + day[meal].length, 0), 0);
  if (plan.settings.shortOrder) return 'Бесплатно · ' + dishCount(count);
  return `${index ? 'Еда на четверг и пятницу' : 'Еда на понедельник–среду'} · ${dishCount(count)}`;
}

function DeliverySlotCarousel({
  options,
  selection,
  date,
  day,
  firstSlotId,
  groupName,
  dayDescriptionId,
  onSelect,
}: {
  options: readonly DeliverySlot[];
  selection: DeliverySlot;
  date: string;
  day: string;
  firstSlotId: string;
  groupName?: string;
  dayDescriptionId?: string;
  onSelect: (slot: DeliverySlot) => void;
}) {
  const id = useId();
  const trackRef = useRef<HTMLDivElement>(null);
  const scrollTarget = useRef<number | null>(null);
  const drag = useRef<{ pointerId: number; x: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const [canScrollBack, setCanScrollBack] = useState(false);
  const [canScrollForward, setCanScrollForward] = useState(true);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    const clearScrollTarget = () => {
      scrollTarget.current = null;
    };
    const updateArrows = () => {
      const left = track.scrollLeft;
      if (scrollTarget.current !== null && Math.abs(left - scrollTarget.current) <= 1) {
        clearScrollTarget();
      }
      setCanScrollBack(left > 1);
      setCanScrollForward(left + track.clientWidth < track.scrollWidth - 1);
    };

    const syncSelection = () => {
      const selected = track.querySelector('input:checked')?.closest('label');
      const end = track.scrollLeft + track.clientWidth;
      if (
        scrollTarget.current === null &&
        !drag.current?.moved &&
        selected &&
        (selected.offsetLeft < track.scrollLeft || selected.offsetLeft + selected.offsetWidth > end)
      ) {
        const first = track.children[0] as HTMLElement;
        track.scrollTo({ left: selected.offsetLeft - first.offsetLeft, behavior: 'instant' });
      }
      updateArrows();
    };

    syncSelection();
    const observer = new ResizeObserver(syncSelection);
    observer.observe(track);
    const listeners = new AbortController();
    const options = { passive: true, signal: listeners.signal };
    track.addEventListener('scroll', updateArrows, options);
    for (const event of ['scrollend', 'pointerdown', 'wheel', 'keydown']) {
      track.addEventListener(event, clearScrollTarget, options);
    }
    return () => {
      observer.disconnect();
      listeners.abort();
    };
  }, [selection.slot, selection.date, options.length]);

  function scrollTrack(track: HTMLDivElement, offset: number) {
    const left = Math.min(track.scrollWidth - track.clientWidth, Math.max(0, offset));
    scrollTarget.current = Math.abs(left - track.scrollLeft) > 1 ? left : null;
    track.scrollTo({ left });
  }

  function scrollSlots(direction: -1 | 1) {
    const track = trackRef.current;
    if (!track) return;
    const [first, second] = track.querySelectorAll('label');
    if (!second) return;
    const step = second.offsetLeft - first.offsetLeft;
    const position = scrollTarget.current ?? track.scrollLeft;
    const current = direction > 0 ? Math.floor((position + 1) / step) : Math.ceil((position - 1) / step);
    scrollTrack(track, (current + direction) * step);
  }

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    suppressClick.current = false;
    if (event.pointerType !== 'mouse') return;

    // Capture on the pressed card so a simple click still activates its radio input.
    (event.target as Element).setPointerCapture(event.pointerId);
    drag.current = { pointerId: event.pointerId, x: event.clientX, moved: false };
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const delta = event.clientX - gesture.x;
    if (!gesture.moved && Math.abs(delta) < 5) return;

    const track = event.currentTarget;
    if (!gesture.moved) {
      gesture.moved = true;
      track.setAttribute('data-dragging', '');
    }
    track.scrollTo({ left: track.scrollLeft - delta, behavior: 'instant' });
    gesture.x = event.clientX;
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>) {
    const gesture = drag.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    suppressClick.current = gesture.moved;
    drag.current = null;
    event.currentTarget.removeAttribute('data-dragging');
  }

  function handleTrackClick(event: MouseEvent<HTMLDivElement>) {
    if (event.detail === 0) return;
    if (suppressClick.current) {
      suppressClick.current = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    const target = event.target as Element;
    const label = target.closest('label');
    if (!label || target instanceof HTMLInputElement) return;
    const track = event.currentTarget;
    // Let the label activate and focus its radio before starting the scroll.
    requestAnimationFrame(() => {
      if (!track.isConnected || drag.current || !label.querySelector('input:checked')) return;
      const first = track.children[0] as HTMLElement;
      scrollTrack(track, label.offsetLeft - first.offsetLeft);
    });
  }

  return (
    <div className="shop-ration-slot-carousel">
      <button
        type="button"
        className="shop-slot-arrow"
        aria-label={`Более раннее время, ${date}`}
        aria-controls={id}
        aria-disabled={!canScrollBack}
        onClick={() => canScrollBack && scrollSlots(-1)}
      >
        <ChevronLeft size={17} strokeWidth={2.5} aria-hidden="true" />
      </button>
      <div
        id={id}
        ref={trackRef}
        className="shop-ration-slot-list"
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onLostPointerCapture={finishDrag}
        onClickCapture={handleTrackClick}
      >
        {options.map(({ slot, date }, index) => {
          const key = date + '-' + slot;
          return (
            <label key={key}>
              <input
                className="sr-only"
                id={index === 0 ? firstSlotId : undefined}
                type="radio"
                name={groupName ?? id}
                aria-describedby={date === day ? dayDescriptionId : undefined}
                value={key}
                checked={selection.slot === slot && selection.date === date}
                onChange={() => onSelect({ slot, date })}
              />
              {slot}
              {date !== day && <small className="shop-slot-date">{nightDateLabel.format(new Date(date))}</small>}
            </label>
          );
        })}
      </div>
      <button
        type="button"
        className="shop-slot-arrow"
        aria-label={`Более позднее время, ${date}`}
        aria-controls={id}
        aria-disabled={!canScrollForward}
        onClick={() => canScrollForward && scrollSlots(1)}
      >
        <ChevronRight size={17} strokeWidth={2.5} aria-hidden="true" />
      </button>
    </div>
  );
}

function SlotPicker({
  ration,
  index,
  invalid,
  onSlot,
}: {
  ration: Ration;
  index: 0 | 1;
  invalid: boolean;
  onSlot: (index: 0 | 1, slot: string, date?: string) => void;
}) {
  const slot = ration.slots[index];
  const day = addCalendarDays(ration.week, index * 2);
  const date = dateLabel(day);
  return (
    <div className="shop-delivery-row">
      <div className="shop-delivery-line">
        <CalendarDays size={20} aria-hidden="true" />
        <div>
          <strong className="shop-date">{date}</strong>
          <small>{deliveryContents(ration.plan, index)}</small>
        </div>
      </div>
      <fieldset className="shop-slot-options" aria-invalid={invalid && !slot || undefined}>
        <legend className="sr-only">Время доставки, {date}</legend>
        <DeliverySlotCarousel
          options={deliveryDayOptions(day)}
          date={date}
          day={day}
          selection={{ slot, date: rationDeliveryDate(ration, index) }}
          firstSlotId={slotControlId(ration.week, index)}
          onSelect={option => onSlot(index, option.slot)}
        />
      </fieldset>
    </div>
  );
}

function useDeliveryClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

function ShortDeliveryPicker({
  ration,
  short,
  invalid,
  onSlot,
}: {
  ration: Ration;
  short: ShortOrder;
  invalid: boolean;
  onSlot: (index: 0 | 1, slot: string, date?: string) => void;
}) {
  const name = useId();
  const clock = useDeliveryClock();
  const now = invalid ? new Date() : clock;
  const current = rationIsCurrent(ration, now);
  const options = shortDeliveryOptions(short, now);
  return (
    <div className="shop-delivery-row">
      <div className="shop-delivery-line">
        <Truck size={20} aria-hidden="true" />
        <div>
          <strong>Время доставки</strong>
          <small>{deliveryContents(ration.plan, 0)}</small>
        </div>
      </div>
      {current ? (
        <fieldset className="shop-slot-options short-delivery-options"
          aria-invalid={invalid && missingDeliverySlot(ration, now) !== undefined || undefined}
        >
          <legend className="sr-only">Выберите одно время доставки короткого рациона</legend>
          {options.map(({ index, date, label, slots }) => {
            const descriptionId = name + '-' + index;
            const description = label + ' · ' + dateLabel(date);
            return (
              <section key={date} className="short-delivery-day" aria-labelledby={descriptionId}>
                <h3 id={descriptionId} className="shop-date">{description}</h3>
                {slots.length ? (
                  <DeliverySlotCarousel
                    options={slots}
                    selection={{ slot: ration.slots[index], date: rationDeliveryDate(ration, index) }}
                    date={description}
                    day={date}
                    groupName={name}
                    dayDescriptionId={descriptionId}
                    firstSlotId={slotControlId(ration.week, index)}
                    onSelect={option => onSlot(index, option.slot, option.date)}
                  />
                ) : <p className="shop-muted">На сегодня свободных интервалов нет.</p>}
              </section>
            );
          })}
        </fieldset>
      ) : <p className="shop-muted">Дата заказа прошла. Подберите новый рацион.</p>}
    </div>
  );
}

export function RationSchedule({
  ration,
  onSlot,
  invalid = false,
}: {
  ration: Ration;
  onSlot: (index: 0 | 1, slot: string, date?: string) => void;
  invalid?: boolean;
}) {
  const short = ration.plan.settings.shortOrder;
  return (
    <div className="shop-schedule">
      {short ? <ShortDeliveryPicker ration={ration} short={short} invalid={invalid} onSlot={onSlot} /> : rationDeliveryIndices(ration).map((index) => (
        <SlotPicker key={index} ration={ration} index={index} invalid={invalid} onSlot={onSlot} />
      ))}
    </div>
  );
}

export function WeeklyOverview({
  shop,
  onWeek,
  onShortOrder,
  onOrder,
  onCart,
}: {
  shop: Shop;
  onWeek: (week: string) => void;
  onShortOrder: (days: ShortOrder['days']) => void;
  onOrder: (id: string) => void;
  onCart: () => void;
}) {
  const [choose, setChoose] = useState(false);
  const pickerId = useId();
  const weeks = bookableWeeks(shop);
  const nearest = weeks[0];
  const now = useDeliveryClock();
  const today = moscowDate(now);
  const shortOrders = ([2, 3] as const).map(days => shortOrderStartingTomorrow(days, now));
  const paid = shop.orders
    .flatMap((order) => order.rations.map((ration) => ({ order, ration })))
    .filter(({ ration }) => !ration.plan.settings.shortOrder && addCalendarDays(ration.week, 4) >= today)
    .sort((a, b) => a.ration.week.localeCompare(b.ration.week))
    .at(0);
  const drafts = Object.values(shop.drafts)
    .filter(({ week, plan }) => !plan.settings.shortOrder && (week >= weeks[0] || Object.hasOwn(shop.cart, week)))
    .sort((a, b) => a.week.localeCompare(b.week));
  const next =
    paid &&
    ([0, 1] as const).find(
      (index) =>
        rationDeliveryStatus(paid.ration, index) !== 'Доставлено'
    );
  const featuredDraft = paid ? undefined : drafts.find(({ week }) => week === nearest);
  const isNewRation = !paid && !featuredDraft;
  return (
    <section
      className="shop-page weekly-overview"
      onClickCapture={(event) => {
        // A second click on the storefront banner can land on an order button here.
        if (event.detail > 1) event.stopPropagation();
      }}
    >
      <h1 tabIndex={-1}>Рацион на неделю</h1>
      <div className={`weekly-overview-feature${isNewRation ? ' weekly-overview-ai' : ''}`}>
        <div>
          {paid ? (
            <>
              <span className="shop-status">
                <CheckCircle2 size={16} /> Оплачен
              </span>
              <h2>Ваш рацион на {weekLabel(paid.ration.week)}</h2>
              <p>
                {next !== undefined
                  ? `Ближайшая доставка: ${dateLabel(rationDeliveryDate(paid.ration, next))}, ${paid.ration.slots[next]}`
                  : 'Обе доставки уже приехали'}
              </p>
              <button className="primary" onClick={() => onOrder(paid.order.id)}>
                Посмотреть заказ <ChevronRight size={18} />
              </button>
            </>
          ) : featuredDraft ? (
            <>
              <span className="shop-status">
                {Object.hasOwn(shop.cart, featuredDraft.week) ? 'В корзине' : 'Черновик'}
              </span>
              <h2>Ваш рацион на {weekLabel(featuredDraft.week)}</h2>
              <p>
                {dishCount(totals(featuredDraft.plan).count)} ·{' '}
                {money(totals(featuredDraft.plan).week)}
              </p>
              <button className="primary" onClick={() => onWeek(featuredDraft.week)}>
                {Object.hasOwn(shop.cart, featuredDraft.week)
                  ? 'Изменить меню'
                  : 'Продолжить подбор'}
                <ChevronRight size={18} />
              </button>
              {Object.hasOwn(shop.cart, featuredDraft.week) && (
                <button className="text-button" onClick={onCart}>
                  В корзину
                </button>
              )}
            </>
          ) : (
            <>
              <span className="weekly-ai-label">
                <Sparkles size={14} aria-hidden="true" /> ИИ-подбор
              </span>
              <h2>Готовое меню на пять дней</h2>
              <p>ИИ подберёт блюда по вашим предпочтениям. Привезём за две доставки.</p>
            </>
          )}
        </div>
        {isNewRation ? (
          <>
            <button type="button" className="primary" onClick={() => onWeek(nearest)}>
              Подобрать рацион <ChevronRight size={18} aria-hidden="true" />
            </button>
            <img src="/storefront/ration-robot.webp" width={760} height={728} alt="" />
          </>
        ) : (
          <img src="/images/salad.webp" alt="" />
        )}
      </div>
      <section className="shop-panel weekly-next">
        <h2>Короткий заказ на 2 или 3 дня</h2>
        <p>Еда с завтрашнего дня. Одна бесплатная доставка сегодня, ночью или завтра утром.</p>
        <div className="weekly-actions">
          {shortOrders.map(short => {
            const { days } = short;
            const key = shortRationKey(short);
            const paidOrder = orderForWeek(shop, key);
            return (
              <button
                key={days}
                className="secondary short-order-choice"
                type="button"
                onClick={() => onShortOrder(days)}
              >
                <span>На {days} дня</span>
                <small>{weekLabel(key, short)}{paidOrder ? ' · Оплачен' : shop.drafts[key] ? ' · Меню готово' : ''}</small>
              </button>
            );
          })}
        </div>
      </section>
      <section className="shop-panel weekly-next">
        <h2>{paid || featuredDraft ? 'Рацион на другую неделю' : 'Когда начать'}</h2>
        <div className="weekly-actions">
          {paid && (
            <button className="primary" onClick={() => onWeek(nearest)}>
              Заказать на следующую неделю
            </button>
          )}
          <button
            className="secondary"
            aria-expanded={choose}
            aria-controls={pickerId}
            onClick={() => setChoose(!choose)}
          >
            <CalendarDays size={17} /> Выбрать другую неделю
          </button>
        </div>
        {!choose && <p className="shop-muted">Ближайшая доступная неделя · {weekLabel(nearest)}</p>}
        <ul id={pickerId} className="week-options" hidden={!choose}>
          {weeks.map((week) => (
            <li key={week}>
              <button className="secondary" onClick={() => onWeek(week)}>
                {weekLabel(week)}
                {shop.drafts[week] && (
                  <small>{Object.hasOwn(shop.cart, week) ? 'В корзине' : 'Черновик'}</small>
                )}
              </button>
            </li>
          ))}
        </ul>
      </section>
      {drafts.some(({ week }) => week !== featuredDraft?.week) && (
        <section className="shop-panel">
          <h2>Меню на другие недели</h2>
          <ul className="shop-list">
            {drafts
              .filter(({ week }) => week !== featuredDraft?.week)
              .map((ration) => (
                <li key={ration.week}>
                  <button onClick={() => onWeek(ration.week)}>
                    <span>
                      <strong>{weekLabel(ration.week)}</strong>
                      <small>
                        {Object.hasOwn(shop.cart, ration.week) ? 'В корзине' : 'Черновик'}
                      </small>
                    </span>
                    <b>{money(totals(ration.plan).week)}</b>
                    <ChevronRight size={17} />
                  </button>
                </li>
              ))}
          </ul>
        </section>
      )}
    </section>
  );
}

function FreshSchedule({
  value,
  onChange,
}: {
  value: FreshSlot;
  onChange: (slot: FreshSlot) => void;
}) {
  const id = useId();
  return (
    <fieldset className="shop-slot-options shop-fresh-options">
      <legend>Время доставки товаров</legend>
      <div>
        {freshSlots.map((slot) => (
          <label key={slot}>
            <input
              type="radio"
              name={id}
              value={slot}
              checked={value === slot}
              onChange={() => onChange(slot)}
            />
            {slot}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Summary({
  amount,
  caption,
  children,
}: {
  amount: number;
  caption?: string;
  children: ReactNode;
}) {
  return (
    <aside className="shop-panel shop-summary" aria-label="Итог заказа">
      <div>
        <h2>Итого</h2>
        <strong>{money(amount)}</strong>
      </div>
      {caption && <p className="shop-muted">{caption}</p>}
      {children}
    </aside>
  );
}

export function CartPage({
  shop,
  onProducts,
  onWeekly,
  onEdit,
  onSlot,
  onFreshSlot,
  onSelect,
  onProductSelect,
  onQuantity,
  onRemove,
  onCheckout,
  onAddress,
  error,
  invalid,
}: {
  shop: Shop;
  onProducts: () => void;
  onWeekly: () => void;
  onEdit: (week: string) => void;
  onSlot: (week: string, index: 0 | 1, slot: string, date?: string) => void;
  onFreshSlot: (slot: FreshSlot) => void;
  onSelect: (week: string, selected: boolean) => void;
  onProductSelect: (image: string, selected: boolean) => void;
  onQuantity: (image: string, difference: number) => void;
  onRemove: (week: string) => void;
  onCheckout: () => void;
  onAddress: () => void;
  error: string;
  invalid: boolean;
}) {
  const weeks = Object.keys(shop.cart).sort();
  const { amount, products, rations } = selectedItems(shop);
  const count = products.length + rations.length;
  return (
    <section className="shop-page">
      <h1 tabIndex={-1}>Корзина</h1>
      {!weeks.length && !shop.products.length ? (
        <div className="shop-panel shop-empty">
          <ShoppingBasket size={36} />
          <h2>Корзина пока пуста</h2>
          <div className="weekly-actions">
            <button className="primary" onClick={onProducts}>
              За продуктами
            </button>
            <button className="secondary" onClick={onWeekly}>
              Рацион на неделю
            </button>
          </div>
        </div>
      ) : (
        <div className="shop-grid">
          <div className="shop-stack">
            <AddressPanel shop={shop} onAddress={onAddress} />
            {shop.products.length > 0 && (
              <section className="shop-panel">
                <h2>Доставка Ozon Fresh</h2>
                {shop.products.map((product) => (
                  <div className="shop-product-row" key={product.image}>
                    <input
                      type="checkbox"
                      checked={product.selected}
                      aria-label={`Выбрать ${product.name}`}
                      onChange={(event) => onProductSelect(product.image, event.target.checked)}
                    />
                    <img src={`/storefront/${product.image}.webp?v=2`} alt="" />
                    <div>
                      <strong>{product.name}</strong>
                      <small>{money(product.price)} за шт.</small>
                    </div>
                    <div className="shop-quantity">
                      <button
                        aria-label={`Уменьшить количество: ${product.name}`}
                        onClick={() => onQuantity(product.image, -1)}
                      >
                        <Minus size={16} />
                      </button>
                      <span>{product.quantity}</span>
                      <button
                        aria-label={`Увеличить количество: ${product.name}`}
                        disabled={product.quantity >= 99}
                        onClick={() => onQuantity(product.image, 1)}
                      >
                        <Plus size={16} />
                      </button>
                    </div>
                  </div>
                ))}
                <FreshSchedule value={shop.freshSlot} onChange={onFreshSlot} />
              </section>
            )}
            {weeks.map((week) => {
              const ration = shop.drafts[week];
              const price = totals(ration.plan);
              const [firstDay] = ration.plan.days;
              const [firstMeal] = getIncludedMeals(ration.plan.settings);
              const cover = firstDay.lunch[0] ?? firstDay[firstMeal][0];
              return (
                <article className="shop-panel cart-ration" key={week}>
                  <header>
                    <input
                      type="checkbox"
                      checked={shop.cart[week]}
                      aria-label={`Выбрать рацион на ${weekLabel(week, ration.plan.settings.shortOrder)}`}
                      onChange={(event) => onSelect(week, event.target.checked)}
                    />
                    <img src={byId[cover].image} alt="" />
                    <div>
                      <h2>{ration.plan.settings.shortOrder
                        ? 'Рацион на ' + ration.plan.settings.shortOrder.days + ' дня'
                        : 'Рацион на неделю'}</h2>
                      <p>
                        {weekLabel(week, ration.plan.settings.shortOrder)} · {dishCount(price.count)}
                      </p>
                    </div>
                    <strong>{money(price.week)}</strong>
                  </header>
                  <RationSchedule
                    ration={ration}
                    invalid={invalid && shop.cart[week]}
                    onSlot={(index, slot, date) => onSlot(week, index, slot, date)}
                  />
                  <footer>
                    <button className="text-button" onClick={() => onEdit(week)}>
                      Изменить меню
                    </button>
                    <button
                      className="text-button shop-remove"
                      aria-label={`Убрать рацион на ${weekLabel(week, ration.plan.settings.shortOrder)}`}
                      onClick={() => onRemove(week)}
                    >
                      <Trash2 size={17} /> Убрать
                    </button>
                  </footer>
                </article>
              );
            })}
            <button className="text-button" onClick={onWeekly}>
              Добавить рацион на другую неделю <ChevronRight size={16} />
            </button>
          </div>
          <Summary
            amount={amount}
            caption={count ? `Выбрано позиций: ${count}` : 'Выберите товары для оформления'}
          >
            {error && (
              <p className="shop-error" role="alert">
                {error}
              </p>
            )}
            <button className="primary full" disabled={!count} onClick={onCheckout}>
              Перейти к оформлению
            </button>
          </Summary>
        </div>
      )}
    </section>
  );
}

function AddressPanel({ shop, onAddress }: { shop: Shop; onAddress: () => void }) {
  return (
    <section className="shop-panel shop-address">
      <MapPin size={23} />
      <div>
        <h2>Адрес доставки</h2>
        {shop.address && (
          <p>
            {addressLabel(shop.address)}
            <small>{addressDetails(shop.address)}</small>
          </p>
        )}
      </div>
      <button className="text-button" onClick={onAddress}>
        {shop.address ? 'Изменить' : 'Указать адрес'}
      </button>
    </section>
  );
}

function RationNotices({ plan }: { plan: Plan }) {
  const notices = planNotices(plan);
  if (!notices.length) return null;
  return (
    <details className="shop-order-menu shop-ration-notices">
      <summary>
        Замечания к рациону ({notices.length}) <ChevronDown size={16} />
      </summary>
      <ul>
        {notices.map((notice, index) => (
          <li key={index}>{notice.message}</li>
        ))}
      </ul>
    </details>
  );
}

export function ShopCheckout({
  shop,
  onBack,
  onAddress,
  onSlot,
  onFreshSlot,
  onPay,
  error,
  invalid,
}: {
  shop: Shop;
  onBack: () => void;
  onAddress: () => void;
  onSlot: (week: string, index: 0 | 1, slot: string, date?: string) => void;
  onFreshSlot: (slot: FreshSlot) => void;
  onPay: () => void;
  error: string;
  invalid: boolean;
}) {
  const { products, rations, amount } = selectedItems(shop);
  return (
    <section className="shop-page">
      <button className="text-button shop-back" onClick={onBack}>
        <ArrowLeft size={17} /> В корзину
      </button>
      <h1 tabIndex={-1}>Оформление заказа</h1>
      <div className="shop-grid">
        <div className="shop-stack">
          <section className="shop-panel">
            <h2>Способ оплаты</h2>
            <div className="bank-payment">
              <span className="bank-card">
                <CreditCard size={18} /> Ozon Банк
              </span>
              <div>
                <strong>Карта Ozon Банка</strong>
              </div>
              <CheckCircle2 size={23} />
            </div>
          </section>
          <AddressPanel shop={shop} onAddress={onAddress} />
          {!!products.length && (
            <section className="shop-panel">
              <h2>Доставка Ozon Fresh</h2>
              <ul className="checkout-products">
                {products.map((p) => (
                  <li key={p.image}>
                    {p.name} × {p.quantity}
                  </li>
                ))}
              </ul>
              <FreshSchedule value={shop.freshSlot} onChange={onFreshSlot} />
            </section>
          )}
          {rations.map((ration) => (
            <section className="shop-panel" key={ration.week}>
              <h2>Рацион на {weekLabel(ration.week, ration.plan.settings.shortOrder)}</h2>
              <RationSchedule
                ration={ration}
                invalid={invalid}
                onSlot={(index, slot, date) => onSlot(ration.week, index, slot, date)}
              />
              <RationNotices plan={ration.plan} />
            </section>
          ))}
        </div>
        <Summary
          amount={amount}
          caption={`Доставок: ${Number(products.length > 0) + rations.reduce((count, ration) => count + rationDeliveryIndices(ration).length, 0)}`}
        >
          {error && (
            <p className="shop-error" role="alert">
              {error}
            </p>
          )}
          <button className="primary full pay-button" onClick={onPay}>
            Оплатить {money(amount)}
          </button>
          <p className="shop-muted shop-payment-note">Деньги не спишутся, доставка не состоится</p>
        </Summary>
      </div>
    </section>
  );
}

function DishesForDelivery({ plan, index }: { plan: Plan; index: 0 | 1 }) {
  const included = getIncludedMeals(plan.settings);
  return (
    <details className="shop-order-menu">
      <summary>
        Что приедет <ChevronDown size={16} />
      </summary>
      <ul>
        {deliveredDays(plan, index).map((day) => (
          <li key={day.day}>
            <strong>{rationDayNames(plan.settings)[day.day - 1]}</strong>
            <span>{included.flatMap((meal) => day[meal].map((id) => byId[id].name)).join(', ')}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function OrdersPage({
  shop,
  order,
  onOpen,
  onBack,
  onWeek,
  onShop,
}: {
  shop: Shop;
  order?: ShopOrder;
  onOpen: (id: string) => void;
  onBack: () => void;
  onWeek: (week: string) => void;
  onShop: () => void;
}) {
  if (!order)
    return (
      <section className="shop-page">
        <h1 tabIndex={-1}>Заказы</h1>
        {shop.orders.length ? (
          <ul className="shop-orders-list">
            {shop.orders.map((item) => (
              <li className="shop-panel" key={item.id}>
                <button onClick={() => onOpen(item.id)}>
                  <div>
                    <strong>Заказ № {item.id}</strong>
                    <small>{paidDateLabel.format(new Date(item.paidAt))}</small>
                    {item.rations.map((ration) => (
                      <small key={ration.week}>Рацион на {weekLabel(ration.week, ration.plan.settings.shortOrder)}</small>
                    ))}
                    {!!item.products.length && <small>Продукты Ozon Fresh</small>}
                  </div>
                  <span className="shop-status">Оплачен</span>
                  <b>{money(item.amount)}</b>
                  <ChevronRight size={18} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="shop-panel shop-empty">
            <ShoppingBasket size={36} />
            <h2>Заказов пока нет</h2>
            <button className="primary" onClick={onShop}>
              На витрину
            </button>
          </div>
        )}
      </section>
    );

  const scheduled = order.rations
    .flatMap((ration) =>
      rationDeliveryIndices(ration).map((index) => ({
        date: rationDeliveryDate(ration, index),
        slot: ration.slots[index],
        status: rationDeliveryStatus(ration, index),
      }))
    )
    .filter((delivery) => delivery.status !== 'Доставлено')
    .sort((a, b) => a.date.localeCompare(b.date) || a.slot.localeCompare(b.slot));
  const freshArrival = freshDeliveryDate(order);
  const waitingFresh = order.products.length > 0 && +freshArrival > Date.now();
  const next = waitingFresh
    ? order.freshSlot
    : scheduled[0] && `${dateLabel(scheduled[0].date)}, ${scheduled[0].slot}`;

  return (
    <section className="shop-page">
      <button className="text-button shop-back" onClick={onBack}>
        <ArrowLeft size={17} /> Все заказы
      </button>
      <h1 tabIndex={-1}>Заказ № {order.id}</h1>
      <div className="shop-grid">
        <div className="shop-stack">
          <div className="shop-panel shop-order-intro">
            <CheckCircle2 size={29} />
            <div>
              <h2>Заказ оплачен</h2>
              <p>{next ? `Ближайшая доставка: ${next}` : 'Все доставки завершены'}</p>
            </div>
          </div>
          <div className="shop-panel shop-address">
            <MapPin size={23} />
            <div>
              <h2>Куда привезём</h2>
              <p>
                {addressLabel(order.address)}
                <small>{addressDetails(order.address)}</small>
              </p>
            </div>
          </div>
          {!!order.products.length && (
            <section className="shop-panel">
              <h2>Доставка Ozon Fresh</h2>
              <p className="shop-muted">
                {waitingFresh ? `Ожидается · ${order.freshSlot}` : 'Доставлено'}
              </p>
              <ul className="checkout-products">
                {order.products.map((p) => (
                  <li key={p.image}>
                    {p.name} × {p.quantity}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {order.rations.map((ration) => (
            <section className="shop-panel" key={ration.week}>
              <h2>Рацион на {weekLabel(ration.week, ration.plan.settings.shortOrder)}</h2>
              <div className="shop-schedule">
                {rationDeliveryIndices(ration).map((index) => {
                  const status = rationDeliveryStatus(ration, index);
                  return (
                    <div className="shop-delivery-row" key={index}>
                      <div className="shop-delivery-line">
                        <Truck size={21} />
                        <div>
                          <strong className="shop-date">
                            {dateLabel(rationDeliveryDate(ration, index))},{' '}
                            {ration.slots[index]}
                          </strong>
                          <small>{deliveryContents(ration.plan, index)}</small>
                        </div>
                        <span className="shop-status">{status}</span>
                      </div>
                      <DishesForDelivery plan={ration.plan} index={index} />
                    </div>
                  );
                })}
              </div>
              <RationNotices plan={ration.plan} />
            </section>
          ))}
        </div>
        <Summary
          amount={order.amount}
          caption={`Оплачено через Ozon Банк · ${paidDateLabel.format(new Date(order.paidAt))}`}
        >
          {order.rations.some(ration => !ration.plan.settings.shortOrder) && (
            <button className="primary full" onClick={() => onWeek(bookableWeeks(shop)[0])}>
              Заказать на следующую неделю
            </button>
          )}
        </Summary>
      </div>
    </section>
  );
}
