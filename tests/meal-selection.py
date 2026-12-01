"""Live browser coverage for selecting at least two meals and ordering a week."""
import json
import math
import re
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from checkout_flow import add_ration, fill_checkout, pay, saved, saved_plan
from demo_url import BASE

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'test-results' / 'select-meals'
CATALOG = {dish['id']: dish for dish in json.loads((ROOT / 'shared/catalog.json').read_text(encoding='utf-8'))}
MEALS = ('breakfast', 'lunch', 'dinner')
LABELS = {'breakfast': 'Завтрак', 'lunch': 'Обед', 'dinner': 'Ужин'}
SUBMIT = 'Подобрать мой рацион'


def form(browser):
    page = browser.new_page(viewport={'width': 1440, 'height': 1000}, locale='ru-RU')
    page.goto(f'{BASE}/?demo=1')
    page.wait_for_load_state('networkidle')
    page.locator('.store-promo-grid').get_by_role('button', name='Открыть рацион', exact=True).click()
    page.get_by_role('button', name='Подобрать рацион', exact=True).click()
    group = page.get_by_role('group', name='Какие приёмы пищи включить?')
    boxes = {meal: group.get_by_role('checkbox', name=label) for meal, label in LABELS.items()}
    for box in boxes.values():
        expect(box).to_be_checked()
    return page, boxes


def request_plan(page, submit):
    with page.expect_response(lambda response: response.url == f'{BASE}/api/plan', timeout=18_000) as pending:
        submit()
    response = pending.value
    plan = response.json()
    assert response.ok, plan
    expect(page.get_by_role('heading', name=re.compile(r'^Меню на '))).to_be_visible(timeout=5000)
    assert saved_plan(saved(page)) == plan
    return plan


def assert_plan(page, plan, included, count):
    assert plan['settings']['includedMeals'] == included
    assert [day['day'] for day in plan['days']] == [1, 2, 3, 4, 5]
    ids = []
    for day in plan['days']:
        for meal in MEALS:
            assert bool(day[meal]) == (meal in included)
            for dish_id in day[meal]:
                dish = CATALOG[dish_id]
                assert dish['available'] and not dish.get('demoOnly') and dish['meal'] == meal
                assert dish['ingredients'] is not None and dish['allergens'] is not None
                if plan['settings']['exclusions']:
                    assert 'рыба' not in dish['components']
                if plan['settings']['allergens']:
                    assert 'соя' not in dish['allergens']
                ids.append(dish_id)
    total = sum(CATALOG[dish_id]['price'] for dish_id in ids)
    assert len(set(ids)) == len(ids) and total <= plan['settings']['budget']
    if count is not None:
        assert len(ids) == count
    count = len(ids)
    assert int(re.sub(r'\D', '', page.get_by_test_id('week-total').inner_text())) == total
    expect(page.get_by_test_id('week-variety')).to_contain_text(f'{count} из {count}')
    expect(page.locator('.week-menu-desktop')).to_be_visible()
    expect(page.locator('.dish-card')).to_have_count(count)
    assert page.locator('.week-meal-band').evaluate_all("bands => bands.map(band => band.dataset.meal)") == included
    values = []
    for day in plan['days']:
        dishes = [CATALOG[dish_id] for meal in included for dish_id in day[meal]]
        nutrition = {key: sum(dish['nutrition'][key] for dish in dishes) for key in ('kcal', 'protein', 'fat', 'carbs')}
        values.append(nutrition)
        displayed = page.locator('.day-nutrition').nth(day['day'] - 1).inner_text()
        kcal = math.floor(nutrition['kcal'] + 0.5)
        goal = plan['settings']['dailyKcal']
        shown_kcal = ''.join(displayed.split(' ккал', 1)[0].split())
        assert shown_kcal == (f'{kcal}/{goal}' if goal else str(kcal)), displayed
        protein, fat, carbs = (math.floor(nutrition[key] + 0.5) for key in ('protein', 'fat', 'carbs'))
        assert f'Б {protein} · Ж {fat} · У {carbs} г' in displayed
    result = {'included': included, 'dishes': count, 'total': total, 'calls': plan['source']['attempts']}
    if plan['settings']['dailyKcal']:
        result['calorie_gaps'] = [round(abs(value['kcal'] - plan['settings']['dailyKcal']), 2) for value in values]
    print(json.dumps(result, ensure_ascii=False), flush=True)
    return total


