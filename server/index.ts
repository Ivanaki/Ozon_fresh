import dotenv from 'dotenv';
import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import path from 'node:path';
import demoPorts from '../shared/demo-ports.json';
import { mealModel } from '../shared/mealModel';
import { CalorieBudgetWarning, createInteractivePlan, PlanningError } from './planner';
import { callPolza } from './polza';
dotenv.config({ path: '.env.local', quiet: true });
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback');
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'"],
        styleSrc: ["'self'"],
        scriptSrc: ["'self'"],
        connectSrc: ["'self'"],
        upgradeInsecureRequests: null,
      },
    },
    strictTransportSecurity: false,
  })
);
app.use(express.json({ limit: '12kb' }));
app.get('/api/health', (_req, res) =>
  res.json({
    ok: true,
    app: 'ozon-fresh-week',
    configured: !!process.env.POLZA_API_KEY,
    model: mealModel.id,
    provider: mealModel.provider,
  })
);
const limiter = rateLimit({
  windowMs: 60_000,
  limit: 8,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Слишком много подборов. Подождите минуту и повторите.', code: 'RATE_LIMIT' },
});
let active = 0;
app.post('/api/plan', limiter, async (req, res, next) => {
  if (active >= 3) {
    res
      .status(429)
      .json({
        error: 'Сейчас выполняются три подбора. Повторите через несколько секунд.',
        code: 'BUSY',
      });
    return;
  }
  active++;
  res.set('Cache-Control', 'no-store');
  try {
    const checkCalorieBudget = req.get('X-Check-Calorie-Budget') === '1';
    res.json(await createInteractivePlan(req.body, callPolza, undefined, checkCalorieBudget));
  } catch (error) {
    next(error);
  } finally {
    active--;
  }
});
// Delay probe is explicitly opt-in for the tunnel smoke test, disabled by default.
if (process.env.DEMO_DELAY_PROBE === '1')
  app.get('/api/probe', async (req, res) => {
    const delay = Math.min(45000, Math.max(0, Number(req.query.ms) || 0));
    await new Promise((resolve) => setTimeout(resolve, delay));
    res.json({ ok: true, delay });
  });
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Метод API не найден.' });
});
const client = path.resolve('dist/client');
app.use(express.static(client, { index: false, maxAge: '1h', dotfiles: 'deny' }));
app.get('/{*splat}', (_req, res) =>
  res.sendFile(path.join(client, 'index.html'), { headers: { 'Cache-Control': 'no-cache' } })
);
app.use(
  (error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (error instanceof CalorieBudgetWarning) {
      res.status(error.status).json({
        error: error.message,
        code: error.code,
        estimatedDailyKcal: error.estimatedDailyKcal,
      });
      return;
    }
    if (error instanceof PlanningError) {
      res.status(error.status).json({ error: error.message, code: error.code });
      return;
    }
    if (error instanceof SyntaxError) {
      res.status(400).json({ error: 'Некорректный JSON запроса.', code: 'INVALID_JSON' });
      return;
    }
    if (
      typeof error === 'object' &&
      error &&
      'type' in error &&
      error.type === 'entity.too.large'
    ) {
      res.status(413).json({ error: 'Слишком большой запрос.' });
      return;
    }
    res
      .status(500)
      .json({
        error: 'Сервер не смог обработать запрос. Повторите попытку.',
        code: 'SERVER_ERROR',
      });
  }
);
const defaultPort = process.platform === 'win32' ? demoPorts.windows : demoPorts.default;
const port = Number(process.env.PORT || defaultPort);
const server = app.listen(port, '127.0.0.1', (error?: Error) => {
  if (error) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }
  console.log(`Ozon Fresh demo: http://127.0.0.1:${port}`);
});
server.requestTimeout = 100_000;
function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
