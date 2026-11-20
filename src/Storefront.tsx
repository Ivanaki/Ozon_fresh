import { useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Heart,
  MessageCircle,
  Plane,
  BriefcaseBusiness,
  Smartphone,
  Sparkles,
  Star,
  X,
  CookingPot,
  Info,
} from 'lucide-react';
import { OzonIcon } from './OzonIcons';
import { money } from '../shared/types';
import type { Product } from './shop';

export type StoreTab = 'products' | 'catalog' | 'ready' | 'cart' | 'orders';
const image = (name: string) => `/storefront/${name}.webp?v=2`;

export function FreshHeader({
  onHome,
  onPhone,
  onCart,
  onOrders,
  cartCount,
  busy,
  onAddress,
  deliveryAddress,
}: {
  onHome: () => void;
  onPhone?: () => void;
  onCart: () => void;
  onOrders: () => void;
  cartCount: number;
  busy: boolean;
  onAddress: () => void;
  deliveryAddress: string | null;
}) {
  return (
    <header className="fresh-site-header">
      <div className="ozon-header-desktop">
        <div className="ozon-header-main store-container">
          <button className="ozon-logo" onClick={onHome} aria-label="Ozon Fresh — главная">
            <img src={image('ozon-logo')} alt="Ozon · Чёрная пятница" />
          </button>
          <button type="button" className="ozon-catalog-button" disabled>
            <OzonIcon name="grid" />
            Каталог
          </button>
          <div className="ozon-search">
            <span className="ozon-search-scope">
              Ozon fresh <span>×</span>
            </span>
            <input
              disabled
              aria-label="Найти с быстрой доставкой"
              placeholder="Найти с быстрой доставкой"
            />
            <button type="button" aria-label="Поиск" disabled>
              <OzonIcon name="search" />
            </button>
          </div>
          <div className="ozon-account-actions">
            <span className="ozon-demo-profile">
              <span>
                <OzonIcon name="user" />
              </span>
              Профиль
            </span>
            <button onClick={onOrders}>
              <OzonIcon name="orders" />
              Заказы
            </button>
            <button type="button" disabled>
              <OzonIcon name="heart" />
              Избранное
            </button>
            <button onClick={onCart}>
              <span className="ozon-cart-icon">
                <OzonIcon name="basket" />
                {cartCount > 0 && <b aria-label={`${cartCount} в корзине`}>{cartCount}</b>}
              </span>
              Корзина
            </button>
          </div>
        </div>
        <div className="ozon-service-row store-container">
          <nav aria-label="Сервисы Ozon">
            <button className="ozon-fresh-link" onClick={onHome}>
              <OzonIcon name="fresh" size={16} />
              Ozon fresh
            </button>
            <button type="button" disabled>
              <OzonIcon name="bank" size={16} />
              Ozon Банк
            </button>
            <button type="button" disabled>
              <Plane size={16} fill="currentColor" />
              Билеты, отели
            </button>
            <button type="button" disabled>
              <BriefcaseBusiness size={16} fill="currentColor" />
              Для бизнеса
              <ChevronDown size={12} />
            </button>
            <button type="button" disabled>Одежда</button>
            <button type="button" disabled>Электроника</button>
            <button type="button" disabled>Товары за 1₽</button>
            <button type="button" disabled>Сертификаты</button>
            <button type="button" disabled>Склад для Ozon</button>
          </nav>
          <div className="ozon-locale">
            <button
              className="ozon-address-button"
              onClick={onAddress}
              title={deliveryAddress ?? undefined}
            >
              {deliveryAddress ?? 'Москва. Уточнить адрес'}
            </button>
            <span className="ozon-language">
              <i />
              RU
            </span>
          </div>
        </div>
      </div>
      <div className="fresh-native-header">
        <button
          onClick={onAddress}
          className="fresh-native-brand"
          aria-label="Изменить адрес доставки"
        >
          <img src={image('mobile-fresh-icon')} alt="" />
          <span>
            <b>fresh · за 2 часа</b>
            <small>
              <span>{deliveryAddress ?? 'Уточнить адрес'}</span> <ChevronDown size={13} />
            </small>
          </span>
        </button>
        <button onClick={onHome} className="fresh-native-close" aria-label="На главную">
          <X size={20} />
        </button>
      </div>
      {onPhone && (
        <button className="detached-phone-button" onClick={onPhone} disabled={busy}>
          <Smartphone size={19} />
          <span>
            Телефонная
            <br />
            версия
          </span>
        </button>
      )}
    </header>
  );
}

