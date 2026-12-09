import { Request, Response, NextFunction } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { AppDataSource } from '@/database/db';
import { Goal, Usuario } from '@/database/entities';
import { NotFoundError } from '@/errors/AppError';
import { resolveUserId, findOwnedGoal } from '@/utils/ownership';
import { validateData, schemas } from '@/utils/validators';

export class GoalController {
  async create(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { usuarioId: claimedUserId, description, goal, reality, options, will } = req.body;

      // Keep goal creation lightweight: reality/options/action are explored with the coach.
      if (!description || !goal) {
        res.status(400).json({ error: 'Missing required fields: description, goal' });
        return;
      }

      // The goal always belongs to the token's user; a usuarioId in the body is accepted only if it matches.
      const usuarioId = resolveUserId(req, claimedUserId);

      const usuarioRepo = AppDataSource.getRepository(Usuario);
      const usuario = await usuarioRepo.findOne({ where: { id: usuarioId } });

      if (!usuario) {
        throw new NotFoundError('Usuario');
      }

      const goalRepo = AppDataSource.getRepository(Goal);
      const newGoal = new Goal();
      newGoal.id = uuidv4();
      newGoal.usuarioId = usuarioId;
      newGoal.description = description;
      newGoal.goal = goal;
      newGoal.reality = (reality && String(reality).trim()) ? String(reality).trim() : '';

      // OPTIONAL fields - empty if not provided
      if (Array.isArray(options) && options.length > 0) {
        newGoal.options = options.filter((o: any) => o && String(o).trim());
      } else {
        newGoal.options = [];
      }

      newGoal.will = (will && String(will).trim()) ? String(will).trim() : '';
      newGoal.status = 'not_started';

      const saved = await goalRepo.save(newGoal);
      res.status(201).json(saved);
    } catch (error) {
      next(error);
    }
  }

  async list(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      // Only the caller's own goals: the id in the URL must be the token's user.
      const usuarioId = resolveUserId(req, req.params.usuarioId);

      const goalRepo = AppDataSource.getRepository(Goal);
      const goals = await goalRepo.find({
        where: { usuarioId },
        order: { criadoEn: 'DESC' }
      });

      res.json(goals);
    } catch (error) {
      next(error);
    }
  }

  async getById(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const goal = await findOwnedGoal(req.params.goalId, resolveUserId(req));

      res.json(goal);
    } catch (error) {
      next(error);
    }
  }

  async update(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const { description, goal, reality, options, will, status } = await validateData<Record<string, any>>(req.body, schemas.updateGoal);

      const goalRepo = AppDataSource.getRepository(Goal);
      const existingGoal = await findOwnedGoal(req.params.goalId, resolveUserId(req));

      if (description) existingGoal.description = description;
      if (goal) existingGoal.goal = goal;
      if (reality) existingGoal.reality = reality;
      if (options) existingGoal.options = Array.isArray(options) ? options : [options];
      if (will) existingGoal.will = will;
      if (status) existingGoal.status = status;

      const updated = await goalRepo.save(existingGoal);
      res.json(updated);
    } catch (error) {
      next(error);
    }
  }

  async delete(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const goalRepo = AppDataSource.getRepository(Goal);
      const goal = await findOwnedGoal(req.params.goalId, resolveUserId(req));

      await goalRepo.remove(goal);
      res.json({ message: 'Goal deleted' });
    } catch (error) {
      next(error);
    }
  }
}
