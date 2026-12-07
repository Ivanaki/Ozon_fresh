"""Deterministic browser regression for meal editing and legacy menu migration."""
import copy, json, math, re
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from demo_url import DESKTOP
from checkout_flow import add_ration, fill_checkout, pay, saved_plan

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'test-results'
OUT.mkdir(exist_ok=True)
CAT = {d['id']: d for d in json.loads((ROOT / 'shared/catalog.json').read_text(encoding='utf-8'))}
MEALS = ['breakfast', 'lunch', 'dinner']

def saved(page):
    return page.evaluate("JSON.parse(localStorage.getItem('fresh-week-v1'))")

def ids(plan):
    return [id for d in plan['days'] for m in MEALS for id in d[m]]

def assert_totals(page):
    plan = saved_plan(saved(page))
    expected = sum(CAT[id]['price'] for id in ids(plan))
    assert ''.join(page.get_by_test_id('week-total').inner_text().split()) == f'{expected}₽'
    return plan

def choose(page, id, adding=True):
    dialog = page.get_by_role('dialog')
    expect(dialog).to_be_visible()
    dialog.locator('.replacement-option').filter(has=page.get_by_role('heading', name=CAT[id]['name'], exact=True)).click()
    dialog.get_by_role('button', name='Добавить в меню' if adding else 'Выбрать замену', exact=True).click()
    expect(dialog).to_have_count(0)
    expect(page.locator(':focus')).to_have_attribute('id', re.compile(r'^add-' if adding else r'^replace-'))

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel='chrome', headless=True)
    page = browser.new_page(viewport={'width': 1440, 'height': 1000}, locale='ru-RU')
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(f'{DESKTOP}&demo=1')
    page.wait_for_load_state('networkidle')
    # Discover catalog version from the app's real saved envelope.
    envelope = saved(page)
    settings = {'budget': 4000, 'exclusions': ['рыба', 'орехи'], 'wishes': '', 'scenario': 'normal'}
    legacy = {'id': 'legacy-browser-fixture', 'days': [
        {'day': i+1, 'breakfast': 'B08', 'lunch': 'L08', 'dinner': 'D06'} for i in range(5)],
        'comment': 'Меню для проверки редактирования.', 'settings': settings,
        'createdAt': '2026-11-14T00:00:00Z', 'changes': 0,
        'source': {'kind': 'polza', 'model': 'fixture', 'provider': 'fixture', 'seconds': 0, 'attempts': 1}}
    envelope.pop('shop')
    envelope.update(stage='menu', settings=settings, plan=legacy)
    page.evaluate("data => localStorage.setItem('fresh-week-v1', JSON.stringify(data))", envelope)
    page.reload()
    page.wait_for_load_state('networkidle')
    expect(page.get_by_role('heading', name=re.compile(r'^Меню на '))).to_be_visible()
    original = assert_totals(page)
    assert original['days'][0]['lunch'] == ['L08'], 'Legacy migration lost menu'
    assert len(ids(original)) == 15
    page.screenshot(path=str(OUT/'multi-desktop-before.png'), full_page=True)
    for meal, id in [('завтрак', 'B02'), ('обед', 'L01'), ('обед', 'L02')]:
        page.get_by_role('button', name=f'Добавить блюдо: Понедельник, {meal}', exact=True).click()
        # Already selected items and strict conflicts must be absent.
        options = page.locator('.replacement-option h3').all_text_contents()
        assert CAT['L04']['name'] not in options
        if meal == 'обед': assert CAT['L08']['name'] not in options
        choose(page, id)
        assert_totals(page)
    plan = saved_plan(saved(page))
    assert plan['days'][0]['breakfast'] == ['B08', 'B02']
    assert plan['days'][0]['lunch'] == ['L08', 'L01', 'L02']
    assert plan['days'][1:] == original['days'][1:]
    page.locator('.dish-card[data-day="0"][data-dish="L01"] .replace-button').click()
    choose(page, 'L03', adding=False)
    replaced = assert_totals(page)
    assert replaced['days'][0]['lunch'] == ['L08', 'L03', 'L02']
    page.reload()
    page.wait_for_load_state('networkidle')
    assert saved_plan(saved(page)) == replaced
    page.screenshot(path=str(OUT/'multi-desktop-after.png'), full_page=True)
    # Keyboard entry and Escape cancel leave the selected menu untouched.
    add = page.get_by_role('button', name='Добавить блюдо: Понедельник, обед', exact=True)
    add.focus()
    page.keyboard.press('Enter')
    expect(page.get_by_role('dialog')).to_be_visible()
    page.keyboard.press('Escape')
    expect(add).to_be_focused()
    assert saved_plan(saved(page)) == replaced
    # Each extra position enters the correct delivery.
    rows = page.locator('.menu-delivery-picker .shop-delivery-row')
    expect(rows.nth(0)).to_contain_text('12 блюд')
    expect(rows.nth(1)).to_contain_text('6 блюд')
    # Phone preview shares the edited plan with desktop.
    page.get_by_role('button', name='Телефонная версия', exact=True).click()
    phone = page.frame_locator('iframe')
    expect(phone.locator('.day-active .dish-card')).to_have_count(6)
    phone.locator('.dish-card[data-dish="L03"] .remove-dish').click()
    expect(phone.locator('.day-active .dish-card')).to_have_count(5)
    page.get_by_role('button', name='Компьютер', exact=True).click()
    assert saved_plan(saved(page))['days'][0]['lunch'] == ['L08', 'L02']
    assert not saved(page)['shop']['orders']
    # Real narrow viewports: remove extras, preserve the last dish, no overflow.
    page.set_viewport_size({'width': 390, 'height': 844})
    page.locator('.dish-card[data-day="0"][data-dish="L02"] .remove-dish').click()
    expect(page.locator('.day-active .meal-group[data-meal="lunch"] .remove-dish')).to_have_count(0)
    page.get_by_role('button', name='Добавить блюдо: Понедельник, обед', exact=True).click()
    choose(page, 'L01')
    mobile = assert_totals(page)
    kcal = sum(CAT[id]['nutrition']['kcal'] for m in MEALS for id in mobile['days'][0][m])
    displayed_kcal = f'{math.floor(kcal + 0.5):,}'.replace(',', ' ')
    expect(page.locator('.day-active .day-nutrition')).to_contain_text(f'{displayed_kcal} ккал')
    page.evaluate('scrollTo(0, 0)')
    page.screenshot(path=str(OUT/'multi-mobile.png'), full_page=True)
    for width in [360, 390, 430, 768, 1024, 1440]:
        page.set_viewport_size({'width': width, 'height': 900})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), f'Overflow at {width}'
    # Warnings on an extra dish must open exactly that position.
    envelope = saved(page)
    saved_plan(envelope)['days'][0]['lunch'].append('X02')
    envelope['stage'] = 'menu'
    page.evaluate("data => localStorage.setItem('fresh-week-v1', JSON.stringify(data))", envelope)
    page.reload()
    page.wait_for_load_state('networkidle')
    page.locator('.warning-summary').get_by_role('button', name='Посмотреть и заменить').first.click()
    expect(page.get_by_role('dialog')).to_contain_text(CAT['X02']['name'])
    page.keyboard.press('Escape')
    # A day above 1000 ₽ is valid if the week fits the budget.
    envelope = saved(page)
    envelope['shop']['drafts'][envelope['week']]['plan'] = copy.deepcopy(original)
    saved_plan(envelope)['settings']['budget'] = 8000
    saved_plan(envelope)['comment'] = 'Для соблюдения дневного лимита 1000 р. заменил дорогие позиции.'
    saved_plan(envelope)['days'][0]['lunch'] = ['L01','L02','L03','L05','L06','L07','L08','L09']
    page.evaluate("data => localStorage.setItem('fresh-week-v1', JSON.stringify(data))", envelope)
    page.reload()
    page.wait_for_load_state('networkidle')
    expect(page.locator('.warning-summary')).to_have_count(0)
    expect(page.get_by_text('дневного лимита', exact=False)).to_have_count(0)
    page.get_by_role('button', name='Добавить блюдо: Понедельник, завтрак', exact=True).click()
    page.locator('.replacement-option').first.click()
    expect(page.locator('.replacement-confirm .red-text')).to_have_count(0)
    page.keyboard.press('Escape')
    # Adding one dish above the weekly budget shows a warning before and after confirmation.
    envelope = saved(page)
    saved_plan(envelope)['settings']['budget'] = sum(CAT[id]['price'] for id in ids(saved_plan(envelope)))
    page.evaluate("data => localStorage.setItem('fresh-week-v1', JSON.stringify(data))", envelope)
    page.reload()
    page.wait_for_load_state('networkidle')
    page.get_by_role('button', name='Добавить блюдо: Понедельник, завтрак', exact=True).click()
    page.locator('.replacement-option').first.click()
    expect(page.locator('.replacement-confirm')).to_contain_text('Добавление превысит бюджет недели')
    page.get_by_role('button', name='Добавить в меню', exact=True).click()
    expect(page.locator('.warning-summary')).to_contain_text('дороже бюджета')
    add_ration(page)
    fill_checkout(page)
    expect(page.locator('.shop-ration-notices')).to_be_visible()
    pay(page)
    assert saved(page)['shop']['orders'][0]['rations'][0]['plan']['days']
    assert not errors, errors
    print(json.dumps({'passed': True, 'legacy_migration': True, 'two_breakfasts': True,
        'three_lunches': True, 'independent_replacement_removal': True, 'deliveries': [12, 6],
        'phone_preview_sync': True, 'widths': [360,390,430,768,1024,1440], 'console_errors': errors}))
    browser.close()
