"""Shared basket and paid order regression with a deterministic planner response."""
import json
import re
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from demo_url import DESKTOP
from checkout_flow import choose_slots, saved

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'test-results'
OUT.mkdir(exist_ok=True)


def capture(page, name):
    page.evaluate('scrollTo(0, 0)')
    page.screenshot(path=OUT / f'checkout-{name}.png', full_page=True, style='.toast { visibility: hidden !important; }')


def assert_slot_visible(card):
    assert card.evaluate("""card => {
        const track = card.parentElement.getBoundingClientRect();
        const box = card.getBoundingClientRect();
        return box.left >= track.left && box.right <= track.right;
    }"""), 'The full time card must be visible in its track'


def fixture(route):
    settings = route.request.post_data_json
    route.fulfill(json={
        'id': f'demo-plan-{len(settings["wishes"])}',
        'days': [
            {'day': i + 1, 'breakfast': ['B08'], 'lunch': ['L08'], 'dinner': ['D06']}
            for i in range(5)
        ],
        'comment': 'Рацион для проверки оформления.',
        'settings': settings, 'createdAt': '2026-11-20T12:00:00Z', 'changes': 0,
        'source': {'kind': 'polza', 'model': 'fixture', 'provider': 'fixture', 'seconds': 0, 'attempts': 1},
    })


