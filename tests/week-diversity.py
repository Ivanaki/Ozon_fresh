"""Check diversity between weeks through the built planner and checkout."""
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from checkout_flow import add_ration, fill_checkout, pay, saved, saved_plan
from demo_url import BASE, DESKTOP


def dish_ids(plan):
    return {dish for day in plan['days'] for meal in ('breakfast', 'lunch', 'dinner') for dish in day[meal]}


def generate(page):
    with page.expect_response(lambda response: response.url == BASE + '/api/plan') as pending:
        page.get_by_role('button', name='Подобрать мой рацион', exact=True).click()
    response = pending.value
    assert response.ok, response.json()
    expect(page.locator('.dish-card').first).to_be_visible()
    return response.request.post_data_json


def open_first_week(page):
    page.goto(f'{DESKTOP}&demo=1')
    page.wait_for_load_state('networkidle')
    page.locator('.store-promo-grid').get_by_role('button', name='Открыть рацион', exact=True).click()
    page.get_by_role('button', name='Подобрать рацион', exact=True).click()


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(channel='chrome', headless=True)
    page = browser.new_page(viewport={'width': 1440, 'height': 1000}, locale='ru-RU')
    open_first_week(page)
    assert 'previousWeekDishIds' not in generate(page)
    first = dish_ids(saved_plan(saved(page)))
    add_ration(page)
    fill_checkout(page)
    pay(page)
    paid = saved(page)['shop']['orders'][0]
    page.reload()
    page.get_by_role('button', name='Заказать на следующую неделю', exact=True).click()
    request = generate(page)
    second = dish_ids(saved_plan(saved(page)))
    assert len(first) == len(second) == 20 and first.isdisjoint(second), f'{len(first & second)} repeats'
    assert set(request['previousWeekDishIds']) == first
    assert saved(page)['shop']['orders'][0] == paid
    expect(page.get_by_text('Новых блюд с прошлой недели:', exact=False)).to_have_count(0)
    second_heading = page.get_by_role('heading', name=re.compile('^Меню на ')).inner_text()
    page.get_by_role('button', name='Рацион на неделю', exact=True).click()
    page.get_by_role('button', name='Выбрать другую неделю').click()
    week_options = page.locator('.week-options').get_by_role('button')
    assert week_options.nth(0).inner_text().splitlines()[0] in second_heading
    week_options.nth(1).click()
    assert 'previousWeekDishIds' not in generate(page)
    page.close()

    page = browser.new_page(viewport={'width': 1440, 'height': 1000}, locale='ru-RU')
    open_first_week(page)
    page.locator('#budget').fill('6500')
    for exclusion in ('Молоко', 'Яйца', 'Глютен'):
        page.locator('.exclusion-fieldset').get_by_role('checkbox', name=exclusion, exact=True).check()
    generate(page)
    first = dish_ids(saved_plan(saved(page)))
    page.get_by_role('button', name='Рацион на неделю', exact=True).click()
    page.get_by_role('button', name='Выбрать другую неделю').click()
    page.locator('.week-options').get_by_role('button').nth(1).click()
    assert set(generate(page)['previousWeekDishIds']) == first
    second = dish_ids(saved_plan(saved(page)))
    assert first & second
    new_text = f'Новых блюд с прошлой недели: {len(second - first)} из {len(second)}'
    expect(page.get_by_text(new_text, exact=True)).to_be_visible()
    expect(page.get_by_test_id('week-variety')).to_have_text(f'Различные блюда: {len(second)} из {len(second)}')
    page.reload()
    expect(page.get_by_text(new_text, exact=True)).to_be_visible()
    output = Path(__file__).resolve().parent.parent / 'test-results'
    output.mkdir(exist_ok=True)
    page.screenshot(path=output / 'week-diversity-shortage.png')
    print(f'20 new dishes in week two at 4000 RUB; {new_text}; week three unfiltered.')
    browser.close()
