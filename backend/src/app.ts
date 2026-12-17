// CRITICAL: Load environment variables FIRST before any other imports
import dotenv from 'dotenv';
dotenv.config();

// Initialize Sentry before importing anything else that might throw errors
import * as Sentry from '@sentry/node';
if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV || 'development',
    tracesSampleRate: 1.0,
  });
}

import { initializeDatabase } from '@/database/db';
import { ProviderRouter } from '@/services/ProviderRouter';
import { CrisisDetector } from '@/services/CrisisDetector';
import { createCrisisDetector } from '@/services/crisis/factory';
import { buildClassifierConfig, buildProviderConfigs } from '@/config/providers';
import { createApp } from '@/createApp';
import { BudgetService } from '@/services/cost/BudgetService';
import { persistClassifierUsage } from '@/services/cost/persistClassifierUsage';
import { assertAuthConfig } from '@/middleware/auth.middleware';
import logger from '@/utils/logger';

const PORT = Number(process.env.PORT) || 3000;

// Production entrypoint. The Express application itself lives in createApp()
// so that tests can build it without listening or reading the real environment.
async function start() {
  try {
    let providerRouter: ProviderRouter;
    let crisisDetector: CrisisDetector;

    try {
      // Refuse to start in production without a strong JWT_SECRET (see auth.middleware.ts).
      assertAuthConfig();
      await initializeDatabase();

      // (The former `crisis: {enableRegex, enableAI, ...}` router option was never read.)
      providerRouter = new ProviderRouter({
        providers: buildProviderConfigs(),
        classifier: buildClassifierConfig() ?? undefined
      });
      // Also validates the safety files (help resources, predefined replies, classifier prompt).
      crisisDetector = createCrisisDetector(providerRouter);

      logger.info('✅ Services initialized');
    } catch (error) {
      logger.error('Failed to initialize services:', error);
      throw error;
    }

    // Monthly AI budget: fed with the usage of every call, including the safety classifier's.
    const budget = new BudgetService();
    providerRouter.onUsage(event => {
      budget.record(event);
      void persistClassifierUsage(event);
    });
    const app = createApp({ providerRouter, crisisDetector, port: PORT, budget });

    // Run HTTP only - Caddy reverse proxy handles HTTPS
    const server = app.listen(PORT, 'localhost', () => {
      console.log(`✅ GrowAgentAI Backend running on http://localhost:${PORT}`);
      console.log(`📍 Health check: http://localhost:${PORT}/health`);
      console.log(`📍 Caddy proxy forwards HTTPS from growagentai.solucionesvirtuales.net`);
    });

    return server;
  } catch (error) {
    logger.error('Failed to start server:', error);
    process.exit(1);
  }
}

start();
