"""Measure the ten two-week diversity scenarios in Chrome with live Polza."""
import argparse
from collections import deque
from contextlib import suppress
from datetime import date
import importlib.util
import json
import re
from pathlib import Path
import time

from playwright.sync_api import Error as PlaywrightError, expect, sync_playwright

from checkout_flow import add_ration, fill_checkout, pay, saved, saved_plan
from demo_url import BASE

spec = importlib.util.spec_from_file_location('meal_metrics', Path(__file__).with_name('meal-metrics.py'))
metrics = importlib.util.module_from_spec(spec)
spec.loader.exec_module(metrics)

CASES = (
    (4000, None, '', (), ()),
    (5000, None, '', (), ()),
    (4000, None, '', (), ()),
    (3150, None, '', (), ()),
    (4000, None, 'Без супа в среду.', (), ()),
    (6500, 1600, 'По два блюда на завтрак в среду.', (), ()),
    (6500, None, '', ('молоко', 'яйца', 'глютен'), ()),
    (5600, 1800, '', ('рыба',), ('соя', 'ракообразные')),
    (4200, None, 'Каша на завтрак и салаты на ужин каждый день.', ('рыба', 'орехи'), ()),
    (10000, 2700, '', (), ()),
)


def generate(page, starts, sample):
    def submit(button):
        while starts and time.monotonic() - starts[0] >= 60.5:
            starts.popleft()
        if len(starts) >= 8:
            time.sleep(max(0, 60.5 - (time.monotonic() - starts.popleft())))
        with page.expect_response(lambda r: r.url == BASE + '/api/plan', timeout=17500) as pending:
            starts.append(time.monotonic())
            page.get_by_role('button', name=button, exact=True).click()
        return pending.value

    page.evaluate(metrics.WATCH)
    response = submit('Подобрать мой рацион')
    if response.status == 409 and response.json().get('code') == 'CALORIE_BUDGET_WARNING':
        sample['estimated_daily_kcal'] = response.json()['estimatedDailyKcal']
        response = submit('Продолжить так')
    plan = response.json()
    sample['http'] = response.status
    sample['request'] = response.request.post_data_json
    if not response.ok:
        page.locator('.error-box').wait_for(state='visible', timeout=2500)
        raise AssertionError(plan.get('code', plan))
    page.locator('.dish-card').first.wait_for(state='visible', timeout=2500)
    page.wait_for_function('window.mealMetrics?.card != null', timeout=2500)
    sample['card_s'] = round(page.evaluate('window.mealMetrics.card') / 1000, 3)
    assert saved_plan(saved(page))['days'] == plan['days']
    return plan


