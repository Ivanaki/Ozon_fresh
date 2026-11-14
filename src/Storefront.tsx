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

export type StoreTab = 'products' | 'catalog' | 'ready' | 'cart';
const image = (name: string) => `/storefront/${name}.webp?v=2`;
const ozon = 'https://www.ozon.ru';
const external = { target: '_blank', rel: 'noreferrer' } as const;

export function FreshHeader({
  onHome,
  onPhone,
  onCart,
  busy,
}: {
  onHome: () => void;
  onPhone?: () => void;
  onCart: () => void;
  busy: boolean;
}) {
  return (
    <header className="fresh-site-header">
      <div className="ozon-header-desktop">
        <div className="ozon-header-main store-container">
          <button className="ozon-logo" onClick={onHome} aria-label="Ozon Fresh — главная">
            <img src={image('ozon-logo')} alt="Ozon · Чёрная пятница" />
          </button>
          <a
            className="ozon-catalog-button"
            href={`${ozon}/category/supermarket-25000/`}
            {...external}
          >
            <OzonIcon name="grid" />
            Каталог
          </a>
          <form className="ozon-search" action={`${ozon}/search/`} target="_blank">
            <span className="ozon-search-scope">
              Ozon fresh <span>×</span>
            </span>
            <input
              name="text"
              aria-label="Найти с быстрой доставкой"
              placeholder="Найти с быстрой доставкой"
            />
            <input name="miniapp" type="hidden" value="supermarket" />
            <button aria-label="Поиск">
              <OzonIcon name="search" />
            </button>
          </form>
          <div className="ozon-account-actions">
            <a className="ozon-login" href={`${ozon}/my/main`} {...external}>
              <span>
                <OzonIcon name="user" />
                <i />
              </span>
              Войти
            </a>
            <a href={`${ozon}/my/orderlist/`} {...external}>
              <OzonIcon name="orders" />
              Заказы
            </a>
            <a href={`${ozon}/my/favorites`} {...external}>
              <OzonIcon name="heart" />
              Избранное
            </a>
            <button onClick={onCart}>
              <OzonIcon name="basket" />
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
            <a href={`${ozon}/fintech/signin`} {...external}>
              <OzonIcon name="bank" size={16} />
              Ozon Банк
            </a>
            <a href={`${ozon}/travel/`} {...external}>
              <Plane size={16} fill="currentColor" />
              Билеты, отели
            </a>
            <a href="https://business.ozon.ru/" {...external}>
              <BriefcaseBusiness size={16} fill="currentColor" />
              Для бизнеса
              <ChevronDown size={12} />
            </a>
            <a href={`${ozon}/category/odezhda-obuv-i-aksessuary-7500/`} {...external}>
              Одежда
            </a>
            <a href={`${ozon}/category/elektronika-15500/`} {...external}>
              Электроника
            </a>
            <a href={`${ozon}/highlight/ozon-bank-1332387/`} {...external}>
              Товары за 1₽
            </a>
            <a href={`${ozon}/category/podarochnye-sertifikaty-37234/`} {...external}>
              Сертификаты
            </a>
            <a href="https://sklad.ozon.ru/" {...external}>
              Склад для Ozon
            </a>
          </nav>
          <div className="ozon-locale">
            <span title="Фиксированный адрес демонстрации: Москва, Тверская улица, 12, стр. 2">
              Москва. Уточнить адрес
            </span>
            <span className="ozon-language">
              <i />
              RU
            </span>
          </div>
        </div>
      </div>
      <div className="fresh-native-header">
        <button onClick={onHome} className="fresh-native-brand" aria-label="Fresh — главная">
          <img src={image('mobile-fresh-icon')} alt="" />
          <span>
            <b>fresh · за 2 часа</b>
            <small>
              Тверская ул., 12, стр. 2 <ChevronDown size={13} />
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
  ['quick-sale', 'Скидки и акции', '/highlight/skidki-i-aktsii-1128802/'],
  ['quick-past', 'Прошлые покупки', '/express/past_purchases/'],
  ['quick-soon', 'Съешьте скорее', '/highlight/seshte-skoree-2833100/'],
  ['quick-fresh', 'Продукты Ozon fresh', '/highlight/produkty-ot-ozon-fresh-2993923/'],
  ['quick-delivery', 'Доставка от продавцов', '/highlight/dostavka-ot-prodavtsov-1441745/'],
  ['quick-faq', 'Вопросы и ответы', 'https://docs.ozon.ru/common/ozon-fresh/'],
];

function WeeklyEntry({
  start,
  resume,
  total,
  compact = false,
}: {
  start: () => void;
  resume?: () => void;
  total?: number;
  compact?: boolean;
}) {
  return (
    <section className={`weekly-integration ${compact ? 'weekly-compact' : ''}`}>
      <div className="weekly-integration-copy">
        <span className="weekly-new">
          <Sparkles size={14} />
          Новое в Ozon fresh
        </span>
        <h2>Рацион на неделю</h2>
        <p>5 дней, 15 готовых блюд и две доставки без доплаты</p>
        <button className="primary" onClick={start}>
          Собрать мой рацион
          <ArrowRight size={18} />
        </button>
        {resume && (
          <button className="weekly-resume" onClick={resume}>
            Мой сохранённый рацион · {money(total!)}
            <ChevronRight size={15} />
          </button>
        )}
      </div>
      <div className="weekly-integration-images">
        <img src="/images/salad.webp" alt="" />
        <img src="/images/pancakes.webp" alt="" />
      </div>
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
function StoreProducts() {
  return (
    <section className="store-products-block store-white">
      <h2>Скидки недели</h2>
      <a href={`${ozon}/highlight/skidki-i-aktsii-1128802/`} {...external}>
        Смотреть всё →
      </a>
      <div className="store-product-grid">
        {products.map((p) => (
          <a
            className="store-product"
            key={p.image}
            href={`${ozon}/search/?text=${encodeURIComponent(p.name)}&miniapp=supermarket`}
            {...external}
          >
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
            <p>{p.name}</p>
            <div className="product-rating">
              <Star size={13} fill="currentColor" />
              <b>{p.rating}</b>
              <MessageCircle size={12} fill="currentColor" />
              {p.reviews}
            </div>
            <span className="store-add">
              <OzonIcon name="basket" size={23} />
              За 30 минут
            </span>
          </a>
        ))}
      </div>
    </section>
  );
}
function DesktopStorefront({
  start,
  resume,
  total,
}: {
  start: () => void;
  resume?: () => void;
  total?: number;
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
          <a key={x} href={`${ozon}/category/supermarket-25000/`} {...external}>
            {x}
          </a>
        ))}
      </nav>
      <section className="store-promo-panel store-white">
        <div className="store-promo-grid">
          <a href={`${ozon}/highlight/5018879/`} {...external}>
            <img src={image('promo-care')} alt="Покупаю — помогаю" />
          </a>
          <div className="store-stacked-promos">
            <a href={`${ozon}/highlight/75122`} {...external}>
              <img src={image('promo-meat')} alt="Мясная лавка" />
            </a>
            <a href={`${ozon}/highlight/5093168`} {...external}>
              <img src={image('promo-fish')} alt="Рыба и морепродукты — до −30%" />
            </a>
          </div>
          <a href={`${ozon}/highlight/5038825`} {...external}>
            <img src={image('promo-energy')} alt="Взбодриться" />
          </a>
          <a href={`${ozon}/highlight/5019816`} {...external}>
            <img src={image(slide ? 'promo-care' : 'promo-yelli')} alt="Yelli — обед для всех!" />
          </a>
          <button
            className="store-carousel-next"
            aria-label="Следующие предложения"
            onClick={() => setSlide(!slide)}
          >
            <ArrowRight size={25} />
          </button>
        </div>
        <div className="store-quick-grid">
          {quick.map(([asset, title, url]) => (
            <a key={asset} href={url.startsWith('http') ? url : ozon + url} {...external}>
              <img src={image(asset)} alt={title} />
            </a>
          ))}
        </div>
      </section>
      <WeeklyEntry start={start} resume={resume} total={total} />
      <section className="store-flash-sale store-white">
        <a
          className="sale-side"
          href={`${ozon}/highlight/rasprodazha-11-11-5080561/`}
          {...external}
        >
          <img src={image('sale-left')} alt="Скидки — все товары" loading="lazy" />
        </a>
        <div className="flash-sale-middle">
          <div className="flash-heading">
            <h2>Распродажа 11-11</h2>
            <Info size={16} />
            <a href={`${ozon}/highlight/rasprodazha-11-11-5080561/`} {...external}>
              Ещё
              <ChevronRight size={17} />
            </a>
          </div>
          <div className="flash-products">
            {[
              ['sale-sausage', '279', '349', '21', '82'],
              ['sale-coffee', '319', '519', '39', '23'],
              ['sale-ariel', '599', '1399', '58', '53'],
            ].map(([im, price, old, discount, left]) => (
              <a key={im} href={`${ozon}/highlight/rasprodazha-11-11-5080561/`} {...external}>
                <img src={image(im)} alt="Товар распродажи" loading="lazy" />
                <div>
                  <b>{price} ₽</b>
                  <del>{old} ₽</del>
                  <span>−{discount}%</span>
                </div>
                <p>До 2 ед</p>
                <span>{left} ед</span>
                <i />
              </a>
            ))}
          </div>
        </div>
        <a
          className="sale-side"
          href={`${ozon}/highlight/rasprodazha-11-11-5080561/`}
          {...external}
        >
          <img src={image('sale-right')} alt="Выгодные предложения — все товары" loading="lazy" />
        </a>
      </section>
      <StoreProducts />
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
            <button onClick={title === 'Готовая еда' ? start : undefined} key={im}>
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
          onClick={
            tile.ready
              ? onReady
              : () =>
                  window.open(
                    `${ozon}/search/?text=${encodeURIComponent(tile.label)}&miniapp=supermarket`,
                    '_blank',
                    'noopener,noreferrer'
                  )
          }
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
    <form className="native-search-bar" action={`${ozon}/search/`} target="_blank">
      <div>
        <OzonIcon name="search" size={19} />
        <input
          name="text"
          placeholder="Найти с быстрой доставкой"
          aria-label="Найти с быстрой доставкой"
        />
        <input type="hidden" name="miniapp" value="supermarket" />
      </div>
    </form>
  );
}

