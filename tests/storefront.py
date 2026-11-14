"""Visual and navigation checks of the reference storefront; no paid AI calls."""
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

OUT = Path(__file__).resolve().parent.parent / 'test-results'
OUT.mkdir(exist_ok=True)
BASE = os.environ.get('DEMO_TEST_URL', 'http://127.0.0.1:3000')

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

with sync_playwright() as p:
    browser = p.chromium.launch(channel='chrome', headless=True)
    page = browser.new_page(viewport={'width':1707, 'height':932}, locale='ru-RU')
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(BASE)
    expect(page.get_by_role('heading', name='Ozon fresh', exact=True)).to_be_visible()
    capture(page, 'desktop')
    assert page.locator('.store-promo-grid > a').count() == 3
    assert page.locator('.store-quick-grid a').count() == 6
    page.get_by_role('button', name='Телефонная версия', exact=True).click()
    phone = page.frame_locator('iframe')
    expect(phone.get_by_role('navigation', name='Мобильная навигация')).to_be_visible()
    expect(phone.locator('.native-bottom-nav .active')).to_have_text('Продукты')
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
    page.get_by_role('button', name='Компьютер', exact=True).click()
    for width in [360, 390, 430, 768, 1024, 1440, 1707]:
        page.set_viewport_size({'width':width, 'height':844})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), f'{width}px overflow'
    page.set_viewport_size({'width':390, 'height':844})
    page.get_by_role('button', name='Продукты', exact=True).click()
    expect(page.locator('.native-bottom-nav .active')).to_have_text('Продукты')
    capture(page, 'mobile')
    for heading in ['Хлеб и выпечка', 'Молочное и яйца', 'Вода и напитки', 'И ещё много всего']:
        page.get_by_role('heading', name=heading, exact=True).evaluate('(e) => scrollTo(0, e.getBoundingClientRect().top + scrollY - 78)')
        capture(page, 'mobile-' + str(['Хлеб и выпечка', 'Молочное и яйца', 'Вода и напитки', 'И ещё много всего'].index(heading)))
    page.get_by_role('button', name='Каталог', exact=True).click()
    expect(page.locator('.native-bottom-nav .active')).to_have_text('Каталог')
    page.wait_for_function('scrollY === 0')
    page.get_by_role('button', name='Корзина', exact=True).click()
    expect(page.get_by_role('heading', name='Здесь пока пусто', exact=True)).to_be_visible()
    capture(page, 'mobile-cart')
    page.get_by_role('button', name='Начать покупки', exact=True).click()
    expect(page.locator('.native-bottom-nav .active')).to_have_text('Продукты')
    page.get_by_role('button', name='Готовое', exact=True).click()
    expect(page.get_by_role('heading', name='Вся готовая еда', exact=True)).to_be_visible()
    expect(page.locator('.native-bottom-nav .active')).to_have_text('Готовое')
    page.wait_for_function('scrollY === 0')
    capture(page, 'mobile-ready')
    page.get_by_role('button', name='Собрать мой рацион', exact=True).click()
    expect(page.get_by_role('heading', name='Ваши предпочтения', exact=True)).to_be_visible()
    capture(page, 'mobile-settings')
    page.get_by_role('button', name='Панель показа', exact=True).click()
    page.get_by_role('button', name='Сбросить демонстрацию к началу', exact=True).click()
    expect(page.locator('.native-bottom-nav .active')).to_have_text('Продукты')
    assert not errors, errors
    report = {'passed':True, 'base':BASE, 'centered_phone':True, 'phone_scrollbar':'hidden, scrolling works', 'widths':[360,390,430,768,1024,1440,1707], 'console_errors':errors}
    (OUT / 'storefront-report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(report))
    browser.close()
