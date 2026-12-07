"""Measure click-to-card latency and menu quality in Chrome with live Polza."""
import argparse
from collections import deque
from datetime import datetime, timezone
import json
import math
import re
from pathlib import Path
import time
from playwright.sync_api import sync_playwright
from demo_url import BASE, DESKTOP

ROOT = Path(__file__).resolve().parent.parent
CATALOG = {dish['id']: dish for dish in json.loads((ROOT / 'shared/catalog.json').read_text(encoding='utf-8'))}
MEALS = ('breakfast', 'lunch', 'dinner')
ALLERGEN_COMPONENTS = {
    'молоко и продукты его переработки': 'молоко',
    'злаки, содержащие глютен': 'глютен',
    'ракообразные': 'морепродукты',
}
SOUP = re.compile(r'(?:^|[\s-])суп(?=$|[\s-])|^(?:щи|борщ|солянка|рассольник|окрошка|харчо|рамен)(?:\s|$)', re.I)
SIDE = re.compile(r'^(?:салат |картофель фри(?:\s|$)|картофельные дольки(?:\s|$))', re.I)
CASES = [
    (5000, 2488, ''), (5000, 2000, ''), (4200, 1500, ''), (4500, 1800, ''), (6000, 2200, ''),
    (8000, 2488, ''), (10000, 2700, ''), (3150, None, ''), (3929, None, ''),
    (4000, None, 'Без супа в среду.'), (4000, None, ''),
    (6500, 2000, 'На обед суп и второе каждый день.'),
    (6000, 1700, 'По одному блюду на завтрак и обед, по два на ужин.'),
    (5000, None, 'По одному блюду на каждый приём, хочется сэкономить.'),
    (6500, 1600, 'По два блюда на завтрак в среду.'),
    (5200, 1800, 'Разнообразные завтраки и сытные обеды.', ['рыба', 'орехи']),
    (5600, 1800, '', ['рыба'], ['соя', 'ракообразные']),
    (7000, 500, ''), (5500, 1900, 'Без мяса, на обед что-нибудь с овощами.', ['мясо']),
    (6500, None, '', ['молоко', 'яйца', 'глютен']),
]
WATCH = '''() => {
  window.addEventListener('click', (event) => {
    if (!event.target.closest('.settings-form button[type=submit]')) return;
    const start = performance.now();
    const result = window.mealMetrics = {};
    function visible(element) {
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < innerHeight
        && box.right > 0 && box.left < innerWidth && getComputedStyle(element).visibility === 'visible';
    }
    function sample() {
      const now = performance.now() - start;
      const cards = Array.from(document.querySelectorAll('.dish-card')).filter(visible);
      if (cards.some(card => card.querySelector('h4')?.textContent.trim())) result.card ??= now;
      if (cards.some(card => [...card.querySelectorAll('img')].some(image =>
        image.complete && image.naturalWidth > 0 && visible(image)))) result.photo ??= now;
      const error = document.querySelector('.settings-form .error-box');
      if (error && visible(error)) result.error ??= now;
      const warning = document.querySelector('.calorie-budget-actions');
      if (warning && visible(warning)) result.warning ??= now;
      if (now < 20000 && result.photo == null && result.error == null) requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  }, { capture: true });
}'''


def assert_plan(plan, scenario, budget, goal, exclusions, allergens, page, row):
    days = plan['days']
    attempts = plan['source']['attempts']
    source = plan['source']['kind']
    assert len(days) == 5 and source in ('polza', 'catalog') and 1 <= attempts <= 2
    ids = []
    kcal = []
    counts = []
    for number, day in enumerate(days, 1):
        assert day['day'] == number
        day_kcal = 0
        for meal in MEALS:
            assert day[meal]
            for dish_id in day[meal]:
                dish = CATALOG[dish_id]
                assert dish['available'] and not dish.get('demoOnly') and dish['meal'] == meal
                assert dish['ingredients'] is not None and dish['allergens'] is not None
                assert not set(exclusions).intersection(dish['components'])
                for allergen in allergens or []:
                    assert allergen not in dish['allergens']
                    assert ALLERGEN_COMPONENTS.get(allergen, allergen) not in dish['components']
                ids.append(dish_id)
                day_kcal += dish['nutrition']['kcal']
        counts.append([len(day[meal]) for meal in MEALS])
        kcal.append(day_kcal)
    total = sum(CATALOG[dish_id]['price'] for dish_id in ids)
    row.update(source=source, calls=attempts, cards=len(ids), distinct=len(set(ids)), total=total,
               kcal=[round(value, 2) for value in kcal], portions=counts)
    assert len(ids) == len(set(ids)) and total <= budget
    assert int(re.sub(r'\D', '', page.get_by_test_id('week-total').inner_text())) == total
    assert ' '.join(page.get_by_test_id('week-variety').inner_text().split()).endswith(f'{len(ids)} из {len(ids)}')
    day_text = page.locator('section .day-nutrition').all_text_contents()
    displayed = [re.match(r'^\s*(\d+/\d+|\d[\d\s]*) ккал', text) for text in day_text]
    rounded = [math.floor(value + 0.5) for value in kcal]
    expected = [f'{value}/{goal}' if goal is not None else str(value) for value in rounded]
    assert len(displayed) == 5 and all(
        match and ''.join(match[1].split()) == value
        for match, value in zip(displayed, expected)
    ), day_text
    if goal is not None:
        row['calorie_gaps'] = [round(abs(value - goal), 2) for value in kcal]
    if source == 'catalog':
        assert not plan['settings']['wishes'] and goal is not None and max(row['calorie_gaps']) <= 50
        assert page.get_by_test_id('catalog-plan-note').is_visible()
    required_counts = {
        8: [[1, 2, 1]] * 4 + [[1, 1, 1]],
        10: [[1, 2, 1], [1, 2, 1], [1, 1, 1], [1, 2, 1], [1, 2, 1]],
        11: [[1, 2, 1]] * 5, 12: [[1, 2, 1]] * 5,
        13: [[1, 1, 2]] * 5, 14: [[1, 1, 1]] * 5,
    }
    if scenario in required_counts:
        assert counts == required_counts[scenario], counts
    if scenario == 15:
        assert [count[0] for count in counts] == [1, 1, 2, 1, 1], counts
    if scenario == 18:
        assert len(ids) < 20 and max(row['calorie_gaps']) <= 50
    for number, day in enumerate(days, 1):
        lunch = [CATALOG[dish_id]['name'] for dish_id in day['lunch']]
        if len(lunch) == 2 and scenario != 13:
            assert sum(bool(SOUP.search(name)) for name in lunch) == 1, lunch
            assert any(not SOUP.search(name) and not SIDE.search(name) for name in lunch), lunch
        if scenario == 10 and number == 3:
            assert not any(SOUP.search(name) for name in lunch), lunch


