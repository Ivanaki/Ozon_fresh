import { readFile, writeFile, mkdir } from 'node:fs/promises';
const catalog=JSON.parse(await readFile(new URL('../shared/catalog.json',import.meta.url),'utf8'));
const byId=Object.fromEntries(catalog.map(d=>[d.id,d]));
const profiles=[
  {name:'porridge-salads',budget:4200,exclusions:['рыба','орехи'],wishes:'Хочу кашу на завтрак каждый день и салаты на ужин каждый день.'},
  {name:'beef-no-poultry',budget:4000,exclusions:['рыба','орехи'],wishes:'Никакой курицы и индейки ни в одном блюде. Хочу говядину на обед каждый день. Завтраки можно разные.'},
  {name:'tight-budget',budget:3500,exclusions:['рыба','орехи'],wishes:'Нужно уложиться в 3500 рублей. Повторы разрешены, бюджет важнее разнообразия.'},
];
const report=[];
await mkdir('test-results',{recursive:true});
for(const {name,...settings} of profiles){
  const start=Date.now();
  const response=await fetch('http://127.0.0.1:3000/api/plan',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...settings,scenario:'normal'}),signal:AbortSignal.timeout(76000)});
  const plan=await response.json();
  if(!response.ok)throw new Error(`${name}: ${plan.error}`);
  if(plan.days.length!==5)throw new Error('Not 5 days');
  const prices=plan.days.map((day,i)=>{
    if(day.day!==i+1)throw new Error('Wrong order');
    return ['breakfast','lunch','dinner'].reduce((sum,meal)=>{
      const dish=byId[day[meal]];
      if(!dish || dish.meal!==meal || settings.exclusions.some(x=>dish.components.includes(x)))throw new Error('Catalog validation');
      return sum+dish.price;
    },0);
  });
  const total=prices.reduce((a,b)=>a+b,0);
  if(total>settings.budget||Math.max(...prices)>1000)throw new Error('Budget violation');
  if(name==='porridge-salads'&&!plan.days.every(d=>byId[d.breakfast].name.toLowerCase().includes('каша')&&byId[d.dinner].name.toLowerCase().includes('салат')))throw new Error('Porridge/salads wish missed');
  if(name==='beef-no-poultry'){
    for(const day of plan.days){
      if(!byId[day.lunch].ingredients.some(x=>x.includes('говядина')))throw new Error('Beef wish missed');
      for(const meal of ['breakfast','lunch','dinner'])if(byId[day[meal]].ingredients.some(x=>/курин.*филе|курица|индейка/.test(x)))throw new Error('Poultry wish missed');
    }
  }
  await writeFile(`test-results/live-${name}.json`,JSON.stringify(plan,null,2));
  const row={name,ok:true,total,days:prices,seconds:(Date.now()-start)/1000,attempts:plan.source.attempts};
  report.push(row);console.log(JSON.stringify(row));
}
await writeFile('test-results/live-model-report.json',JSON.stringify(report,null,2));
