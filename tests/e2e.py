"""End-to-end checks against the built server. Uses the real Polza model."""
import json, re, os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parent.parent
OUT=ROOT/'test-results'; OUT.mkdir(exist_ok=True)
CAT={d['id']:d for d in json.loads((ROOT/'shared/catalog.json').read_text(encoding='utf-8'))}
BASE=os.environ.get('DEMO_TEST_URL','http://127.0.0.1:3000')
def saved(page): return page.evaluate("JSON.parse(localStorage.getItem('fresh-week-v1'))")
def ids(plan): return [d[m] for d in plan['days'] for m in ['breakfast','lunch','dinner']]
def total(plan): return sum(CAT[x]['price'] for x in ids(plan))
def check_width(page): assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'), 'Horizontal overflow'
def wait_menu(page):
    target=page.get_by_role('heading',name='Пять дней. Всё вкусное.')
    expect(target.or_(page.get_by_role('alert'))).to_be_visible(timeout=105000)
    if page.get_by_role('alert').count():
        print('A genuine connection error was shown; checking the explicit retry action.',flush=True)
        page.get_by_role('button',name='Повторить подбор',exact=True).click()
        if page.get_by_role('dialog').count():page.get_by_role('dialog').get_by_role('button',name='Подобрать заново',exact=True).click()
    expect(target).to_be_visible(timeout=105000)