def check_plan(page, plan, index, case, sample):
    budget, goal, wishes, exclusions, allergens = case
    meals = ('lunch', 'dinner') if index == 3 else metrics.MEALS
    settings = sample['request']
    assert settings['budget'] == budget and settings.get('dailyKcal') == goal
    assert settings['wishes'] == wishes and settings['exclusions'] == list(exclusions)
    assert settings.get('allergens') == (list(allergens) or None)
    assert settings['includedMeals'] == list(meals)
    assert plan['source']['kind'] == 'polza' and 1 <= plan['source']['attempts'] <= 2
    days = plan['days']
    assert [day['day'] for day in days] == list(range(1, 6))
    ids = []
    nutrition = []
    portions = []
    for day in days:
        dishes = []
        portions.append([len(day[meal]) for meal in metrics.MEALS])
        for meal in metrics.MEALS:
            assert bool(day[meal]) == (meal in meals), (day['day'], meal)
            for dish_id in day[meal]:
                dish = metrics.CATALOG[dish_id]
                assert dish['available'] and not dish.get('demoOnly') and dish['meal'] == meal
                assert dish['ingredients'] is not None and dish['allergens'] is not None
                assert not set(exclusions).intersection(dish['components']), dish_id
                for allergen in allergens:
                    assert allergen not in dish['allergens'], dish_id
                    assert metrics.ALLERGEN_COMPONENTS.get(allergen, allergen) not in dish['components'], dish_id
                dishes.append(dish)
                ids.append(dish_id)
        nutrition.append({
            nutrient: sum(dish['nutrition'][nutrient] for dish in dishes)
            for nutrient in ('kcal', 'protein', 'fat', 'carbs')
        })
        lunch = [metrics.CATALOG[dish_id]['name'] for dish_id in day['lunch']]
        if len(lunch) == 2:
            assert sum(bool(metrics.SOUP.search(name)) for name in lunch) == 1, lunch
            assert any(not metrics.SOUP.search(name) and not metrics.SIDE.search(name) for name in lunch), lunch
        if index == 1:
            assert len(lunch) == 2 and len(day['breakfast']) == len(day['dinner']) == 1
        if index == 5 and day['day'] == 3:
            assert not any(metrics.SOUP.search(name) for name in lunch), lunch
        if index == 6:
            assert len(day['breakfast']) == (2 if day['day'] == 3 else 1)
        if index == 9:
            assert all(re.search(r'каша', metrics.CATALOG[dish_id]['name'], re.I) for dish_id in day['breakfast'])
            assert all(re.search(r'салат', metrics.CATALOG[dish_id]['name'], re.I) for dish_id in day['dinner'])
    total = sum(metrics.CATALOG[dish_id]['price'] for dish_id in ids)
    totals = [round(day['kcal'], 2) for day in nutrition]
    sample.update(ids=ids, days=days, total=total, kcal=totals, portions=portions, calls=plan['source']['attempts'])
    day_rows = page.locator('section .day-nutrition')
    assert day_rows.count() == 5
    for day, line in zip(nutrition, day_rows.all()):
        energy = ''.join(line.locator('.day-nutrition-energy').inner_text().split())
        displayed_kcal, *displayed_goal = energy.removesuffix('ккал').split('/')
        assert displayed_goal == ([str(goal)] if goal is not None else [])
        assert abs(int(displayed_kcal) - day['kcal']) <= 0.500000001, (energy, day)
        macros = re.search(r'Б (\d+) · Ж (\d+) · У (\d+) г', line.inner_text())
        assert macros and all(
            abs(int(value) - day[nutrient]) <= 0.500000001
            for value, nutrient in zip(macros.groups(), ('protein', 'fat', 'carbs'))
        ), (line.inner_text(), day)
    cards = page.locator('.week-menu-desktop .dish-card').evaluate_all('''cards => cards.map(card => [
      card.dataset.dish, ...[...card.querySelectorAll('.dish-measurements > span')].map(value => value.textContent)
    ])''')
    assert set(ids) == {card[0] for card in cards} and len(cards) == len(ids)
    for dish_id, weight, energy in cards:
        dish = metrics.CATALOG[dish_id]
        assert int(weight.removesuffix(' г')) == dish['weight']
        assert float(energy.removesuffix(' ккал')) == dish['nutrition']['kcal']
    if goal is not None:
        sample['calorie_gaps'] = [round(kcal - goal, 2) for kcal in totals]
    assert len(set(ids)) == len(ids) and total <= budget
    if index == 4:
        assert len(ids) == 19 and sum(len(day['lunch']) == 2 for day in days) == 4
    assert int(re.sub(r'\D', '', page.get_by_test_id('week-total').inner_text())) == total
    expect(page.get_by_test_id('week-variety')).to_have_text(f'Различные блюда: {len(ids)} из {len(ids)}')
    return set(ids)


