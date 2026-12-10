import Joi from 'joi';
import { ValidationError } from '@/errors/AppError';
import { GOAL_STATUSES } from '@/database/entities/Goal';

/** Longest chat message accepted, in characters. Every message is sent to the model. */
export const MAX_CHAT_MESSAGE_LENGTH = 5000;

export const schemas = {
  createSession: Joi.object({
    // Optional: the owner is always the token's user. If sent, it must match (checked by resolveUserId).
    usuarioId: Joi.string().uuid().optional(),
    objetivo: Joi.string().min(1).max(500).optional(),
    goalId: Joi.string().uuid().optional(),
    tema: Joi.string().optional(),
    deviceId: Joi.string().optional()
  }),

  chat: Joi.object({
    sessionId: Joi.string().uuid().required(),
    userId: Joi.string().uuid().required(),
    message: Joi.string().min(1).max(MAX_CHAT_MESSAGE_LENGTH).required()
  }),

  // Fields the update route reads. Everything is optional; unknown keys are tolerated and ignored
  // (the controller copies only these fields), so a client that sends the whole goal back keeps working.
  updateGoal: Joi.object({
    description: Joi.string().allow(''),
    goal: Joi.string().allow(''),
    reality: Joi.string().allow(''),
    will: Joi.string().allow(''),
    options: Joi.alternatives().try(Joi.array().items(Joi.string().allow('')), Joi.string().allow('')),
    status: Joi.string().valid(...GOAL_STATUSES)
  }).unknown(true),

  sendMessage: Joi.object({
    sesionId: Joi.string().uuid().required(),
    contenido: Joi.string().min(1).max(5000).required(),
    rol: Joi.string().valid('usuario', 'coach').required()
  }),

  createUser: Joi.object({
    nombre: Joi.string().min(2).max(100).required(),
    email: Joi.string().email().required(),
    password: Joi.string().min(8).required(),
    idioma: Joi.string().length(2).default('es')
  }),

  loginUser: Joi.object({
    email: Joi.string().email().required(),
    password: Joi.string().required()
  }),

  detectionQuery: Joi.object({
    texto: Joi.string().min(1).max(10000).required(),
    contexto: Joi.string().max(1000)
  })
};

export async function validateData<T>(
  data: unknown,
  schema: Joi.ObjectSchema
): Promise<T> {
  try {
    const validated = await schema.validateAsync(data, {
      abortEarly: false,
      stripUnknown: false
    });
    return validated as T;
  } catch (error) {
    if (error instanceof Joi.ValidationError) {
      const details = error.details.map(d => `${d.path.join('.')}: ${d.message}`);
      throw new ValidationError(details.join(', '));
    }
    throw error;
  }
}

export function validateEmail(email: string): boolean {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email);
}

export function validateUUID(uuid: string): boolean {
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return uuidRegex.test(uuid);
}

const countrySchema = Joi.string().trim().pattern(/^[A-Za-z]{2}$/).allow('', null);

/**
 * The optional country of a user (ISO 3166-1 alpha-2). Missing, null or empty means "not given" and clears
 * the stored value; anything else must be two letters and is stored in upper case.
 */
export function parseCountry(value: unknown): { valid: true; country: string | null } | { valid: false } {
  if (value === undefined || value === null) return { valid: true, country: null };
  const { error, value: parsed } = countrySchema.validate(value);
  if (error) return { valid: false };
  return { valid: true, country: parsed ? String(parsed).toUpperCase() : null };
}
