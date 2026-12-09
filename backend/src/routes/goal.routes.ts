import { Router, Request, Response, NextFunction } from 'express';
import { GoalController } from '@/controllers/GoalController';
import { authMiddleware, AuthRequest } from '@/middleware/auth.middleware';

export function createGoalRoutes(): Router {
  const goalRouter = Router();
  const goalController = new GoalController();

  // Transitional: web clients released before F1.2 list their goals with GET /api/goals/<their own user id>.
  // That path now means "one goal", so when the id is the caller's own user id, answer with the list as before.
  // A user id and a goal id never collide. Remove once no web client older than F1.2 is still in use.
  const legacyListByUserId = (req: Request, res: Response, next: NextFunction): void => {
    const userId = (req as AuthRequest).userId;
    if (userId && req.params.goalId.toLowerCase() === userId.toLowerCase()) {
      void goalController.list(req, res, next);
      return;
    }
    next();
  };

  goalRouter.post('/', authMiddleware, (req, res, next) =>
    goalController.create(req, res, next)
  );

  // The caller's goals: the user comes from the token.
  goalRouter.get('/', authMiddleware, (req, res, next) =>
    goalController.list(req, res, next)
  );

  // Same list, addressed by user id; the id must be the caller's own (otherwise 403).
  goalRouter.get('/usuario/:usuarioId', authMiddleware, (req, res, next) =>
    goalController.list(req, res, next)
  );

  goalRouter.get('/:goalId', authMiddleware, legacyListByUserId, (req, res, next) =>
    goalController.getById(req, res, next)
  );

  goalRouter.put('/:goalId', authMiddleware, (req, res, next) =>
    goalController.update(req, res, next)
  );

  goalRouter.delete('/:goalId', authMiddleware, (req, res, next) =>
    goalController.delete(req, res, next)
  );

  return goalRouter;
}
