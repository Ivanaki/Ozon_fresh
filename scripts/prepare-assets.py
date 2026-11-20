"""Download the versioned, local-only demo photographs and official tunnel client."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import urllib.request, json, zipfile, re

ROOT = Path(__file__).resolve().parent.parent
PHOTOS = {
    'salad': '1546069901-ba9599a7e63c',
    'bowl': '1511690743698-d9d85f2fbf38',
    'oats': '1517673400267-0251440c45dc',
    'pancakes': '1528207776546-365bb710ee93',
    'toast': '1484723091739-30a097e8f929',
    'eggs': '1525351484163-7529414344d8',
    'pasta': '1473093295043-cdd812d0e601',
    'vegetables': '1512621776951-a57141f2eefd',
    'greens': '1547592180-85f173990554',
    'soup': '1547592166-23ac45744acd',
    'salmon': '1467003909585-2f8a72700288',
    'chicken': '1532550907401-a500c9a57435',
    'rice': '1512058564366-18510be2db19',
    'beef': '1558030006-450675393462',
    'yogurt': '1488477181946-6428a0291777',
}
dest = ROOT / 'public' / 'images'
dest.mkdir(parents=True, exist_ok=True)
def photo(item):
    name, ident = item
    url = f'https://images.weserv.nl/?url=images.unsplash.com/photo-{ident}&w=400&h=400&fit=cover&output=webp&q=45'
    path = dest / (name + '.webp')
    if not path.exists():
        # Download atomically; a partial transfer must never become a shipped asset.
        with urllib.request.urlopen(url, timeout=20) as response:
            body = response.read()
        path.write_bytes(body)
    return {'file': '/images/' + path.name, 'source': f'https://unsplash.com/photos/{ident}', 'image_url': url}
with ThreadPoolExecutor(max_workers=6) as pool:
    results = list(pool.map(photo, PHOTOS.items()))
manifest = ROOT / 'docs' / 'IMAGE_SOURCES.json'
existing = json.loads(manifest.read_text(encoding='utf-8')) if manifest.exists() else []
prepared = {entry['file'] for entry in results}
results.extend(entry for entry in existing if entry['file'] not in prepared)
manifest.write_text(json.dumps(results, indent=2) + '\n', encoding='utf-8')
print(f'Photos ready: {len(results)}')
# Self-host the font; no third party requests from the visitor browser.
fonts = ROOT / 'public' / 'fonts'
fonts.mkdir(parents=True, exist_ok=True)
req = urllib.request.Request('https://fonts.googleapis.com/css2?family=Golos+Text:wght@400;500;600;700;800&display=swap', headers={'User-Agent': 'Mozilla/5.0'})
css = urllib.request.urlopen(req, timeout=30).read().decode()
for i, url in enumerate(dict.fromkeys(re.findall(r'url\((https://[^)]+)\)', css))):
    path = fonts / f'golos-{i}.ttf'
    if not path.exists(): urllib.request.urlretrieve(url, path)
    css = css.replace(url, '/fonts/' + path.name)
(fonts / 'golos.css').write_text(css, encoding='utf-8')
print('Local font ready')
tools = ROOT / '.tools' / 'cloudpub'
tools.mkdir(parents=True, exist_ok=True)
exe = tools / 'clo.exe'
if not exe.exists():
    archive = tools / 'cloudpub.zip'
    urllib.request.urlretrieve('https://cloudpub.ru/download/stable/clo-3.7.962-stable-windows-x86_64.zip', archive)
    with zipfile.ZipFile(archive) as z:
        # Extract only the named executable, without trusting archive paths.
        member = next(m for m in z.namelist() if Path(m).name.lower() == 'clo.exe')
        exe.write_bytes(z.read(member))
print('CloudPub client ready')