def breakfast_and_dinner_week(browser):
    page, boxes = form(browser)
    page.set_viewport_size({'width': 360, 'height': 760})
    requests = []
    errors = []
    page.on('request', lambda request: requests.append(request) if request.url.endswith('/api/plan') else None)
    page.on('pageerror', lambda error: errors.append(str(error)))
    boxes['breakfast'].focus()
    for i, box in enumerate(boxes.values()):
        if i:
            page.keyboard.press('Tab')
        expect(box).to_be_focused()
        page.keyboard.press('Space')
        expect(box).not_to_be_checked()
    page.get_by_role('button', name=SUBMIT).focus()
    page.keyboard.press('Enter')
    expect(page.get_by_role('alert')).to_contain_text('Выберите хотя бы два приёма пищи.')
    expect(boxes['breakfast']).to_be_focused()
    assert not requests
    page.reload()
    page.wait_for_load_state('networkidle')
    for box in boxes.values():
        expect(box).not_to_be_checked()
    boxes['breakfast'].focus()
    page.keyboard.press('Tab')
    page.keyboard.press('Tab')
    expect(boxes['dinner']).to_be_focused()
    page.keyboard.press('Space')
    expect(boxes['dinner']).to_be_checked()
    page.get_by_role('button', name=SUBMIT).focus()
    page.keyboard.press('Enter')
    expect(page.get_by_role('alert')).to_contain_text('Выберите хотя бы два приёма пищи.')
    assert not requests
    expect(boxes['breakfast']).to_be_focused()
    page.keyboard.press('Space')
    expect(boxes['breakfast']).to_be_checked()
    expect(page.locator('#daily-kcal-help')).to_contain_text('за выбранные приёмы пищи')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    budget = page.locator('#budget')
    budget.fill('2104')
    page.get_by_role('button', name=SUBMIT).focus()
    page.keyboard.press('Enter')
    expect(budget).to_be_focused()
    assert budget.evaluate('input => input.validity.rangeUnderflow') and not requests
    budget.fill('4000')
    page.locator('#wishes').fill('Два блюда на обед в среду.')
    page.reload()
    page.wait_for_load_state('networkidle')
    expect(boxes['dinner']).to_be_checked()
    expect(boxes['breakfast']).to_be_checked()
    expect(boxes['lunch']).not_to_be_checked()
    page.get_by_role('button', name=SUBMIT).focus()
    plan = request_plan(page, lambda: page.keyboard.press('Enter'))
    assert len(requests) == 1
    expect(page.locator('.mobile-days').get_by_role('tab')).to_have_count(5)
    expect(page.locator('.day-active .meal-group')).to_have_count(2)
    expect(page.locator('.day-active .meal-group[data-meal="lunch"]')).to_have_count(0)
    expect(page.get_by_role('button', name='Заменить: Понедельник, ужин', exact=True)).to_be_visible()
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')

    page.set_viewport_size({'width': 1440, 'height': 1000})
    assert 3840 <= assert_plan(page, plan, ['breakfast', 'dinner'], None) <= 4000
    (OUT / 'two-meal-review.json').write_text(json.dumps(saved(page), ensure_ascii=False), encoding='utf-8')
    page.get_by_role('button', name='Заменить: Понедельник, ужин', exact=True).click()
    dialog = page.get_by_role('dialog')
    dialog.locator('.replacement-option').first.click()
    dialog.get_by_role('button', name='Выбрать замену', exact=True).click()
    edited = saved_plan(saved(page))
    assert edited['days'][0]['dinner'] != plan['days'][0]['dinner'] and edited['days'][1:] == plan['days'][1:]
    edited_total = sum(CATALOG[dish_id]['price'] for day in edited['days'] for meal in MEALS for dish_id in day[meal])
    page.reload()
    page.wait_for_load_state('networkidle')
    assert saved_plan(saved(page)) == edited
    assert int(re.sub(r'\D', '', page.get_by_test_id('week-total').inner_text())) == edited_total
    add_ration(page)
    expect(page.locator('.cart-ration img').first).to_have_js_property('complete', True)
    image = page.locator('.cart-ration header img')
    assert image.get_attribute('src') == CATALOG[edited['days'][0]['breakfast'][0]]['image']
    fill_checkout(page)
    payment = page.get_by_role('button', name=re.compile(r'^Оплатить '))
    assert int(re.sub(r'\D', '', payment.inner_text())) == edited_total
    pay(page)
    page.reload()
    expect(page.get_by_role('heading', name='Заказ оплачен')).to_be_visible()
    order = saved(page)['shop']['orders'][0]
    assert order['rations'][0]['plan'] == edited and order['amount'] == edited_total
    assert not errors, errors
    page.close()