def measure(browser, index, case, starts):
    budget, goal, wishes, exclusions, allergens = case
    checkout = index == 1
    row = dict(i=index, budget=budget, goal=goal, wishes=wishes, exclusions=exclusions,
               allergens=allergens, transition='checkout' if checkout else 'draft', weeks=[])
    page = browser.new_page(viewport={'width': 1440, 'height': 1000}, locale='ru-RU', timezone_id='Europe/Moscow')
    page.set_default_timeout(5000)
    try:
        page.goto(BASE + '/?demo=1')
        page.wait_for_load_state('networkidle')
        page.locator('.store-promo-grid').get_by_role('button', name='Открыть рацион', exact=True).click()
        page.get_by_role('button', name='Подобрать рацион', exact=True).click()
        page.locator('#budget').fill(str(budget))
        if index == 3:
            page.locator('#included-meal-breakfast').uncheck()
        if goal is not None:
            page.locator('#daily-kcal').fill(str(goal))
        if wishes:
            page.locator('#wishes').fill(wishes)
        for exclusion in exclusions:
            page.locator('.exclusion-fieldset').get_by_role('checkbox', name=exclusion.capitalize(), exact=True).check()
        if allergens:
            page.locator('.allergy-question').get_by_role('radio', name='Да', exact=True).check()
            for allergen in allergens:
                page.locator('.allergen-options').get_by_role('checkbox', name=allergen.capitalize(), exact=True).check()

        row['weeks'].append(first := {})
        first_plan = generate(page, starts, first)
        assert not first['request'].get('previousWeekDishIds')
        first_ids = check_plan(page, first_plan, index, case, first)
        first['week'] = saved(page)['week']
        if checkout:
            add_ration(page)
            fill_checkout(page)
            pay(page)
            paid = saved(page)['shop']['orders'][0]
            page.reload()
            page.get_by_role('button', name='Заказать на следующую неделю', exact=True).click()
        else:
            page.reload()
            page.get_by_role('button', name='Рацион на неделю', exact=True).click()
            page.get_by_role('button', name='Выбрать другую неделю').click()
            page.locator('.week-options').get_by_role('button').nth(1).click()
        row['weeks'].append(second := {})
        second_plan = generate(page, starts, second)
        assert set(second['request']['previousWeekDishIds']) == first_ids
        second_ids = check_plan(page, second_plan, index, case, second)
        second['week'] = saved(page)['week']
        assert (date.fromisoformat(second['week']) - date.fromisoformat(first['week'])).days == 7
        if checkout:
            assert saved(page)['shop']['orders'][0] == paid
        repeats = len(first_ids & second_ids)
        count = len(second_ids)
        row.update(R=repeats, Y=count, repeat_percent=100 * repeats / count)
        label = page.get_by_text('Новых блюд с прошлой недели:', exact=False)
        if repeats:
            expect(label).to_have_text(f'Новых блюд с прошлой недели: {count - repeats} из {count}')
        else:
            expect(label).to_have_count(0)
        threshold = 0 if index <= 3 else 30
        assert 100 * repeats <= threshold * count, f'{repeats}/{count} exceeds {threshold}%'
    except Exception as error:
        with suppress(PlaywrightError):
            observed = page.evaluate('() => window.mealMetrics?.error')
            if row['weeks'] and observed is not None:
                row['weeks'][-1]['error_s'] = round(observed / 1000, 3)
        row['error'] = f'{type(error).__name__}: {str(error).splitlines()[0] if str(error) else "check failed"}'
    finally:
        page.close()
    return row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--cases', type=int, nargs='+', choices=range(1, 11), default=range(1, 11))
    args = parser.parse_args()
    args.out.parent.mkdir(parents=True, exist_ok=True)
    failed = False
    with args.out.open('x', encoding='utf-8') as output, sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel='chrome', headless=True)
        starts = deque()
        for index in args.cases:
            row = measure(browser, index, CASES[index - 1], starts)
            line = json.dumps(row, ensure_ascii=False)
            output.write(line + '\n')
            output.flush()
            print(json.dumps({key: value for key, value in row.items() if key != 'weeks'}, ensure_ascii=False), flush=True)
            failed |= 'error' in row
        browser.close()
    return failed


if __name__ == '__main__':
    raise SystemExit(main())
