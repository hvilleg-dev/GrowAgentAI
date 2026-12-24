import express, { Express, Request, Response } from 'express';
import * as Sentry from '@sentry/node';
import cors from 'cors';
import { allowedCorsOrigins } from '@/config/cors';
import helmet from 'helmet';
import { ProviderRouter } from '@/services/ProviderRouter';
import { CrisisDetector } from '@/services/CrisisDetector';
import { createChatRoutes } from '@/routes/chat.routes';
import { createSessionRoutes } from '@/routes/session.routes';
import { createAuthRoutes } from '@/routes/auth.routes';
import { createGoalRoutes } from '@/routes/goal.routes';
import { createFeedbackRoutes } from '@/routes/feedback.routes';
import {
  createCommitmentRoutes,
  createMilestoneRoutes,
  createCheckInRoutes,
  createInsightRoutes,
  createSnapshotRoutes,
  createAnalyticsRoutes
} from '@/routes/progress.routes';
import { AppError } from '@/errors/AppError';
import { authMiddleware } from '@/middleware/auth.middleware';
import { ApiRateLimits, createApiRateLimiters, parseApiRateLimits } from '@/middleware/apiRateLimit';
import logger from '@/utils/logger';
import type { BudgetService } from '@/services/cost/BudgetService';
import { SessionCloseAnalysis, closeAnalysisEnabled } from '@/services/coaching/closeAnalysis';
import { SessionCloseAnalyzer } from '@/services/coaching/SessionCloseAnalyzer';
import type { KnowledgeRetriever } from '@/utils/knowledgeSearch';

export interface AppDependencies {
  providerRouter: ProviderRouter;
  crisisDetector: CrisisDetector;
  /** Only reported by the health endpoints; the caller decides where to listen. */
  port?: number;
  /** Request budgets. Anything not given comes from the environment, then from the defaults. */
  rateLimits?: Partial<ApiRateLimits>;
  /** Monthly AI budget. Without one, the chat builds its own from the environment. */
  budget?: BudgetService;
  /** Corpus retrieval for the chat. Without one, the chat builds its own from the environment. */
  knowledge?: KnowledgeRetriever;
}

/**
 * Builds the Express application without listening and without touching the
 * database connection or any environment bootstrapping. `app.ts` is the
 * production entrypoint; tests build the app with stub dependencies.
 *
 * The database must already be initialized by the caller: route factories
 * resolve repositories from `AppDataSource` when they are created.
 */
/**
 * TRUST_PROXY accepts what Express accepts: a hop count ("1"), "true"/"false", or a
 * subnet name/list ("loopback", "10.0.0.0/8"). Default "loopback": production runs
 * behind Caddy on the same host, so the real client IP comes from X-Forwarded-For.
 * Without this every request would look like it came from 127.0.0.1 and the
 * per-IP rate limits would be shared by all users.
 */
export function parseTrustProxy(value: string | undefined): boolean | number | string {
  const raw = (value ?? 'loopback').trim();
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (/^\d+$/.test(raw)) return Number(raw);
  return raw;
}

/** Proposals from closed sessions: only when TURN_ANALYSIS_MODE=close and a classifier model is configured. */
function buildCloseAnalysis(providerRouter: ProviderRouter, budget?: BudgetService): SessionCloseAnalysis | undefined {
  if (!closeAnalysisEnabled()) return undefined;
  if (!providerRouter.hasClassifier()) {
    logger.warn('session_close_analysis_disabled', { reason: 'no_classifier_model' });
    return undefined;
  }
  try {
    return new SessionCloseAnalysis(new SessionCloseAnalyzer(providerRouter), budget);
  } catch (error) {
    logger.error('session_close_analysis_disabled', { reason: (error as Error)?.name });
    return undefined;
  }
}

export function createApp({ providerRouter, crisisDetector, port, rateLimits, budget, knowledge }: AppDependencies): Express {
  const app: Express = express();
  const limiters = createApiRateLimiters(parseApiRateLimits(process.env, rateLimits));
  app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));

  // Middleware
  app.use(Sentry.Handlers.requestHandler());
  app.use(helmet());
  app.use(
    cors({
      origin: function (origin, callback) {
        const allowedOrigins = allowedCorsOrigins();

        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
        } else {
          callback(new Error('Not allowed by CORS'));
        }
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Device-Id']
    })
  );
  // Budget per client address for the whole API, checked before the body is read.
  app.use('/api', limiters.ip);
  app.use(express.json());

  // Health Check Endpoints (must be before error handlers)
  const healthHandler = (_req: Request, res: Response) => {
    res.status(200).json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      version: '2.0.0',
      port
    });
  };
  app.get('/health', healthHandler);
  app.get('/api/health', healthHandler);

  // API Info Endpoint
  app.get('/api', (_req: Request, res: Response) => {
    res.status(200).json({
      message: 'GrowAgentAI Backend v2.0.0',
      status: 'ready',
      endpoints: {
        health: 'GET /health',
        chat: 'POST /api/chat',
        sessions: 'POST /api/sessions',
        providers: providerRouter?.getAvailableProviders?.() || []
      }
    });
  });

  // Mount routes BEFORE error handlers
  app.use('/api/auth', createAuthRoutes());
  // Authenticated areas: one budget per verified user. Every route still checks the token itself.
  // Sending a chat message calls the model, so it also has its own, tighter budgets.
  app.use('/api/chat', authMiddleware, limiters.user);
  app.post('/api/chat', limiters.chatPerMinute, limiters.chatPerDay);
  app.use('/api/chat', createChatRoutes(providerRouter, crisisDetector, budget, knowledge));
  app.use('/api/sessions', authMiddleware, limiters.user, createSessionRoutes(buildCloseAnalysis(providerRouter, budget)));
  app.use('/api/goals', authMiddleware, limiters.user, createGoalRoutes());
  app.use('/api/feedback', authMiddleware, limiters.user, createFeedbackRoutes());
  // Progress Engine (F3.1).
  app.use('/api/commitments', authMiddleware, limiters.user, createCommitmentRoutes());
  app.use('/api/milestones', authMiddleware, limiters.user, createMilestoneRoutes());
  app.use('/api/check-ins', authMiddleware, limiters.user, createCheckInRoutes());
  app.use('/api/insights', authMiddleware, limiters.user, createInsightRoutes());
  app.use('/api/progress-snapshots', authMiddleware, limiters.user, createSnapshotRoutes());
  app.use('/api/analytics', authMiddleware, limiters.user, createAnalyticsRoutes());

  // Sentry error handler (before custom error handler)
  app.use(Sentry.Handlers.errorHandler());

  // Error Handler (after routes so it catches errors from routes)
  app.use((err: any, _req: Request, res: Response, _next: Function) => {
    // Client errors raised by Express itself (e.g. malformed JSON) are 4xx, not 500.
    const status = typeof err?.status === 'number' ? err.status : err?.statusCode;
    if (!(err instanceof AppError) && typeof status === 'number' && status >= 400 && status < 500) {
      res.status(status).json({
        error: err.type === 'entity.parse.failed' ? 'Invalid JSON body' : 'Bad request',
        code: 'BAD_REQUEST'
      });
      return;
    }

    logger.error('Error:', err);

    if (err instanceof AppError) {
      res.status(err.statusCode).json({
        error: err.message,
        code: err.code
      });
    } else {
      res.status(500).json({
        error: 'Internal server error',
        code: 'INTERNAL_ERROR'
      });
    }
  });

  // 404 Handler (last so it catches anything not matched by routes)
  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not found' });
  });

  return app;
}