def other_weeks(browser):
    for included, budget in [(['lunch', 'dinner'], 4000), (['breakfast', 'lunch'], 2105)]:
        page, boxes = form(browser)
        for meal in MEALS:
            if meal not in included:
                boxes[meal].uncheck()
        if 'dinner' in included:
            page.locator('.exclusion-fieldset').get_by_role('checkbox', name='Рыба', exact=True).check()
            page.locator('.allergy-question').get_by_role('radio', name='Да', exact=True).check()
            page.locator('.allergen-options').get_by_role('checkbox', name='Соя', exact=True).check()
        else:
            page.locator('#budget').fill(str(budget))
        plan = request_plan(page, page.get_by_role('button', name=SUBMIT).click)
        if plan['settings']['dailyKcal']:
            expect(page.locator('.plan-meta')).to_contain_text('за выбранные приёмы')
        total = assert_plan(page, plan, included, None)
        assert (3840 <= total <= budget) if budget == 4000 else total == 2105
        page.close()


def invalid_selection(browser):
    page, boxes = form(browser)
    settings = saved(page)['settings']
    for selection in ([], ['dinner']):
        reply = page.request.post(f'{BASE}/api/plan', data={**settings, 'includedMeals': selection})
        assert reply.status == 400 and reply.json()['error'] == 'Выберите хотя бы два приёма пищи.'
    low_budget = page.request.post(f'{BASE}/api/plan', data={**settings, 'budget': 2104})
    assert low_budget.status == 400 and '2105' in ''.join(low_budget.json()['error'].split())
    boxes['breakfast'].uncheck()
    for box in page.locator('.exclusion-fieldset').get_by_role('checkbox').all():
        box.check()
    page.locator('.allergy-question').get_by_role('radio', name='Да', exact=True).check()
    for box in page.locator('.allergen-options').get_by_role('checkbox').all():
        box.check()
    with page.expect_response(f'{BASE}/api/plan') as pending:
        page.get_by_role('button', name=SUBMIT).click()
    response = pending.value
    assert response.status == 422 and response.json()['code'] == 'NO_COMPATIBLE_DISHES'
    alert = page.get_by_role('alert').filter(has_text='недостаточно разных блюд')
    expect(alert).to_be_in_viewport()
    expect(alert).to_be_focused()
    page.close()


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome', headless=True)
        breakfast_and_dinner_week(browser)
        other_weeks(browser)
        invalid_selection(browser)
        browser.close()
    print('Meal selection, keyboard, reload, mobile, replacement, checkout and API validation passed.')
