"""Opt-in Windows checks for an already authenticated CloudPub demo."""
from pathlib import Path
import os,json,time,subprocess,urllib.request,urllib.error
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parent.parent
os.chdir(ROOT)
STATE=ROOT/'.runtime/processes.json'
def state():return json.loads(STATE.read_text(encoding='utf-8-sig'))
def command(action,env=None):
    # Windows background children may inherit pipe handles even with their own
    # redirected output. A file avoids waiting for EOF from a long-lived server.
    with (ROOT/'.runtime/test-launcher.log').open('a',encoding='utf-8') as log:
        completed=subprocess.run(['powershell.exe','-NoProfile','-ExecutionPolicy','Bypass','-File',str(ROOT/'scripts/demo.ps1'),'-Action',action,'-NoOpen'],cwd=ROOT,env=env,stdout=log,stderr=log,timeout=65)
    if completed.returncode:raise RuntimeError('Demo launcher failed: '+action)
def health(url):
    for attempt in range(12):
        try:
            with urllib.request.urlopen(url+'/api/health',timeout=10) as r:
                data=json.load(r)
            assert data['app']=='ozon-fresh-week';return
        except Exception:
            if attempt==11:raise
            time.sleep(.3)
url=state()['url'];assert url and url.startswith('https://')
health(url)
plan=json.loads((ROOT/'test-results/live-porridge-salads.json').read_text(encoding='utf-8'))
saved={'version':'2026-11-demo-1','stage':'confirmed','settings':plan['settings'],'plan':plan,'confirmedAt':plan['createdAt']}
with sync_playwright() as p:
    browser=p.chromium.launch(channel='chrome',headless=True)
    page=browser.new_page(viewport={'width':390,'height':844})
    page.goto(url);page.wait_for_load_state('networkidle')
    page.evaluate('(v)=>localStorage.setItem("fresh-week-v1",JSON.stringify(v))',saved)
    page.reload();expect(page.get_by_role('heading',name='Неделя под заботой.')).to_be_visible()
    command('stop')
    probe_env=dict(os.environ,DEMO_DELAY_PROBE='1')
    command('start',probe_env);health(url)
    assert state()['url']==url
    print('Checking the 35-second response through the public tunnel.',flush=True)
    started=time.monotonic()
    with urllib.request.urlopen(url+'/api/probe?ms=35000',timeout=55) as r:probe=json.load(r)
    seconds=round(time.monotonic()-started,2)
    assert probe=={'ok':True,'delay':35000}
    print(json.dumps({'public_delay_probe':'passed','seconds':seconds}),flush=True)
    command('stop')
    clean_env=dict(os.environ);clean_env.pop('DEMO_DELAY_PROBE',None)
    command('start',clean_env);health(url)
    assert state()['url']==url
    try:
        urllib.request.urlopen(url+'/api/probe?ms=1',timeout=10)
        raise AssertionError('Diagnostic route must be disabled after testing')
    except urllib.error.HTTPError as error:assert error.code==404
    page.reload();page.wait_for_load_state('networkidle')
    expect(page.get_by_role('heading',name='Неделя под заботой.')).to_be_visible()
    after=page.evaluate('JSON.parse(localStorage.getItem("fresh-week-v1"))')
    assert after['plan']['days']==plan['days'] and after['confirmedAt']==plan['createdAt']
    previous=state();command('start',clean_env);current=state()
    assert previous['server']['pid']==current['server']['pid']
    assert previous['tunnel']['pid']==current['tunnel']['pid']
    report={'passed':True,'url':url,'delay_seconds':seconds,'same_url_after_restart':True,'browser_state_after_restart':True,'repeated_start_reuses_processes':True,'diagnostic_route_disabled':True}
    (ROOT/'test-results/tunnel-report.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
    print(json.dumps(report),flush=True)
    browser.close()
