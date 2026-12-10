import { Router } from 'express';
import { ChatController } from '@/controllers/ChatController';
import { ProviderRouter } from '@/services/ProviderRouter';
import { CrisisDetector } from '@/services/CrisisDetector';
import type { BudgetService } from '@/services/cost/BudgetService';
import type { KnowledgeRetriever } from '@/utils/knowledgeSearch';
import { authMiddleware } from '@/middleware/auth.middleware';

export function createChatRoutes(
  router: ProviderRouter,
  crisisDetector: CrisisDetector,
  budget?: BudgetService,
  knowledge?: KnowledgeRetriever
): Router {
  const chatRouter = Router();
  const chatController = new ChatController(router, crisisDetector, budget, knowledge);

  chatRouter.post('/', authMiddleware, (req, res, next) =>
    chatController.chat(req, res, next)
  );

  chatRouter.get('/:sessionId', authMiddleware, (req, res, next) =>
    chatController.getHistory(req, res, next)
  );

  return chatRouter;
}