with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True)
    context = browser.new_context(viewport={'width': 1440, 'height': 1000}, locale='ru-RU', timezone_id='America/Los_Angeles')
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('**/api/plan', fixture)
    page.goto(DESKTOP)
    page.wait_for_load_state('networkidle')
    expect(page.get_by_role('button', name='Панель показа')).to_have_count(0)
    expect(page.get_by_role('button', name='Телефонная версия')).to_be_visible()
    expect(page.get_by_role('button', name='Сбросить прогресс')).to_be_visible()

    products = page.locator('.desktop-storefront .store-product')
    products.first.locator('.store-product-title').click()
    page.get_by_role('dialog').get_by_role('button', name=re.compile('^В корзину')).click()
    dialog = page.get_by_role('dialog')
    expect(dialog).to_have_accessible_name('Адрес доставки')
    expect(dialog.get_by_role('button', name='Использовать демоадрес')).to_have_count(0)
    dialog.get_by_role('button', name='Сохранить адрес').click()
    expect(dialog.locator('#address-street')).to_be_focused()
    dialog.get_by_role('button', name='Москва, Тверская улица, 12, стр. 2').click()
    dialog.get_by_role('button', name='Привезти сюда').click()
    expect(dialog.locator('#address-street')).to_have_value('Тверская улица')
    expect(dialog.locator('.address-map img')).to_have_js_property('complete', True)
    capture(page, 'map')
    dialog.get_by_role('button', name='Сохранить адрес').click()
    expect(dialog).to_have_count(0)
    expect(page.locator('.ozon-cart-icon b')).to_have_text('1')

    page.locator('.desktop-storefront .weekly-nav-link').click()
    expect(page.get_by_role('heading', name='Рацион на неделю', exact=True)).to_be_visible()
    page.get_by_role('button', name='Подобрать рацион', exact=True).click()
    page.get_by_label('Какие блюда вам нравятся?', exact=False).fill('Овощи на ужин')
    page.route(
        '**/api/plan',
        lambda route: route.fulfill(
            status=503, json={'code': 'NOT_CONFIGURED', 'error': 'Проверьте .env.local'}
        ),
        times=1,
    )
    page.get_by_role('button', name='Подобрать мой рацион').click()
    expect(page.get_by_role('alert')).to_contain_text('Попробуйте ещё раз через несколько секунд.')
    expect(page.get_by_text('Проверьте .env.local')).to_have_count(0)
    page.get_by_role('button', name='Повторить подбор').click()
    expect(page.get_by_role('heading', name=re.compile('^Меню на '))).to_be_visible()
    expect(page.get_by_text(re.compile('Подобрано моделью|Можно выбрать время сейчас|Рацион для проверки оформления'))).to_have_count(0)
    capture(page, 'clean-menu')
    first_week = saved(page)['week']
    deliveries = page.locator('.menu-delivery-picker .shop-delivery-row')
    first_delivery, second_delivery = deliveries.all()
    for delivery in (first_delivery, second_delivery):
        slots = delivery.get_by_role('radio')
        expect(slots).to_have_count(36)
        expect(slots.nth(0)).to_have_accessible_name('07:00–07:30')
        expect(slots.nth(1)).to_have_accessible_name('07:30–08:00')
    later = first_delivery.locator('.shop-slot-arrow').last
    earlier = first_delivery.locator('.shop-slot-arrow').first
    first_track = first_delivery.locator('.shop-ration-slot-list')
    step = first_track.evaluate('track => track.children[1].offsetLeft - track.children[0].offsetLeft')
    page.emulate_media(reduced_motion='no-preference')
    first_track.evaluate("""track => {
        window.slotScrollPositions = [];
        track.addEventListener('scroll', () => window.slotScrollPositions.push(track.scrollLeft));
    }""")
    expect(earlier).to_be_hidden()
    later.click()
    expect(first_track).to_have_js_property('scrollLeft', step)
    positions = page.evaluate('window.slotScrollPositions')
    intermediate_positions = {position for position in positions if 0 < position < step}
    assert len(intermediate_positions) >= 2, (
        f'Scroll must pass through intermediate positions, got {positions}'
    )
    assert second_delivery.locator('.shop-ration-slot-list').evaluate('track => track.scrollLeft') == 0

    later.dblclick()
    expect(first_track).to_have_js_property('scrollLeft', step * 3)

    page.emulate_media(reduced_motion='reduce')
    first_track.evaluate("""track => {
        window.addEventListener('click', () => {
            window.slotOffsetAtReducedMotionClick = track.scrollLeft;
        }, { once: true });
    }""")
    earlier.click()
    assert page.evaluate('window.slotOffsetAtReducedMotionClick') == step * 2
    earlier.dblclick()
    expect(earlier).to_be_hidden()

    drag_card = first_track.get_by_text('09:30–10:00', exact=True)
    drag_card.hover()
    expect(drag_card).to_have_css('background-color', 'rgb(237, 242, 247)')
    box = drag_card.bounding_box()
    assert box is not None
    x, y = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x - step * 2 - 25, y, steps=8)
    expect(first_track).to_have_css('cursor', 'grabbing')
    assert first_track.evaluate('track => track.scrollLeft') > step * 2
    page.mouse.up()
    expect(first_track).to_have_css('cursor', 'grab')
    expect(first_delivery.locator('input:checked')).to_have_count(0)
    expect(second_delivery.locator('input:checked')).to_have_count(0)
    assert page.evaluate('getSelection().toString()') == ''

    page.emulate_media(reduced_motion='no-preference')
    selected_card = first_track.get_by_text('10:00–10:30', exact=True)
    selected_card.click()
    expect(first_delivery.get_by_role('radio', name='10:00–10:30')).to_be_checked()
    expect(selected_card).to_have_css('border-top-color', 'rgb(0, 91, 255)')
    selected_offset = selected_card.evaluate('label => label.offsetLeft - label.parentElement.firstElementChild.offsetLeft')
    expect(first_track).to_have_js_property('scrollLeft', selected_offset)
    assert_slot_visible(selected_card)

    page.emulate_media(reduced_motion='reduce')
    end_of_track = 'track => track.scrollLeft + track.clientWidth >= track.scrollWidth - 1'
    for _ in range(first_delivery.get_by_role('radio').count()):
        if first_track.evaluate(end_of_track):
            break
        later.click()
    expect(later).to_be_hidden()
    last_slot = first_delivery.locator('label').filter(has_text='00:30–01:00')
    assert_slot_visible(last_slot)
    last_slot.click()
    expect(first_delivery.get_by_role('radio', name=re.compile(r'^00:30–01:00'))).to_be_checked()
    expect(second_delivery.locator('input:checked')).to_have_count(0)
    page.emulate_media(reduced_motion='no-preference')
    page.get_by_role('button', name='В корзину', exact=True).click()
    expect(page.get_by_role('heading', name='Корзина', exact=True)).to_be_visible()
    expect(page.get_by_role('radio', name='За час')).to_be_checked()
    cart_rows = page.locator('.cart-ration .shop-delivery-row')
    expect(cart_rows.first.get_by_role('radio', name=re.compile(r'^00:30–01:00'))).to_be_checked()
    page.get_by_role('button', name='Перейти к оформлению').click()
    expect(page.get_by_role('alert')).to_contain_text('Выберите время для обеих доставок')
    second_control = page.locator('#ration-slot-' + first_week + '-1')
    expect(second_control).to_be_focused()
    page.set_viewport_size({'width': 390, 'height': 844})
    second_later = cart_rows.nth(1).get_by_role('button', name=re.compile('^Более позднее время'))
    second_later.scroll_into_view_if_needed()
    expect(second_later).to_be_in_viewport(ratio=1)
    assert_slot_visible(cart_rows.first.locator('label').filter(has_text='00:30–01:00'))
    second_control.press('ArrowLeft')
    second_last_slot = cart_rows.nth(1).get_by_role('radio', name=re.compile(r'^00:30–01:00'))
    expect(second_last_slot).to_be_checked()
    second_last_slot.press('ArrowLeft')
    expect(cart_rows.nth(1).get_by_role('radio', name=re.compile(r'^00:00–00:30'))).to_be_checked()
    page.set_viewport_size({'width': 1440, 'height': 1000})

    page.get_by_role('button', name='Добавить рацион на другую неделю').click()
    page.get_by_role('button', name='Выбрать другую неделю').click()
    page.locator('.week-options li').nth(1).get_by_role('button').click()
    expect(page.get_by_label('Какие блюда вам нравятся?', exact=False)).to_have_value('Овощи на ужин')
    page.get_by_role('button', name='Подобрать мой рацион').click()
    expect(page.get_by_role('heading', name=re.compile('^Меню на '))).to_be_visible()
    second_week = saved(page)['week']
    assert first_week != second_week
    choose_slots(page.locator('.menu-delivery-picker'))
    page.get_by_role('button', name='В корзину', exact=True).click()
    expect(page.locator('.cart-ration')).to_have_count(2)
    page.locator('.cart-ration').nth(1).get_by_role('button', name='Изменить меню').click()
    page.get_by_role('button', name='Заменить: Понедельник, завтрак', exact=True).click()
    page.locator('.replacement-option').first.click()
    page.get_by_role('button', name='Выбрать замену').click()
    page.get_by_role('button', name='Вернуться в корзину').click()
    expect(page.locator('.cart-ration')).to_have_count(2)
    page.reload(wait_until='networkidle')
    assert saved(page)['shop']['drafts'][second_week]['plan']['changes'] == 1
    capture(page, 'cart-desktop')
    page.set_viewport_size({'width': 390, 'height': 844})
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    capture(page, 'cart-mobile')
    page.set_viewport_size({'width': 1440, 'height': 1000})

    page.get_by_role('button', name='Перейти к оформлению').click()
    expect(page.get_by_role('heading', name='Оформление заказа')).to_be_visible()
    page.reload(wait_until='networkidle')
    expect(page.get_by_text('Карта Ozon Банка', exact=True)).to_be_visible()
    expect(page.get_by_text('Деньги не спишутся, доставка не состоится')).to_be_visible()
    expect(page.locator('input[autocomplete^="cc-"]')).to_have_count(0)
    capture(page, 'payment')
    page.get_by_role('button', name=re.compile(r'^Оплатить .+ ₽$')).click()
    expect(page.get_by_role('heading', name='Заказ оплачен')).to_be_visible()
    expect(page.get_by_text('Запланирована', exact=True)).to_have_count(4)
    tuesday = page.evaluate('''week => {
        const date = new Date(week + 'T12:00:00Z');
        date.setUTCDate(date.getUTCDate() + 1);
        return new Intl.DateTimeFormat('ru-RU', {weekday: 'long', month: 'long', day: 'numeric', timeZone: 'Europe/Moscow'}).format(date);
    }''', first_week)
    expect(page.locator('.shop-date').first).to_have_text(tuesday + ', 00:30–01:00')
    assert page.get_by_role('button', name='Изменить меню').count() == 0
    shop = saved(page)['shop']
    assert not shop['cart'] and not shop['products']
    assert len(shop['orders']) == 1 and len(shop['orders'][0]['rations']) == 2
    assert shop['orders'][0]['rations'][0]['slots'] == ['00:30–01:00', '00:00–00:30']
    order_id = shop['orders'][0]['id']
    page.reload(wait_until='networkidle')
    expect(page.get_by_role('heading', name=f'Заказ № {order_id}')).to_be_visible()
    capture(page, 'order-desktop')
    page.get_by_role('button', name='Заказы', exact=True).click()
    expect(page.get_by_role('heading', name='Заказы', exact=True)).to_be_visible()
    page.get_by_role('button', name=re.compile(f'Заказ № {order_id}')).click()
    page.get_by_role('button', name='Заказать на следующую неделю').click()
    expect(page.get_by_label('Какие блюда вам нравятся?', exact=False)).to_have_value('Овощи на ужин')
    assert saved(page)['week'] not in (first_week, second_week)
    page.locator('.breadcrumb').get_by_role('button', name='Рацион на неделю').click()
    expect(page.get_by_role('button', name='Посмотреть заказ')).to_be_visible()
    capture(page, 'weekly-after-payment')
    page.get_by_role('button', name='Сбросить прогресс', exact=True).click()
    page.get_by_role('button', name='Сбросить и начать заново').click()
    page.reload(wait_until='networkidle')
    assert saved(page)['stage'] == 'home'
    assert not saved(page)['shop']['orders']
    assert not saved(page)['shop']['drafts']
    assert saved(page)['shop']['address'] is None
    assert not errors, errors
    print(json.dumps({
        'passed': True,
        'rations': 2,
        'scheduled_deliveries': 4,
        'regular_product': True,
        'restore_and_reset': True,
        'scroll_intermediate_positions': len(intermediate_positions),
    }))
    context.close()
    browser.close()
