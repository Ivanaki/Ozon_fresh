import { PlanningError, type ModelCall } from './planner';
import { mealModel } from '../shared/mealModel';
export const callPolza: ModelCall = async ({ schema, system, user, signal, reasoningEffort = mealModel.reasoningEffort }) => {
  const key = process.env.POLZA_API_KEY;
  if (!key)
    throw new PlanningError(
      'На сервере не настроен доступ к Polza. Проверьте .env.local и перезапустите демонстрацию.',
      503,
      'NOT_CONFIGURED'
    );
  const base = process.env.POLZA_BASE_URL || 'https://polza.ai/api/v1';
  const model = process.env.POLZA_MODEL || mealModel.id;
  const preferredProvider = process.env.POLZA_PROVIDER || mealModel.preferredProvider;
  if (model !== mealModel.id)
    throw new PlanningError(
      `Проверьте настройки Polza. Для подбора нужна модель ${mealModel.name}.`,
      503,
      'MODEL_CONFIG'
    );
  try {
    const response = await fetch(`${base.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      redirect: 'error',
      signal: signal ?? AbortSignal.timeout(45_000),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: JSON.stringify(user) },
        ],
        stream: false,
        max_tokens: 4500,
        reasoning: { effort: reasoningEffort },
        provider: { order: [preferredProvider], allow_fallbacks: true, require_parameters: true },
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'weekly_meal_plan', strict: true, schema },
        },
      }),
    });
    if (!response.ok) {
      // Provider bodies may contain request details. Never forward or log them.
      console.warn(JSON.stringify({ event: 'polza_rejected', status: response.status }));
      await response.body?.cancel();
      const message =
        response.status === 402
          ? 'Polza не выполнила подбор: недостаточно средств или превышен лимит ключа. Пополните баланс или измените лимит и повторите.'
          : response.status === 401 || response.status === 403
            ? 'Polza отклонила доступ. Проверьте серверный ключ и его разрешения, затем повторите.'
            : 'Сервис Polza сейчас не выполнил подбор. Попробуйте ещё раз через несколько секунд.';
      throw new PlanningError(message, 502, 'POLZA_REJECTED');
    }
    const data = (await response.json()) as {
      choices?: { message?: { content?: unknown }; finish_reason?: string }[];
    };
    const choice = data.choices?.[0];
    if (choice?.finish_reason === 'length' || typeof choice?.message?.content !== 'string')
      throw new PlanningError(
        'Ответ модели оказался неполным. Повторите подбор.',
        502,
        'INCOMPLETE_RESPONSE'
      );
    return choice.message.content;
  } catch (error) {
    if (error instanceof PlanningError) throw error;
    if (signal?.aborted) throw signal.reason;
    const cause = error instanceof Error ? error.cause : undefined;
    console.warn(
      JSON.stringify({
        event: 'polza_connection',
        error: error instanceof Error ? error.name : 'UnknownError',
        code:
          typeof cause === 'object' && cause && 'code' in cause ? String(cause.code) : undefined,
      })
    );
    throw new PlanningError(
      'Не удалось дождаться ответа Polza. Проверьте интернет и повторите подбор. Сохранённое меню остаётся в браузере.',
      504,
      'POLZA_CONNECTION'
    );
  }
};