const topCategories = [
  'ПРОДУКТЫ',
  'ДЛЯ МАМ И ДЕТЕЙ',
  'КРАСОТА И ЗДОРОВЬЕ',
  'ДОМ И УЮТ',
  'ЗООТОВАРЫ',
  'ЭЛЕКТРОНИКА И ТЕХНИКА',
  'ОДЕЖДА И УКРАШЕНИЯ',
  'КНИГИ И КАНЦЕЛЯРИЯ',
];
const quick = [
  ['quick-sale', 'Скидки и акции'],
  ['quick-past', 'Прошлые покупки'],
  ['quick-soon', 'Съешьте скорее'],
  ['quick-fresh', 'Продукты Ozon fresh'],
  ['quick-delivery', 'Доставка от продавцов'],
  ['quick-faq', 'Вопросы и ответы'],
];

function WeeklyEntry({
  start,
  variant = 'banner',
}: {
  start: () => void;
  variant?: 'banner' | 'compact' | 'promo';
}) {
  return (
    <section className={`weekly-integration weekly-${variant}`}>
      <div className="weekly-integration-copy">
        {variant !== 'promo' && (
          <span className="weekly-new">
            <Sparkles size={14} />
            Новое в Ozon fresh
          </span>
        )}
        <h2>Рацион на неделю</h2>
        <p>5 дней, 15 приёмов пищи и две доставки без доплаты</p>
        <button className="primary" onClick={start}>
          Открыть рацион
          <ArrowRight size={18} />
        </button>
      </div>
      {variant === 'promo' ? (
        <img className="weekly-promo-dish" src="/storefront/promo-weekly-salmon.webp" alt="" />
      ) : (
        <div className="weekly-integration-images">
          <img src="/images/salad.webp" alt="" />
          <img src="/images/pancakes.webp" alt="" />
        </div>
      )}
    </section>
  );
}
const products = [
  {
    image: 'product-sausage',
    price: 369,
    old: 629,
    discount: 41,
    brand: 'Мясницкий Ряд',
    name: 'Колбаса сырокопченая Сальчичон Премиум, 300 г, Мясницкий ряд',
    rating: '4.9',
    reviews: '793 отзыва',
  },
  {
    image: 'product-cheese',
    price: 169,
    old: 239,
    discount: 29,
    brand: 'Село Зеленое',
    name: 'Сыр Гауда Премиум 40%, 180 г, Село Зеленое',
    rating: '4.9',
    reviews: '3 165 отзывов',
  },
  {
    image: 'product-blueberry',
    price: 269,
    old: 319,
    discount: 15,
    brand: 'Артфрут',
    name: 'Голубика, 125 г, Артфрут',
    rating: '4.9',
    reviews: '6 164 отзыва',
  },
  {
    image: 'product-turkey',
    price: 289,
    old: 359,
    discount: 19,
    brand: 'Индилайт',
    name: 'Филе бедра индейки 410 г, Индилайт, охлажденное',
    rating: '4.9',
    reviews: '35 717 отзывов',
  },
  {
    image: 'product-tomato',
    price: 199,
    old: 254,
    discount: 21,
    brand: '',
    name: 'Томаты Черри, красные, на ветке, Сладкая ягода, 200 г, РОСТ',
    rating: '4.9',
    reviews: '8 441 отзыв',
  },
  {
    image: 'product-russian-cheese',
    price: 169,
    old: 289,
    discount: 41,
    brand: 'Село Зеленое',
    name: 'Сыр Российский 50%, 180 г, Село Зеленое',
    rating: '5.0',
    reviews: '4 247 отзывов',
  },
];
function StoreProducts({
  onProduct,
  onAdd,
}: {
  onProduct: (product: Product) => void;
  onAdd: (product: Product) => void;
}) {
  return (
    <section className="store-products-block store-white">
      <h2>Скидки недели</h2>
      <button type="button" className="store-see-all" disabled>
        Смотреть всё →
      </button>
      <div className="store-product-grid">
        {products.map((p) => (
          <article className="store-product" key={p.image}>
            <div className="store-product-image">
              <img src={image(p.image)} alt={p.name} loading="lazy" />
              <Heart size={21} />
            </div>
            <div className="product-price">
              <b>{money(p.price)}</b>
              <del>{money(p.old)}</del>
              <span>−{p.discount}%</span>
            </div>
            {p.brand && <strong>{p.brand}</strong>}
            <p>
              <button className="store-product-title" onClick={() => onProduct(p)}>
                {p.name}
              </button>
            </p>
            <div className="product-rating">
              <Star size={13} fill="currentColor" />
              <b>{p.rating}</b>
              <MessageCircle size={12} fill="currentColor" />
              {p.reviews}
            </div>
            <button
              className="store-add"
              onClick={() => onAdd(p)}
              aria-label={`В корзину: ${p.name}`}
            >
              <OzonIcon name="basket" size={23} />В корзину
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}
function DesktopStorefront({
  start,
  onProduct,
  onAdd,
}: {
  start: () => void;
  onProduct: (product: Product) => void;
  onAdd: (product: Product) => void;
}) {
  const [slide, setSlide] = useState(false);
  return (
    <div className="desktop-storefront store-container">
      <div className="store-title-row">
        <h1>Ozon fresh</h1>
        <button className="weekly-nav-link" onClick={start}>
          <Sparkles size={16} />
          Рацион на неделю<span>Новое</span>
        </button>
      </div>
      <nav className="store-category-bar" aria-label="Категории Ozon Fresh">
        {topCategories.map((x) => (
          <button key={x} type="button" disabled>
            {x}
          </button>
        ))}
      </nav>
      <section className="store-promo-panel store-white">
        <div className="store-promo-grid">
          <WeeklyEntry variant="promo" start={start} />
          <div className="store-stacked-promos">
            <button type="button" disabled>
              <img src={image('promo-meat')} alt="Мясная лавка" />
            </button>
            <button type="button" disabled>
              <img src={image('promo-fish')} alt="Рыба и морепродукты — до −30%" />
            </button>
          </div>
          <button type="button" disabled>
            <img src={image('promo-energy')} alt="Взбодриться" />
          </button>
          <button type="button" disabled>
            <img src={image(slide ? 'promo-care' : 'promo-yelli')} alt="Yelli — обед для всех!" />
          </button>
          <button
            className="store-carousel-next"
            aria-label="Следующие предложения"
            onClick={() => setSlide(!slide)}
          >
            <ArrowRight size={25} />
          </button>
        </div>
        <div className="store-quick-grid">
          {quick.map(([asset, title]) => (
            <button key={asset} type="button" disabled>
              <img src={image(asset)} alt={title} />
            </button>
          ))}
        </div>
      </section>
      <WeeklyEntry start={start} />
      <section className="store-flash-sale store-white">
        <button type="button" className="sale-side" disabled>
          <img src={image('sale-left')} alt="Скидки — все товары" loading="lazy" />
        </button>
        <div className="flash-sale-middle">
          <div className="flash-heading">
            <h2>Распродажа 11-11</h2>
            <Info size={16} />
            <button type="button" disabled>
              Ещё
              <ChevronRight size={17} />
            </button>
          </div>
          <div className="flash-products">
            {[
              ['sale-sausage', '279', '349', '21', '82'],
              ['sale-coffee', '319', '519', '39', '23'],
              ['sale-ariel', '599', '1399', '58', '53'],
            ].map(([im, price, old, discount, left]) => (
              <button key={im} type="button" disabled>
                <img src={image(im)} alt="Товар распродажи" loading="lazy" />
                <span className="flash-product-prices">
                  <b>{price} ₽</b>
                  <del>{old} ₽</del>
                  <span>−{discount}%</span>
                </span>
                <span className="flash-product-limit">До 2 ед</span>
                <span className="flash-product-stock">{left} ед</span>
                <i />
              </button>
            ))}
          </div>
        </div>
        <button type="button" className="sale-side" disabled>
          <img src={image('sale-right')} alt="Выгодные предложения — все товары" loading="lazy" />
        </button>
      </section>
      <StoreProducts onProduct={onProduct} onAdd={onAdd} />
      <section className="store-desktop-categories store-white">
        <h2>Очень вкусные продукты</h2>
        <div>
          {[
            ['category-fresh', 'Продукты Ozon fresh'],
            ['category-ready', 'Готовая еда'],
            ['category-vegetables', 'Овощи, фрукты, зелень'],
            ['category-milk', 'Молочные продукты и яйца'],
            ['category-meat', 'Мясо, птица и рыба'],
            ['category-new', 'Новинки'],
          ].map(([im, title]) => (
            <button
              key={im}
              type="button"
              onClick={im === 'category-ready' ? start : undefined}
              disabled={im !== 'category-ready'}
            >
              <img src={image(im)} alt="" loading="lazy" />
              <span>{title}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

type Tile = { image: string; label: string; span?: number; tall?: boolean; ready?: boolean };
const t = (image: string, label: string, span = 1, tall = false, ready = false): Tile => ({
  image,
  label,
  span,
  tall,
  ready,
});
const lifestyle = [
  t('m-cozy', 'Уютные вечера', 2),
  t('m-new', 'Новинки'),
  t('m-healthy', 'Здоровое питание'),
  t('m-luxury', 'Роскошный максимум'),
  t('m-energy', 'Взбодриться'),
];
const mobileSections: { title: string; tiles: Tile[] }[] = [
  {
    title: 'Продукты от Ozon fresh',
    tiles: [
      t('m-fresh-new', 'Новинки'),
      t('m-fresh-ready', 'Готовая еда Ozon fresh', 1, false, true),
      t('m-fresh-products', 'Продукты на каждый день'),
    ],
  },
  {
    title: 'Готовые блюда',
    tiles: [
      t('m-main-dishes', 'Первые и вторые блюда', 2, false, true),
      t('m-streetfood', 'Стритфуд', 1, false, true),
      t('m-breakfast', 'Завтраки', 1, false, true),
      t('m-salads', 'Салаты и закуски', 1, false, true),
      t('m-restaurant', 'Ресторанная коллекция', 1, false, true),
    ],
  },
  {
    title: 'Овощи, фрукты и зелень',
    tiles: [
      t('m-season', 'Сейчас сезон'),
      t('m-vegetables', 'Овощи, грибы и зелень'),
      t('m-fruit', 'Фрукты и ягоды'),
    ],
  },
  {
    title: 'Хлеб и выпечка',
    tiles: [
      t('m-bake-own', 'Печём сами', 2),
      t('m-bread', 'Хлеб'),
      t('m-cookies', 'Печенье и сладкая выпечка'),
      t('m-savory', 'Несладкая выпечка'),
      t('m-crispbread', 'Хлебцы и сухари'),
    ],
  },
  {
    title: 'Молочное и яйца',
    tiles: [
      t('m-milk', 'Молоко, сливки и яйца'),
      t('m-cheese', 'Сыры'),
      t('m-yogurt', 'Йогурты, сырки и десерты'),
      t('m-kefir', 'Кефир, творог и сметана'),
      t('m-altmilk', 'Альтернативное молоко'),
      t('m-kidsmilk', 'Для детей'),
      t('m-lactose', 'Без лактозы'),
      t('m-dairy-breakfast', 'Завтраки', 2),
    ],
  },
  {
    title: 'Мясо, птица и рыба',
    tiles: [
      t('m-meat', 'Мясо и птица', 1, true),
      t('m-sausages', 'Колбасы и сосиски', 2),
      t('m-fish', 'Рыба и морепродукты', 2),
    ],
  },
  {
    title: 'Заморозка',
    tiles: [
      t('m-icecream', 'Мороженое и лёд'),
      t('m-frozenveg', 'Овощи и ягоды'),
      t('m-seafood', 'Рыба и дары моря'),
      t('m-dumplings', 'Пельмени, блины и вареники'),
      t('m-semi', 'Полуфабрикаты', 2),
    ],
  },
  {
    title: 'Бакалея',
    tiles: [
      t('m-pasta', 'Макароны, крупы и мука'),
      t('m-canned', 'Консервация'),
      t('m-oil', 'Масло, соусы'),
      t('m-cereal', 'Сухие завтраки'),
      t('m-tea', 'Чай, кофе и какао'),
      t('m-spices', 'Сахар, соль и специи'),
    ],
  },
  {
    title: 'Вода и напитки',
    tiles: [
      t('m-cold-drinks', 'Доставим прохладными'),
      t('m-soda', 'Газировка и холодный чай', 2),
      t('m-water', 'Вода'),
      t('m-wine', 'Пиво, вино и энергетики'),
      t('m-juice', 'Соки и морсы'),
    ],
  },
  {
    title: 'Сладости и орехи',
    tiles: [
      t('m-chocolate', 'Шоколад и конфеты', 2),
      t('m-biscuits', 'Печенье и вафли'),
      t('m-marshmallow', 'Зефир, пастила и мармелад'),
      t('m-desserts', 'Торты и пирожные', 2),
      t('m-jam', 'Варенье, мёд и пасты'),
      t('m-nuts', 'Орехи и сухофрукты'),
      t('m-bars', 'Батончики и мюсли'),
    ],
  },
  {
    title: 'Снеки',
    tiles: [
      t('m-snacks', 'Мясные, рыбные, овощные'),
      t('m-chips', 'Чипсы, сухарики и сушки'),
      t('m-popcorn', 'Попкорн, соломка и сырные снеки'),
      t('m-cinema', 'Киноманам', 3),
    ],
  },
  {
    title: 'И ещё много всего',
    tiles: [
      t('m-pharmacy', 'Аптека', 2),
      t('m-beauty', 'Красота и личная гигиена'),
      t('m-baby', 'Детям', 1, true),
      t('m-electronics', 'Электроника и бытовая техника', 2),
      t('m-pets', 'Для животных', 2),
      t('m-home', 'Дом и быт', 2),
      t('m-auto', 'Автотовары'),
    ],
  },
];
function MobileTiles({
  tiles,
  onReady,
  priority = false,
}: {
  tiles: Tile[];
  onReady: () => void;
  priority?: boolean;
}) {
  return (
    <div className="native-tile-grid">
      {tiles.map((tile) => (
        <button
          className={`native-category-tile tile-span-${tile.span ?? 1} ${tile.tall ? 'tile-tall' : ''}`}
          key={tile.image}
          type="button"
          disabled={!tile.ready}
          onClick={tile.ready ? onReady : undefined}
          aria-label={tile.label}
        >
          <img src={image(tile.image)} alt={tile.label} loading={priority ? 'eager' : 'lazy'} />
        </button>
      ))}
    </div>
  );
}
function MobileSearch() {
  return (
    <div className="native-search-bar">
      <div>
        <OzonIcon name="search" size={19} />
        <input
          disabled
          placeholder="Найти с быстрой доставкой"
          aria-label="Найти с быстрой доставкой"
        />
      </div>
    </div>
  );
}

function MobileStorefront({
  tab,
  onTab,
  start,
  onProduct,
  onAdd,
}: {
  tab: StoreTab;
  onTab: (tab: StoreTab) => void;
  start: () => void;
  onProduct: (product: Product) => void;
  onAdd: (product: Product) => void;
}) {
  if (tab === 'ready')
    return (
      <div className="mobile-storefront">
        <MobileSearch />
        <section className="native-section native-first">
          <MobileTiles
            tiles={[t('r-new', 'Новинки'), t('r-sale', 'Скидки'), t('r-soon', 'Съешьте скорее')]}
            onReady={start}
            priority
          />
        </section>
        <section className="native-section">
          <h2>Вся готовая еда</h2>
          <MobileTiles
            tiles={[
              t('r-taste', 'Найдите свой вкус', 2, false, true),
              t('r-combo', 'Комбо', 1, false, true),
            ]}
            onReady={start}
          />
        </section>
        <div className="native-weekly-wrap">
          <WeeklyEntry variant="compact" start={start} />
        </div>
        <section className="native-section">
          <h2>Основное меню</h2>
          <MobileTiles
            tiles={[
              t('r-breakfast', 'Завтраки', 1, false, true),
              t('r-main', 'Вторые блюда', 1, false, true),
              t('r-street', 'Стритфуд', 1, false, true),
              t('r-soup', 'Супы', 1, false, true),
              t('r-salads', 'Закуски и салаты', 1, false, true),
              t('r-dessert', 'Десерты', 1, false, true),
            ]}
            onReady={start}
          />
        </section>
      </div>
    );
  return (
    <div className="mobile-storefront">
      <MobileSearch />
      <section className="native-section native-first">
        <MobileTiles tiles={lifestyle} onReady={() => onTab('ready')} priority />
      </section>
      <div className="native-weekly-wrap">
        <WeeklyEntry variant="compact" start={start} />
      </div>
      <StoreProducts onProduct={onProduct} onAdd={onAdd} />
      {mobileSections.map((section) => (
        <section className="native-section" key={section.title}>
          <h2>{section.title}</h2>
          <MobileTiles tiles={section.tiles} onReady={() => onTab('ready')} />
        </section>
      ))}
    </div>
  );
}
export function FreshHome({
  tab,
  onTab,
  start,
  onProduct,
  onAdd,
}: {
  tab: StoreTab;
  onTab: (tab: StoreTab) => void;
  start: () => void;
  onProduct: (product: Product) => void;
  onAdd: (product: Product) => void;
}) {
  return (
    <>
      <DesktopStorefront start={start} onProduct={onProduct} onAdd={onAdd} />
      <MobileStorefront tab={tab} onTab={onTab} start={start} onProduct={onProduct} onAdd={onAdd} />
    </>
  );
}
export function FreshMobileNavigation({
  tab,
  onTab,
}: {
  tab: StoreTab;
  onTab: (tab: StoreTab) => void;
}) {
  return (
    <div className="native-bottom-fixed">
      <nav className="native-bottom-nav" aria-label="Мобильная навигация">
        {(['products', 'catalog', 'ready', 'cart', 'orders'] as StoreTab[]).map((item, i) => (
          <button key={item} className={tab === item ? 'active' : ''} onClick={() => onTab(item)}>
            {i === 0 ? (
              <OzonIcon name="fresh" size={24} />
            ) : i === 1 ? (
              <OzonIcon name="grid" size={26} />
            ) : i === 2 ? (
              <CookingPot size={26} />
            ) : i === 3 ? (
              <OzonIcon name="basket" size={26} />
            ) : (
              <OzonIcon name="orders" size={24} />
            )}
            <span>{['Продукты', 'Каталог', 'Готовое', 'Корзина', 'Заказы'][i]}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
