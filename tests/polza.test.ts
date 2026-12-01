import assert from 'node:assert/strict';
import test from 'node:test';
import { callPolza } from '../server/polza';

test('Polza can switch providers when the preferred route is rate limited', async (t) => {
  const previousKey = process.env.POLZA_API_KEY;
  const previousProvider = process.env.POLZA_PROVIDER;
  process.env.POLZA_API_KEY = 'test-key';
  process.env.POLZA_PROVIDER = 'particle-ai/us/flex';
  t.after(() => {
    if (previousKey === undefined) delete process.env.POLZA_API_KEY;
    else process.env.POLZA_API_KEY = previousKey;
    if (previousProvider === undefined) delete process.env.POLZA_PROVIDER;
    else process.env.POLZA_PROVIDER = previousProvider;
  });
  const content = '{"days":[]}';
  const schema = { type: 'object' };
  const gateway = t.mock.method(globalThis, 'fetch', async (_url: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body));
    if (request.provider.only || !request.provider.allow_fallbacks)
      return Response.json({}, { status: 429 });
    assert.deepEqual(request.provider.order, ['particle-ai/us/flex']);
    assert.equal(request.provider.require_parameters, true);
    assert.equal(request.model, 'deepseek/deepseek-v4.1-flash-1017');
    assert.deepEqual(request.response_format.json_schema, {
      name: 'weekly_meal_plan',
      strict: true,
      schema,
    });
    return Response.json({ choices: [{ message: { content }, finish_reason: 'stop' }] });
  });

  assert.equal(await callPolza({ schema, system: 'test', user: {} }), content);
  assert.equal(gateway.mock.callCount(), 1);
});
