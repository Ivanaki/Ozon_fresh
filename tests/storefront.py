"""Visual and navigation checks of the reference storefront; no paid AI calls."""
import json
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from demo_url import BASE

OUT = Path(__file__).resolve().parent.parent / 'test-results'
OUT.mkdir(exist_ok=True)

def visible_images_loaded(surface):
    surface.locator('body').evaluate('''async () => {
      await document.fonts.ready;
      const images = [...document.images].filter(i => {
        const r = i.getBoundingClientRect();
        return r.width && r.height && r.bottom > 0 && r.top < innerHeight;
      });
      await Promise.all(images.map(i => i.decode()));
    }''')

def capture(page, name, surface=None):
    visible_images_loaded(surface or page)
    page.screenshot(path=str(OUT / f'storefront-{name}.png'), animations='disabled')

def expect_disabled_group(surface, selector, count):
    expect(surface.locator(selector)).to_have_count(count)
    expect(surface.locator(f'{selector}:disabled')).to_have_count(count)

with sync_playwright() as p:
    browser = p.chromium.launch(channel='chrome', headless=True)
    page = browser.new_page(viewport={'width':1707, 'height':932}, locale='ru-RU')
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(BASE)
    phone = page.frame_locator('iframe[title="Телефонная версия Ozon Fresh"]')
    expect(phone.get_by_role('navigation', name='Мобильная навигация')).to_be_visible()
    expect(page.get_by_role('button', name='Телефон', exact=True)).to_have_attribute('aria-pressed', 'true')
    page.keyboard.press('Tab')
    computer = page.get_by_role('button', name='Компьютер', exact=True)
    expect(computer).to_be_focused()
    computer.press('Enter')
    expect(page.get_by_role('heading', name='Ozon fresh', exact=True)).to_be_visible()
    capture(page, 'desktop')
    expect_disabled_group(page, '.store-promo-grid > button:has(img)', 1)
    expect_disabled_group(page, '.store-stacked-promos > button', 2)
    expect(page.locator('.store-promo-grid > .weekly-integration')).to_be_visible()
    expect(page.get_by_role('heading', name='Рацион на неделю с ИИ', exact=True)).to_have_count(1)
    expect(page.locator('.weekly-promo p')).to_have_text('Готовое меню на 5 будней или на 2–3 дня')
    expect_disabled_group(page, '.store-quick-grid > button', 6)
    expect_disabled_group(page, '.store-category-bar > button', 8)
    expect_disabled_group(page, '.flash-products > button', 3)
    expect_disabled_group(page, '.sale-side', 2)
    expect(page.get_by_role('button', name='Каталог', exact=True)).to_be_disabled()
    expect(page.get_by_role('button', name='Избранное', exact=True)).to_be_disabled()
    expect(page.get_by_role('button', name='Ozon Банк', exact=True)).to_be_disabled()
    expect(page.get_by_role('textbox', name='Найти с быстрой доставкой')).to_be_disabled()
    expect(page.get_by_role('button', name='Поиск', exact=True)).to_be_disabled()
    expect(page.locator('a[href*="ozon.ru"], form[action*="ozon.ru"]')).to_have_count(0)
    expect(page.get_by_role('button', name='Следующие предложения')).to_have_count(0)
    expect(page.get_by_role('button', name='Заказы', exact=True)).to_be_enabled()
    expect(page.get_by_role('button', name='Корзина', exact=True)).to_be_enabled()
    page.get_by_role('button', name='Телефонная версия', exact=True).click()
    expect(phone.get_by_role('navigation', name='Мобильная навигация')).to_be_visible()
    expect(phone.get_by_role('button', name='Панель показа')).to_have_count(0)
    expect(phone.locator('.native-bottom-nav .active')).to_have_text('Продукты')
    expect(phone.locator('.weekly-integration p:visible')).to_have_text('Готовое меню на 5 будней или на 2–3 дня')
    expect(phone.get_by_role('textbox', name='Найти с быстрой доставкой')).to_be_disabled()
    expect(phone.get_by_role('button', name='Уютные вечера', exact=True)).to_be_disabled()
    capture(page, 'phone-preview', phone)
    bounds = page.locator('.phone-device').bounding_box()
    assert abs(bounds['x'] + bounds['width'] / 2 - 1707 / 2) < 1
    assert phone.locator('html').evaluate('(e) => getComputedStyle(e).scrollbarWidth') == 'none'
    assert page.locator('html').evaluate('(e) => e.scrollHeight <= innerHeight')
    phone.locator('body').evaluate('() => scrollTo(0, 400)')
    assert phone.locator('html').evaluate('() => scrollY') > 0
    phone.locator('body').evaluate('() => scrollTo(0, 0)')
    phone.get_by_role('button', name='Готовое', exact=True).click()
    expect(phone.get_by_role('heading', name='Вся готовая еда', exact=True)).to_be_visible()
    expect(phone.locator('.native-bottom-nav .active')).to_have_text('Готовое')
    capture(page, 'phone-ready', phone)
    page.set_viewport_size({'width':768, 'height':844})
    switch = page.locator('.phone-preview-switch').bounding_box()
    bounds = page.locator('.phone-device').bounding_box()
    assert switch['y'] + switch['height'] < bounds['y'], 'The switch overlaps the phone frame'
    page.get_by_role('button', name='Компьютер', exact=True).click()
    widths = [320, 360, 390, 430, 701, 768, 1024, 1100, 1101, 1280, 1440, 1707]
    for width in widths:
        page.set_viewport_size({'width':width, 'height':844})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), f'{width}px overflow'
        if width > 700:
            grid = page.locator('.store-promo-grid')
            assert grid.evaluate('el => el.scrollWidth <= el.clientWidth'), f'{width}px promo overflow'
            promos = page.locator('.store-promo-grid > :is(.weekly-promo, .store-stacked-promos, button:disabled)')
            boxes = [promo.bounding_box() for promo in promos.all()]
            assert len(boxes) == 3 and all(boxes)
            assert all(abs(box['y'] - boxes[0]['y']) < 1 for box in boxes)
            assert all(left['x'] + left['width'] <= right['x'] for left, right in zip(boxes, boxes[1:]))
            for promo in page.locator('.store-promo-grid :is(a, button:disabled):has(> img)').all():
                box = promo.bounding_box()
                image = promo.locator('img')
                ratio = image.evaluate('img => img.naturalWidth / img.naturalHeight')
                assert box and abs(box['width'] - box['height'] * ratio) < 1, (
                    f'{width}px: cropped promo {image.get_attribute("src")}'
                )
    page.set_viewport_size({'width':390, 'height':844})
    page.goto(BASE)
    expect(page.locator('iframe')).to_have_count(0)
    page.get_by_role('button', name='Продукты', exact=True).click()
    expect(page.locator('.native-bottom-nav .active')).to_have_text('Продукты')
    expect(page.get_by_role('button', name='Уютные вечера', exact=True)).to_be_disabled()
    page.get_by_role('button', name='Готовая еда Ozon fresh', exact=True).click()
    expect(page.get_by_role('heading', name='Вся готовая еда', exact=True)).to_be_visible()
    page.get_by_role('button', name='Продукты', exact=True).click()
    capture(page, 'mobile')
    page.get_by_role('button', name='Собрать', exact=True).dblclick()
    expect(page.get_by_role('heading', name='Рацион на неделю', exact=True)).to_be_focused()
    expect(page.get_by_text('ИИ-подбор', exact=True)).to_be_visible()
    page.get_by_role('button', name='Продукты', exact=True).click()
    for heading in ['Хлеб и выпечка', 'Молочное и яйца', 'Вода и напитки', 'И ещё много всего']:
        page.get_by_role('heading', name=heading, exact=True).evaluate('(e) => scrollTo(0, e.getBoundingClientRect().top + scrollY - 78)')
        capture(page, 'mobile-' + str(['Хлеб и выпечка', 'Молочное и яйца', 'Вода и напитки', 'И ещё много всего'].index(heading)))
    page.get_by_role('button', name='Каталог', exact=True).click()
    expect(page.locator('.native-bottom-nav .active')).to_have_text('Каталог')
    page.wait_for_function('scrollY === 0')
    page.get_by_role('button', name='Корзина', exact=True).click()
    expect(page.get_by_role('heading', name='Корзина пока пуста', exact=True)).to_be_visible()
    capture(page, 'mobile-cart')
    page.get_by_role('button', name='За продуктами', exact=True).click()
    expect(page.locator('.native-bottom-nav .active')).to_have_text('Продукты')
    page.get_by_role('button', name='Готовое', exact=True).click()
    expect(page.get_by_role('heading', name='Вся готовая еда', exact=True)).to_be_visible()
    expect(page.locator('.native-bottom-nav .active')).to_have_text('Готовое')
    page.wait_for_function('scrollY === 0')
    capture(page, 'mobile-ready')
    page.get_by_role('button', name='Собрать', exact=True).click()
    page.get_by_role('button', name='Подобрать рацион', exact=True).click()
    expect(page.get_by_role('heading', name='Ваши предпочтения', exact=True)).to_be_visible()
    capture(page, 'mobile-settings')
    page.get_by_role('button', name='Сбросить прогресс', exact=True).click()
    page.get_by_role('button', name='Сбросить и начать заново', exact=True).click()
    expect(page.locator('.native-bottom-nav .active')).to_have_text('Продукты')
    assert not errors, errors
    report = {'passed':True, 'base':BASE, 'centered_phone':True, 'phone_scrollbar':'hidden, scrolling works', 'widths':widths, 'console_errors':errors}
    (OUT / 'storefront-report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(report))
    browser.close()