with sync_playwright() as p:
    browser=p.chromium.launch(channel='chrome',headless=True)
    context=browser.new_context(viewport={'width':1440,'height':1000},locale='ru-RU')
    page=context.new_page(); errors=[]; requests=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.on('request',lambda r:requests.append(r.url) if '/api/plan' in r.url else None)
    page.goto(BASE);page.wait_for_load_state('networkidle')
    page.screenshot(path=str(OUT/'desktop-home.png'),full_page=True)
    assert page.locator('img').evaluate_all('''(imgs)=>imgs.filter(i=>{
        const r=i.getBoundingClientRect();
        return r.width>0 && r.height>0 && r.bottom>0 && r.top<innerHeight;
    }).every(i=>i.complete&&i.naturalWidth>0)''')
    check_width(page)
    page.get_by_role('button',name='Собрать мой рацион',exact=True).click()
    page.get_by_label('Рыба',exact=True).check();page.get_by_label('Орехи',exact=True).check()
    page.get_by_label('Какие блюда вам нравятся?',exact=False).fill('Разнообразные завтраки, сытные обеды и ужины с овощами.')
    page.screenshot(path=str(OUT/'desktop-form.png'),full_page=True)
    page.get_by_role('button',name='Подобрать мой рацион',exact=True).click()
    expect(page.get_by_role('heading',name='Собираем вкусный план')).to_be_visible()
    wait_menu(page)
    original=saved(page)['plan'];assert original['source']['kind']=='polza'
    assert len(set(ids(original)))>=9;assert total(original)<=4000
    assert all(not set(CAT[x]['components']).intersection(['рыба','орехи']) for x in ids(original))
    assert page.locator('.dish-card').count()==15
    assert re.sub(r'\s','',page.get_by_test_id('week-total').inner_text())==str(total(original))+'₽'
    page.screenshot(path=str(OUT/'desktop-menu.png'),full_page=True)
    page.locator('.dish-open').first.click()
    expect(page.get_by_role('dialog')).to_be_visible()
    for heading in ['Пищевая ценность на порцию','Состав','Аллергены','Хранение']:
        expect(page.get_by_role('heading',name=heading,exact=True)).to_be_visible()
    page.keyboard.press('Escape');expect(page.get_by_role('dialog')).to_have_count(0)
    page.get_by_role('button',name='Заменить: Понедельник, завтрак',exact=True).click()
    page.locator('.replacement-option').first.click()
    page.screenshot(path=str(OUT/'desktop-replacement.png'),full_page=True)
    page.get_by_role('button',name='Выбрать замену',exact=True).click()
    updated=saved(page)['plan']
    assert sum(a!=b for a,b in zip(ids(original),ids(updated)))==1
    assert updated['changes']==1
    page.reload();page.wait_for_load_state('networkidle');assert ids(saved(page)['plan'])==ids(updated)
    page.get_by_role('button',name='Телефонная версия',exact=True).click()
    phone=page.frame_locator('iframe')
    expect(phone.get_by_role('heading',name='Пять дней. Всё вкусное.')).to_be_visible()
    assert phone.locator('.day-column:visible').count()==1
    phone.get_by_role('tab',name=re.compile('Пт')).click()
    expect(phone.locator('.day-active').get_by_role('heading',name='Пятница',exact=True)).to_be_visible()
    phone.get_by_role('button',name='Заменить: Пятница, ужин',exact=True).click()
    phone.locator('.replacement-option').first.click()
    phone.get_by_role('button',name='Выбрать замену',exact=True).click()
    page.screenshot(path=str(OUT/'phone-preview.png'),full_page=True)
    page.get_by_role('button',name='Компьютер',exact=True).click()
    expect(page.get_by_role('heading',name='Пять дней. Всё вкусное.')).to_be_visible()
    assert saved(page)['plan']['changes']==2
    page.get_by_role('button',name='К двум доставкам',exact=True).click()
    assert page.locator('.delivery-card').count()==2
    page.screenshot(path=str(OUT/'desktop-review.png'),full_page=True)
    page.get_by_role('button',name='Подтвердить демозаказ',exact=True).click()
    expect(page.get_by_role('heading',name='Неделя под заботой.')).to_be_visible()
    assert saved(page)['confirmedAt']
    page.reload();page.wait_for_load_state('networkidle')
    expect(page.get_by_role('heading',name='Неделя под заботой.')).to_be_visible()
    page.screenshot(path=str(OUT/'desktop-confirmed.png'),full_page=True)
    # A network failure must leave the old plan intact and offer a retry.
    preserved=ids(saved(page)['plan'])
    page.get_by_role('button',name='Собрать следующую неделю',exact=True).click()
    page.get_by_role('button',name='Подобрать заново',exact=True).click()
    page.get_by_role('button',name='Оставить меню',exact=True).click()
    assert ids(saved(page)['plan'])==preserved
    page.route('**/api/plan',lambda route:route.fulfill(status=503,content_type='application/json',body=json.dumps({'error':'Проверка ошибки соединения Polza. Повторите подбор.'})))
    page.get_by_role('button',name='Подобрать заново',exact=True).click()
    page.get_by_role('dialog').get_by_role('button',name='Подобрать заново',exact=True).click()
    expect(page.get_by_role('alert')).to_contain_text('Проверка ошибки соединения')
    assert ids(saved(page)['plan'])==preserved
    page.screenshot(path=str(OUT/'connection-error.png'),full_page=True)
    page.unroute('**/api/plan')
    # Presenter scenarios run real model selection, then inject labelled problems.
    scenarios=[('Неполные данные',['nutrition','composition']),('Конфликт с исключением',['conflict']),('Недостаточный бюджет',['budget']),('Блюдо закончилось',['unavailable'])]
    for name,codes in scenarios:
        page.get_by_role('button',name='Панель показа',exact=True).click()
        page.get_by_role('radio',name=re.compile('^'+name)).check()
        page.get_by_role('button',name='Подобрать сценарий',exact=True).click()
        wait_menu(page)
        assert page.locator('.dish-card').count()==15
        expect(page.locator('.warning-summary')).to_be_visible()
        result=saved(page)['plan']
        (OUT/('scenario-'+result['settings']['scenario']+'.json')).write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
        if name=='Неполные данные':
            assert page.locator('.dish-warning').count()==2
            page.set_viewport_size({'width':390,'height':844})
            page.get_by_role('tab',name=re.compile('Пн')).click()
            page.locator('.day-active .dish-warning .dish-open').click()
            expect(page.get_by_role('dialog')).to_contain_text('не указаны КБЖУ')
            page.screenshot(path=str(OUT/'mobile-warning.png'),full_page=True)
            page.keyboard.press('Escape');check_width(page)
            page.set_viewport_size({'width':1440,'height':1000})
        if name=='Недостаточный бюджет': assert total(result)>1800
        if name=='Блюдо закончилось': assert result['days'][0]['lunch']=='X03'
        page.get_by_role('button',name='К двум доставкам',exact=True).click()
        expect(page.locator('.review-warnings')).to_be_visible()
        page.get_by_role('button',name='Подтвердить демозаказ',exact=True).click()
        expect(page.get_by_role('heading',name='Неделя под заботой.')).to_be_visible()
    # Responsive layouts and persisted results on actual mobile viewports.
    for width in [360,390,430,768,1024]:
        page.set_viewport_size({'width':width,'height':844});check_width(page)
    page.set_viewport_size({'width':390,'height':844})
    page.screenshot(path=str(OUT/'mobile-confirmed.png'),full_page=True)
    page.get_by_role('button',name='Продукты',exact=True).click()
    expect(page.locator('.native-bottom-nav .active')).to_have_text('Продукты')
    page.screenshot(path=str(OUT/'mobile-home.png'),full_page=True)
    assert len([u for u in requests if '/api/plan' in u])>=6
    assert not errors, errors
    report={'passed':True,'real_model':True,'initial_total':total(original),'unique_dishes':len(set(ids(original))),'initial_seconds':original['source']['seconds'],'replacements':2,'presenter_scenarios':4,'widths':[360,390,430,768,1024,1440],'console_errors':errors}
    (OUT/'e2e-report.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
    print(json.dumps(report))
    context.close();browser.close()