function MobileStorefront({
  tab,
  onTab,
  start,
  resume,
  total,
}: {
  tab: StoreTab;
  onTab: (tab: StoreTab) => void;
  start: () => void;
  resume?: () => void;
  total?: number;
}) {
  if (tab === 'cart')
    return (
      <div className="mobile-storefront">
        <section className="native-empty-cart">
          <img src={image('mobile-fridge')} alt="Пустой холодильник" />
          <h1>Здесь пока пусто</h1>
          <p>Добавьте товары, чтобы оформить заказ</p>
          <button className="primary" onClick={() => onTab('products')}>
            Начать покупки
          </button>
        </section>
        <section className="native-section">
          <h2>Рекомендуем</h2>
          <WeeklyEntry compact start={start} resume={resume} total={total} />
        </section>
      </div>
    );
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
          <WeeklyEntry compact start={start} resume={resume} total={total} />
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
        <WeeklyEntry compact start={start} resume={resume} total={total} />
      </div>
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
  resume,
  total,
}: {
  tab: StoreTab;
  onTab: (tab: StoreTab) => void;
  start: () => void;
  resume?: () => void;
  total?: number;
}) {
  return (
    <>
      <DesktopStorefront start={start} resume={resume} total={total} />
      <MobileStorefront tab={tab} onTab={onTab} start={start} resume={resume} total={total} />
    </>
  );
}
export function FreshMobileNavigation({
  tab,
  onTab,
  showTerms,
}: {
  tab: StoreTab;
  onTab: (tab: StoreTab) => void;
  showTerms: boolean;
}) {
  return (
    <div className="native-bottom-fixed">
      {showTerms && (
        <div className="native-order-terms">
          <strong>Заказ от 500 ₽</strong>
          <i>·</i>
          <span>доставка 99 ₽</span>
          <ChevronDown size={13} />
        </div>
      )}
      <nav className="native-bottom-nav" aria-label="Мобильная навигация">
        {(['products', 'catalog', 'ready', 'cart'] as StoreTab[]).map((item, i) => (
          <button key={item} className={tab === item ? 'active' : ''} onClick={() => onTab(item)}>
            {i === 0 ? (
              <OzonIcon name="fresh" size={24} />
            ) : i === 1 ? (
              <OzonIcon name="grid" size={26} />
            ) : i === 2 ? (
              <CookingPot size={26} />
            ) : (
              <OzonIcon name="basket" size={26} />
            )}
            <span>{['Продукты', 'Каталог', 'Готовое', 'Корзина'][i]}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