def measure(browser, scenario, case, starts):
    budget, goal, wishes, *diet = case
    exclusions = diet[0] if diet else []
    allergens = diet[1] if len(diet) > 1 else None
    row = {'i': scenario, 'budget': budget, 'goal': goal, 'wishes': wishes, 'exclusions': exclusions, 'allergens': allergens}
    page = browser.new_page(viewport={'width': 1440, 'height': 1000}, locale='ru-RU')
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    try:
        page.goto(f'{DESKTOP}&demo=1')
        page.wait_for_load_state('networkidle')
        page.locator('.store-promo-grid').get_by_role('button', name='Открыть рацион', exact=True).click()
        page.get_by_role('button', name='Подобрать рацион', exact=True).click()
        page.locator('#budget').fill(str(budget))
        if goal is not None:
            page.locator('#daily-kcal').fill(str(goal))
        for exclusion in exclusions:
            page.locator('.exclusion-fieldset').get_by_role('checkbox', name=exclusion.capitalize(), exact=True).check()
        if allergens:
            page.locator('.allergy-question').get_by_role('radio', name='Да', exact=True).check()
            for allergen in allergens:
                page.locator('.allergen-options').get_by_role('checkbox', name=allergen.capitalize(), exact=True).check()
        if wishes:
            page.locator('#wishes').fill(wishes)
        page.evaluate(WATCH)
        now = time.monotonic()
        while starts and now - starts[0] >= 60.5:
            starts.popleft()
        # A calorie warning can require a second POST in the same journey.
        while len(starts) >= 7:
            time.sleep(max(0, 60.5 - (time.monotonic() - starts.popleft())))
        with page.expect_response(lambda r: r.url == BASE + '/api/plan' and r.request.method == 'POST', timeout=17500) as pending:
            starts.append(time.monotonic())
            page.get_by_role('button', name='Подобрать мой рацион', exact=True).click()
        response = pending.value
        if response.status == 409 and response.json().get('code') == 'CALORIE_BUDGET_WARNING':
            estimate = response.json()['estimatedDailyKcal']
            assert goal is not None and 0 < estimate < goal and estimate % 50 == 0
            row['estimated_daily_kcal'] = estimate
            with page.expect_response(lambda r: r.url == BASE + '/api/plan' and r.request.method == 'POST', timeout=17500) as pending:
                starts.append(time.monotonic())
                page.get_by_role('button', name='Продолжить так', exact=True).click()
            response = pending.value
        row['http'] = response.status
        plan = response.json()
        if not response.ok:
            row['error'] = plan.get('code', f'HTTP_{response.status}')
            page.locator('.error-box').wait_for(state='visible', timeout=2500)
        else:
            page.locator('.dish-card').first.wait_for(state='visible', timeout=2500)
            page.evaluate('''() => new Promise((resolve, reject) => {
              const start = performance.now();
              function check() {
                if (window.mealMetrics?.card != null) resolve();
                else if (performance.now() - start > 2500) reject(new Error('First card was not visible'));
                else requestAnimationFrame(check);
              }
              check();
            })''')
            settings = response.request.post_data_json
            assert settings['budget'] == budget and settings.get('dailyKcal') == goal
            assert settings['exclusions'] == exclusions and settings.get('allergens') == allergens and settings['wishes'] == wishes
            assert_plan(plan, scenario, budget, goal, exclusions, allergens, page, row)
        assert not errors, errors
    except Exception as error:
        details = (str(error).splitlines() or ['Проверка условия не прошла.'])[0]
        row.setdefault('error', f'{type(error).__name__}: {details}')
    finally:
        observed = page.evaluate('() => window.mealMetrics ?? {}')
        for name, value in observed.items():
            row[f'{name}_s'] = round(value / 1000, 3)
        page.close()
    return row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    timestamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    parser.add_argument('--out', type=Path, default=ROOT / 'test-results' / f'meal-metrics-{timestamp}.jsonl')
    parser.add_argument('--cases', type=int, nargs='+', choices=range(1, len(CASES) + 1))
    args = parser.parse_args()
    args.out.parent.mkdir(parents=True, exist_ok=True)
    starts = deque()
    failures = 0
    with args.out.open('x', encoding='utf-8') as output, sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel='chrome', headless=True)
        for scenario in args.cases or range(1, len(CASES) + 1):
            row = measure(browser, scenario, CASES[scenario - 1], starts)
            failures += 'error' in row
            line = json.dumps(row, ensure_ascii=False)
            print(line, flush=True)
            output.write(line + '\n')
            output.flush()
        browser.close()
    return bool(failures)


if __name__ == '__main__':
    raise SystemExit(main())
