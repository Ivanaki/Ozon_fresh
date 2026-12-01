import assert from 'node:assert/strict';
import test from 'node:test';
import { isHeartyDinner, isLightDinner } from '../server/dinner';
import { createInteractivePlan, planningContext } from '../server/planner';
import { byId } from '../shared/catalog';
import { defaultSettings } from '../shared/types';

const selectFirst = async () => ({ selected_week: 1, comment: 'Рацион на неделю.' });

test('every standard option has five distinct main dishes for dinner', async () => {
  const plan = await createInteractivePlan(defaultSettings, async ({ user }) => {
    const { weeks } = user as { weeks: { hearty_dinners: number }[] };
    assert(weeks.length > 0);
    assert(weeks.every(week => week.hearty_dinners === 5));
    return selectFirst();
  });
  const dinners = plan.days.flatMap(day => day.dinner);
  assert.equal(new Set(dinners).size, 5);
  assert(dinners.every(id => isHeartyDinner(byId[id])));
});

test('an explicit light dinner applies to each requested day', async () => {
  const weekly = await createInteractivePlan({ ...defaultSettings, wishes: 'Хочу лёгкий ужин каждый день.' }, selectFirst);
  assert(weekly.days.every(day => day.dinner.length === 1 && isLightDinner(byId[day.dinner[0]])));
  const wednesday = await createInteractivePlan({ ...defaultSettings, wishes: 'Хочу лёгкий ужин в среду.' }, selectFirst);
  assert.deepEqual(wednesday.days.map(day => isLightDinner(byId[day.dinner[0]])), [false, false, true, false, false]);
  assert.equal(wednesday.days[2].lunch.length, 2);
});

test('new main dishes preserve ingredient exclusions and declared allergen traces', () => {
  const { groups } = planningContext({ ...defaultSettings, exclusions: ['рыба'], allergens: ['соя'] });
  const available = new Set(groups.dinner.map(dish => dish.id));
  assert(!available.has('D66'));
  assert(!available.has('D67'));
  assert(!available.has('D68'));
  assert(available.has('D69') && available.has('D70'));
  assert.deepEqual(byId.D68.components.map(String).filter(value => /грибы|зелень/u.test(value)), ['грибы', 'зелень']);
  assert.deepEqual(byId.D69.components, ['грибы']);
});

test('dinner tags cover mushrooms and culinary herbs inside sauces and seasonings', () => {
  const exclusions = byId.D68.components.filter(value => /грибы|зелень/u.test(value));
  const { groups } = planningContext({ ...defaultSettings, exclusions });
  const newDinners = new Set(groups.dinner.filter(dish => /^D(?:66|67|68|69|70)$/.test(dish.id)).map(dish => dish.id));
  assert.deepEqual(newDinners, new Set(['D70']));
});
