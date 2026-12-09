import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import logger from '@/utils/logger';

export interface AuthRequest extends Request {
  userId?: string;
  user?: {
    id: string;
    email: string;
  };
}

const MIN_SECRET_LENGTH = 32;
const DEV_FALLBACK_SECRET = 'dev-secret-key-change-in-production';
const TWO_FACTOR_PURPOSE = '2fa';
const TWO_FACTOR_TOKEN_TTL = '5m';

/**
 * Refuses to run in production without a real signing secret. The development
 * fallback is public (it is in this repository), so a production server using it
 * would accept forged tokens. Called at startup and on every signing/verification.
 */
export function assertAuthConfig(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV !== 'production') return;
  const secret = env.JWT_SECRET;
  if (!secret || secret === DEV_FALLBACK_SECRET || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`JWT_SECRET must be set to a random value of at least ${MIN_SECRET_LENGTH} characters in production`);
  }
}

function jwtSecret(): string {
  assertAuthConfig();
  return process.env.JWT_SECRET || DEV_FALLBACK_SECRET;
}

interface TokenPayload {
  userId: string;
  email: string;
  /** Present only on single-purpose tokens (e.g. the 2FA login step). Never on session tokens. */
  purpose?: string;
}

/** Session (access) token, valid for 24 hours. */
export function generateToken(userId: string, email: string): string {
  return jwt.sign(
    { userId, email },
    jwtSecret(),
    { expiresIn: '24h' }
  );
}

/**
 * Short-lived token handed out after the password step when 2FA is enabled.
 * It only authorises the second factor (verifyTwoFactorToken); verifyToken()
 * rejects it, so it can never be used as a session.
 */
export function generateTwoFactorToken(userId: string, email: string): string {
  return jwt.sign(
    { userId, email, purpose: TWO_FACTOR_PURPOSE },
    jwtSecret(),
    { expiresIn: TWO_FACTOR_TOKEN_TTL }
  );
}

/** Verifies a session token. Single-purpose tokens (such as the 2FA token) are rejected. */
export function verifyToken(token: string): { userId: string; email: string } {
  try {
    const decoded = jwt.verify(token, jwtSecret()) as TokenPayload;
    if (decoded.purpose) {
      throw new jwt.JsonWebTokenError('Token cannot be used as a session token');
    }
    return { userId: decoded.userId, email: decoded.email };
  } catch (error) {
    logger.error('Token verification failed:', error);
    throw error;
  }
}

/** Verifies the token issued for the second-factor step. Session tokens are rejected. */
export function verifyTwoFactorToken(token: string): { userId: string; email: string } {
  const decoded = jwt.verify(token, jwtSecret()) as TokenPayload;
  if (decoded.purpose !== TWO_FACTOR_PURPOSE) {
    throw new jwt.JsonWebTokenError('Not a two-factor token');
  }
  return { userId: decoded.userId, email: decoded.email };
}

export function authMiddleware(req: AuthRequest, res: Response, next: NextFunction): void {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader) {
      res.status(401).json({
        error: 'Missing authorization header',
        code: 'MISSING_AUTH'
      });
      return;
    }

    const parts = authHeader.split(' ');
    if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer') {
      res.status(401).json({
        error: 'Invalid authorization header format. Expected: Bearer <token>',
        code: 'INVALID_AUTH_FORMAT'
      });
      return;
    }

    const token = parts[1];

    try {
      const decoded = verifyToken(token);
      req.userId = decoded.userId;
      req.user = {
        id: decoded.userId,
        email: decoded.email
      };
      next();
    } catch (error) {
      if (error instanceof jwt.TokenExpiredError) {
        res.status(401).json({
          error: 'Token expired',
          code: 'TOKEN_EXPIRED'
        });
      } else if (error instanceof jwt.JsonWebTokenError) {
        res.status(401).json({
          error: 'Invalid token',
          code: 'INVALID_TOKEN'
        });
      } else {
        throw error;
      }
    }
  } catch (error) {
    logger.error('Auth middleware error:', error);
    res.status(500).json({
      error: 'Authentication error',
      code: 'AUTH_ERROR'
    });
  }
}

export function optionalAuthMiddleware(req: AuthRequest, _res: Response, next: NextFunction): void {
  try {
    const authHeader = req.headers.authorization;

    if (authHeader) {
      const parts = authHeader.split(' ');
      if (parts.length === 2 && parts[0].toLowerCase() === 'bearer') {
        const token = parts[1];
        try {
          const decoded = verifyToken(token);
          req.userId = decoded.userId;
          req.user = {
            id: decoded.userId,
            email: decoded.email
          };
        } catch (error) {
          logger.warn('Optional auth token verification failed, continuing without auth');
        }
      }
    }
    next();
  } catch (error) {
    logger.error('Optional auth middleware error:', error);
    next();
  }
}
