import { readFile, writeFile, mkdir } from 'node:fs/promises';
import demoPorts from '../shared/demo-ports.json' with { type: 'json' };
const catalog = JSON.parse(
  await readFile(new URL('../shared/catalog.json', import.meta.url), 'utf8')
);
const byId = Object.fromEntries(catalog.map((d) => [d.id, d]));
const profiles = [
  {
    name: 'porridge-salads',
    budget: 4200,
    exclusions: ['рыба', 'орехи'],
    wishes: 'Хочу кашу на завтрак каждый день и салаты на ужин каждый день.',
  },
  {
    name: 'beef-no-poultry',
    budget: 4000,
    exclusions: ['рыба', 'орехи'],
    wishes:
      'Никакой курицы и индейки ни в одном блюде. Хочу говядину на обед каждый день. Завтраки можно разные.',
  },
  {
    name: 'tight-budget',
    budget: 3500,
    exclusions: ['рыба', 'орехи'],
    wishes: 'Нужно уложиться в 3500 рублей. Повторы разрешены, бюджет важнее разнообразия.',
  },
  {
    name: 'soup-and-main',
    budget: 5000,
    exclusions: ['рыба', 'орехи'],
    wishes:
      'Каждый день на обед хочу два разных блюда: суп и второе. По одной порции каждого. На завтрак и ужин по одному блюду.',
  },
];
const report = [];
const defaultPort = process.platform === 'win32' ? demoPorts.windows : demoPorts.default;
const base = process.env.DEMO_TEST_URL || `http://127.0.0.1:${defaultPort}`;
await mkdir('test-results', { recursive: true });
for (const { name, ...settings } of profiles) {
  const start = Date.now();
  const response = await fetch(`${base}/api/plan`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...settings, scenario: 'normal' }),
    signal: AbortSignal.timeout(95000),
  });
  const plan = await response.json();
  if (!response.ok) throw new Error(`${name}: ${plan.error}`);
  if (
    plan.source?.kind !== 'polza' ||
    plan.source.model !== 'deepseek/deepseek-v4.1-flash-1017' ||
    plan.source.provider !== 'particle-ai/us/flex'
  )
    throw new Error(`${name}: unexpected model or provider`);
  if (plan.days.length !== 5) throw new Error('Not 5 days');
  const used = new Set();
  const prices = plan.days.map((day, i) => {
    if (day.day !== i + 1) throw new Error('Wrong order');
    return ['breakfast', 'lunch', 'dinner'].reduce(
      (sum, meal) =>
        sum +
        day[meal].reduce((subtotal, id) => {
          const dish = byId[id];
          if (
            !dish ||
            dish.meal !== meal ||
            settings.exclusions.some((x) => dish.components.includes(x))
          )
            throw new Error('Catalog validation');
          if (used.has(id)) throw new Error('Dish repeated during the week');
          used.add(id);
          return subtotal + dish.price;
        }, 0),
      0
    );
  });
  const total = prices.reduce((a, b) => a + b, 0);
  if (total > settings.budget) throw new Error('Budget violation');
  if (
    name === 'soup-and-main' &&
    !plan.days.every(
      (d) => d.lunch.length === 2 &&
        d.lunch.filter(id => /суп|^щи |борщ|солянка|рассольник|окрошка|харчо/iu.test(byId[id].name)).length === 1
    )
  )
    throw new Error('Soup and main wish missed');
  if (
    name === 'porridge-salads' &&
    !plan.days.every(
      (d) =>
        d.breakfast.every((id) => byId[id].name.toLowerCase().includes('каша')) &&
        d.dinner.every((id) => byId[id].name.toLowerCase().includes('салат'))
    )
  )
    throw new Error('Porridge/salads wish missed');
  if (name === 'beef-no-poultry') {
    for (const day of plan.days) {
      if (!day.lunch.some((id) => byId[id].ingredients.some((x) => x.includes('говядина'))))
        throw new Error('Beef wish missed');
      for (const meal of ['breakfast', 'lunch', 'dinner'])
        if (
          day[meal].some((id) =>
            byId[id].ingredients.some((x) => /курин.*филе|курица|индейка/.test(x))
          )
        )
          throw new Error('Poultry wish missed');
    }
  }
  await writeFile(`test-results/live-${name}.json`, JSON.stringify(plan, null, 2));
  const row = {
    name,
    ok: true,
    model: plan.source.model,
    provider: plan.source.provider,
    total,
    days: prices,
    seconds: (Date.now() - start) / 1000,
    attempts: plan.source.attempts,
  };
  report.push(row);
  console.log(JSON.stringify(row));
}
await writeFile('test-results/live-model-report.json', JSON.stringify(report, null, 2));
