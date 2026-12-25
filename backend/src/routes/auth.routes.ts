import { Router, Request, Response, NextFunction } from 'express';
import { v4 as uuidv4 } from 'uuid';
import jwt from 'jsonwebtoken';
import * as speakeasy from 'speakeasy';
import * as qrcode from 'qrcode';
import { AppDataSource } from '@/database/db';
import { Usuario } from '@/database/entities';
import logger from '@/utils/logger';
import {
  generateToken,
  generateTwoFactorToken,
  verifyTwoFactorToken,
  authMiddleware,
  AuthRequest,
  TwoFactorTokenClaims
} from '@/middleware/auth.middleware';
import { consumeTwoFactorToken } from '@/utils/twoFactorTokenStore';
import { exportAccountData, deleteAccount } from '@/utils/accountData';
import { clearMemory, listMemory, memoryActive, memoryAvailable } from '@/services/coaching/sessionMemory';
import { createRateLimiter, clientIp } from '@/middleware/rateLimit';
import { parseCountry } from '@/utils/validators';
import { checkAge, isParentalConsentGiven, parseAge, MIN_AGE } from '@/config/ageGate';
import { hashPassword, verifyPassword, burnPasswordCheck, MAX_PASSWORD_LENGTH } from '@/utils/password';

const FIFTEEN_MINUTES = 15 * 60 * 1000;

/**
 * The authenticated user's id, taken ONLY from the verified JWT. A `userId` sent in the
 * body is still accepted for backward compatibility with older clients, but if it names
 * someone else the request is refused. Returns null after answering 403.
 */
function ownUserId(req: Request, res: Response, claimed?: unknown): string | null {
  const authenticated = (req as AuthRequest).userId as string;
  if (claimed !== undefined && claimed !== null && claimed !== '' && String(claimed) !== authenticated) {
    res.status(403).json({ error: 'Forbidden', code: 'FORBIDDEN' });
    return null;
  }
  return authenticated;
}

function isPasswordInput(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= MAX_PASSWORD_LENGTH;
}

/** Request that has passed the second-factor token check (login step of /verify-2fa). */
type TwoFactorRequest = AuthRequest & { twoFactorToken?: TwoFactorTokenClaims };

/** True when `code` is the current TOTP code for the base32 `secret` (±2 time steps of tolerance). */
function isValidTotp(secret: string, code: string): boolean {
  return speakeasy.totp.verify({
    secret,
    encoding: 'base32',
    token: code,
    window: 2 // Allow 2 time windows (±30 seconds)
  });
}

function bearerToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (!header) return undefined;
  const [scheme, token] = header.split(' ');
  return scheme?.toLowerCase() === 'bearer' ? token : undefined;
}

export function createAuthRoutes(): Router {
  const router = Router();
  const usuarioRepo = AppDataSource.getRepository(Usuario);

  // Attempt limits. Failed attempts consume the budget; successful ones give it back.
  // Keys pair the client IP with the targeted account so nobody can lock a victim out
  // of their own account from another address.
  const loginPerAccount = createRateLimiter({
    name: 'login-account',
    windowMs: FIFTEEN_MINUTES,
    max: 10,
    key: req => `${clientIp(req)}|${String(req.body?.email ?? '').toLowerCase().trim()}`
  });
  const loginPerIp = createRateLimiter({
    name: 'login-ip',
    windowMs: FIFTEEN_MINUTES,
    max: 60,
    key: req => clientIp(req)
  });
  const registerPerIp = createRateLimiter({
    name: 'register-ip',
    windowMs: 60 * 60 * 1000,
    max: 20,
    countSuccessful: true,
    key: req => clientIp(req)
  });
  const changePasswordPerUser = createRateLimiter({
    name: 'change-password',
    windowMs: FIFTEEN_MINUTES,
    max: 5,
    key: req => `${clientIp(req)}|${(req as AuthRequest).userId}`
  });
  const verifyTwoFactorPerUser = createRateLimiter({
    name: 'verify-2fa',
    windowMs: FIFTEEN_MINUTES,
    max: 10,
    key: req => `${clientIp(req)}|${(req as AuthRequest).userId}`
  });
  // Disabling 2FA re-checks the password and a TOTP code, so wrong guesses are limited too.
  const disableTwoFactorPerUser = createRateLimiter({
    name: 'disable-2fa',
    windowMs: FIFTEEN_MINUTES,
    max: 5,
    key: req => `${clientIp(req)}|${(req as AuthRequest).userId}`
  });

  // Register
  router.post('/register', registerPerIp, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { nombre, name, email, password, edad, genero, pais, parentalConsent } = req.body;
      const fullName = nombre || name;

      if (!fullName || typeof email !== 'string' || !email.trim() || !isPasswordInput(password)) {
        res.status(400).json({
          error: 'Missing required fields: name, email, password'
        });
        return;
      }

      // Optional country (used to pick help resources); only its format is checked.
      const country = parseCountry(pais);
      if (!country.valid) {
        res.status(400).json({ error: 'Invalid field: pais' });
        return;
      }

      // Normalize email and password
      const normalizedEmail = email.toLowerCase().trim();
      const normalizedPassword = password.trim();

      // Minimum age and, for 16 and 17, the parents' authorization. Checked before the email lookup and before saving anything.
      const ageCheck = checkAge(edad);
      if ('code' in ageCheck) {
        res.status(400).json({ error: ageCheck.code === 'AGE_BELOW_MINIMUM' ? `Minimum age is ${MIN_AGE}` : 'Invalid field: edad', code: ageCheck.code });
        return;
      }
      if (ageCheck.needsParentalConsent && !isParentalConsentGiven(parentalConsent)) {
        res.status(400).json({ error: 'Parental authorization is required', code: 'PARENTAL_CONSENT_REQUIRED' });
        return;
      }

      const existingUser = await usuarioRepo
        .createQueryBuilder('usuario')
        .where('LOWER(usuario.email) = :email', { email: normalizedEmail })
        .getOne();
      if (existingUser) {
        res.status(409).json({
          error: 'Email already exists'
        });
        return;
      }

      const usuario = new Usuario();
      usuario.id = uuidv4();
      usuario.nombre = fullName;
      usuario.email = normalizedEmail;
      usuario.passwordHash = await hashPassword(normalizedPassword);
      usuario.edad = ageCheck.age;
      usuario.consentimientoParentalEn = ageCheck.needsParentalConsent ? new Date() : null;
      usuario.genero = genero || undefined;
      usuario.idioma = 'es';
      usuario.pais = country.country;
      usuario.activo = true;

      await usuarioRepo.save(usuario);

      const token = generateToken(usuario.id, usuario.email);
      res.status(201).json({
        token,
        user: {
          id: usuario.id,
          name: usuario.nombre,
          email: usuario.email,
          edad: usuario.edad,
          genero: usuario.genero,
          pais: usuario.pais ?? null
        }
      });
    } catch (error) {
      logger.error('Registration error:', error);
      next(error);
    }
  });

  // Login
  router.post('/login', loginPerIp, loginPerAccount, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { email, password } = req.body;

      if (typeof email !== 'string' || !email.trim() || !isPasswordInput(password)) {
        res.status(400).json({
          error: 'Missing required fields: email, password'
        });
        return;
      }

      // Trim and lowercase email for case-insensitive search
      const normalizedEmail = email.toLowerCase().trim();
      const usuario = await usuarioRepo
        .createQueryBuilder('usuario')
        .where('LOWER(usuario.email) = :email', { email: normalizedEmail })
        .getOne();

      // Trim password for comparison (in case of accidental spaces)
      const normalizedPassword = password.trim();

      if (!usuario) {
        // Spend the same time as a real check so response time does not reveal registered emails.
        await burnPasswordCheck(normalizedPassword);
        res.status(401).json({
          error: 'Invalid credentials'
        });
        return;
      }

      const check = await verifyPassword(normalizedPassword, usuario.passwordHash);
      if (!check.valid) {
        res.status(401).json({
          error: 'Invalid credentials'
        });
        return;
      }

      // Transparently upgrade legacy plain-text (or weaker-parameter) credentials.
      if (check.needsRehash) {
        usuario.passwordHash = await hashPassword(normalizedPassword);
        await usuarioRepo.save(usuario);
      }

      // Check if 2FA is enabled
      if (usuario.twoFactorEnabled) {
        // Short-lived token that is only good for the second-factor step, never as a session.
        const tempToken = generateTwoFactorToken(usuario.id, usuario.email);
        res.status(200).json({
          message: 'Login requires 2FA verification',
          requires2FA: true,
          tempToken,
          user: {
            id: usuario.id,
            name: usuario.nombre,
            email: usuario.email,
            edad: usuario.edad,
            genero: usuario.genero,
            pais: usuario.pais ?? null
          }
        });
        return;
      }

      const token = generateToken(usuario.id, usuario.email);
      res.status(200).json({
        message: 'Login successful',
        requires2FA: false,
        user: {
          id: usuario.id,
          name: usuario.nombre,
          email: usuario.email,
          edad: usuario.edad,
          genero: usuario.genero,
          pais: usuario.pais ?? null
        },
        token
      });
    } catch (error) {
      logger.error('Login error:', error);
      next(error);
    }
  });

  // Change password (authenticated; identity comes from the token)
  router.post('/change-password', authMiddleware, changePasswordPerUser, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { userId: claimedUserId, currentPassword, newPassword } = req.body;
      const userId = ownUserId(req, res, claimedUserId);
      if (!userId) return;

      if (!isPasswordInput(currentPassword) || !isPasswordInput(newPassword)) {
        res.status(400).json({ error: 'Missing required fields: currentPassword, newPassword' });
        return;
      }

      const usuario = await usuarioRepo.findOne({ where: { id: userId } });
      if (!usuario) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      const check = await verifyPassword(currentPassword.trim(), usuario.passwordHash);
      if (!check.valid) {
        res.status(401).json({ error: 'Current password is incorrect' });
        return;
      }

      usuario.passwordHash = await hashPassword(newPassword.trim());
      await usuarioRepo.save(usuario);

      res.status(200).json({ message: 'Password changed successfully' });
    } catch (error) {
      logger.error('Change password error:', error);
      next(error);
    }
  });

  // Update language
  router.put('/language', authMiddleware, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { userId: claimedUserId, language } = req.body;
      const userId = ownUserId(req, res, claimedUserId);
      if (!userId) return;

      if (typeof language !== 'string' || !/^[a-z]{2}$/.test(language)) {
        res.status(400).json({ error: 'Missing or invalid field: language' });
        return;
      }

      const usuario = await usuarioRepo.findOne({ where: { id: userId } });
      if (!usuario) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      usuario.idioma = language;
      await usuarioRepo.save(usuario);

      res.status(200).json({ message: 'Language updated', language });
    } catch (error) {
      logger.error('Update language error:', error);
      next(error);
    }
  });

  // Update theme
  router.put('/theme', authMiddleware, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { userId: claimedUserId, theme } = req.body;
      const userId = ownUserId(req, res, claimedUserId);
      if (!userId) return;

      if (typeof theme !== 'string' || !/^[a-z]{1,10}$/.test(theme)) {
        res.status(400).json({ error: 'Missing or invalid field: theme' });
        return;
      }

      const usuario = await usuarioRepo.findOne({ where: { id: userId } });
      if (!usuario) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      usuario.tema = theme;
      await usuarioRepo.save(usuario);

      res.status(200).json({ message: 'Theme updated', theme });
    } catch (error) {
      logger.error('Update theme error:', error);
      next(error);
    }
  });

  // Update profile (new endpoint for coaching profile data)
  router.put('/profile', authMiddleware, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { userId: claimedUserId, edad, genero, ocupacion, estiloCoaching, pais, parentalConsent } = req.body;
      const userId = ownUserId(req, res, claimedUserId);
      if (!userId) return;

      // Optional country (used to pick help resources). Checked before anything is changed.
      const country = pais !== undefined ? parseCountry(pais) : null;
      if (country && !country.valid) {
        res.status(400).json({ error: 'Invalid field: pais' });
        return;
      }

      const usuario = await usuarioRepo.findOne({ where: { id: userId } });
      if (!usuario) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      // The age is checked like at registration, but only when it changes: accounts made before the rule keep theirs.
      if (edad !== undefined && parseAge(edad) !== usuario.edad) {
        const ageCheck = checkAge(edad);
        if ('code' in ageCheck) {
          res.status(400).json({ error: ageCheck.code === 'AGE_BELOW_MINIMUM' ? `Minimum age is ${MIN_AGE}` : 'Invalid field: edad', code: ageCheck.code });
          return;
        }
        if (ageCheck.needsParentalConsent && !usuario.consentimientoParentalEn) {
          if (!isParentalConsentGiven(parentalConsent)) {
            res.status(400).json({ error: 'Parental authorization is required', code: 'PARENTAL_CONSENT_REQUIRED' });
            return;
          }
          usuario.consentimientoParentalEn = new Date();
        }
        usuario.edad = ageCheck.age;
      }
      if (genero !== undefined) usuario.genero = genero;
      if (ocupacion !== undefined) usuario.ocupacion = ocupacion;
      if (estiloCoaching !== undefined) usuario.estiloCoaching = estiloCoaching;
      if (country && country.valid) usuario.pais = country.country;

      await usuarioRepo.save(usuario);

      res.status(200).json({
        message: 'Profile updated',
        user: {
          id: usuario.id,
          nombre: usuario.nombre,
          email: usuario.email,
          edad: usuario.edad,
          genero: usuario.genero,
          ocupacion: usuario.ocupacion,
          estiloCoaching: usuario.estiloCoaching,
          pais: usuario.pais ?? null,
          idioma: usuario.idioma,
          tema: usuario.tema
        }
      });
    } catch (error) {
      logger.error('Update profile error:', error);
      next(error);
    }
  });

  // Enable 2FA: starts setup. Requires a session; the secret is only ever returned to its owner.
  router.post('/enable-2fa', authMiddleware, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const userId = ownUserId(req, res, req.body?.userId);
      if (!userId) return;

      const usuario = await usuarioRepo.findOne({ where: { id: userId } });
      if (!usuario) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      // Replacing the secret of an account that already uses 2FA would silently re-bind it.
      if (usuario.twoFactorEnabled) {
        res.status(409).json({ error: '2FA is already enabled. Disable it first.', code: 'TWO_FACTOR_ALREADY_ENABLED' });
        return;
      }

      // Generate a real TOTP secret
      const secret = speakeasy.generateSecret({
        name: `GrowAgentAI (${usuario.email})`,
        issuer: 'GrowAgentAI',
        length: 32
      });

      // Generate QR code as data URL
      const qrCodeUrl = await qrcode.toDataURL(secret.otpauth_url!);

      // Save secret but DON'T enable 2FA yet (enable after verification)
      usuario.twoFactorSecret = secret.base32;
      await usuarioRepo.save(usuario);

      res.status(200).json({
        message: '2FA secret generated. Scan QR code and enter code to enable.',
        qrCode: qrCodeUrl,
        secret: secret.base32,
        manualEntryKey: secret.base32
      });
    } catch (error) {
      logger.error('Enable 2FA error:', error);
      next(error);
    }
  });

  // Disable 2FA. Requires a session AND re-authentication: the current password and a valid
  // current TOTP code from the authenticator app.
  router.post('/disable-2fa', authMiddleware, disableTwoFactorPerUser, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { userId: claimedUserId, currentPassword, code } = req.body ?? {};
      const userId = ownUserId(req, res, claimedUserId);
      if (!userId) return;

      if (!isPasswordInput(currentPassword) || typeof code !== 'string' || !code.trim()) {
        res.status(400).json({
          error: 'Missing required fields: currentPassword, code',
          code: 'REAUTH_REQUIRED'
        });
        return;
      }

      const usuario = await usuarioRepo.findOne({ where: { id: userId } });
      if (!usuario) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      if (!usuario.twoFactorEnabled || !usuario.twoFactorSecret) {
        res.status(400).json({ error: '2FA is not enabled', code: 'TWO_FACTOR_NOT_ENABLED' });
        return;
      }

      const check = await verifyPassword(currentPassword.trim(), usuario.passwordHash);
      if (!check.valid) {
        res.status(401).json({ error: 'Current password is incorrect', code: 'INVALID_PASSWORD' });
        return;
      }

      if (!isValidTotp(usuario.twoFactorSecret, code.trim())) {
        res.status(401).json({ error: 'Invalid 2FA code', code: 'INVALID_2FA_CODE' });
        return;
      }

      usuario.twoFactorEnabled = false;
      usuario.twoFactorSecret = null;
      await usuarioRepo.save(usuario);

      res.status(200).json({ message: '2FA disabled' });
    } catch (error) {
      logger.error('Disable 2FA error:', error);
      next(error);
    }
  });

  // Memory between sessions: see what is kept, turn it on or off, erase it.
  router.get('/memory', authMiddleware, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const usuario = await usuarioRepo.findOne({ where: { id: (req as AuthRequest).userId as string } });
      if (!usuario) {
        res.status(404).json({ error: 'User not found' });
        return;
      }
      res.status(200).json({ enabled: memoryActive(usuario), available: memoryAvailable(usuario), items: await listMemory(usuario.id) });
    } catch (error) {
      logger.error('Get memory error:', error);
      next(error);
    }
  });

  router.put('/memory', authMiddleware, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const enabled = req.body?.enabled;
      if (typeof enabled !== 'boolean') {
        res.status(400).json({ error: 'Missing or invalid field: enabled' });
        return;
      }
      const usuario = await usuarioRepo.findOne({ where: { id: (req as AuthRequest).userId as string } });
      if (!usuario) {
        res.status(404).json({ error: 'User not found' });
        return;
      }
      if (enabled && !memoryAvailable(usuario)) {
        res.status(403).json({ error: 'Memory is available from age 18', code: 'MEMORY_ADULTS_ONLY' });
        return;
      }
      await usuarioRepo.update({ id: usuario.id }, { memoriaActivadaEn: enabled ? new Date() : null });
      res.status(200).json({ enabled });
    } catch (error) {
      logger.error('Update memory error:', error);
      next(error);
    }
  });

  router.delete('/memory', authMiddleware, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      await clearMemory((req as AuthRequest).userId as string);
      res.status(200).json({ message: 'Memory deleted' });
    } catch (error) {
      logger.error('Delete memory error:', error);
      next(error);
    }
  });

  // Download everything the service keeps about the caller. Heavy (every message), so one per minute per user.
  const exportPerUser = createRateLimiter({
    name: 'account-export',
    windowMs: 60 * 1000,
    max: 1,
    countSuccessful: true,
    key: req => `${(req as AuthRequest).userId}`
  });
  router.get('/export', authMiddleware, exportPerUser, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await exportAccountData((req as AuthRequest).userId as string);
      if (!data.profile) {
        res.status(404).json({ error: 'User not found' });
        return;
      }
      res.setHeader('Content-Disposition', `attachment; filename="growagentai-datos-${data.exportedAt.slice(0, 10)}.json"`);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(data);
    } catch (error) {
      logger.error('Account export error:', error);
      next(error);
    }
  });

  // Close the account and erase its data. Irreversible, so it asks for the password again (and the 2FA code when 2FA is on).
  const deleteAccountPerUser = createRateLimiter({
    name: 'delete-account',
    windowMs: FIFTEEN_MINUTES,
    max: 5,
    key: req => `${clientIp(req)}|${(req as AuthRequest).userId}`
  });
  router.delete('/account', authMiddleware, deleteAccountPerUser, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { currentPassword, code } = req.body ?? {};
      const userId = (req as AuthRequest).userId as string;

      if (!isPasswordInput(currentPassword)) {
        res.status(400).json({ error: 'Missing required field: currentPassword', code: 'REAUTH_REQUIRED' });
        return;
      }

      const usuario = await usuarioRepo.findOne({ where: { id: userId } });
      if (!usuario) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      const check = await verifyPassword(currentPassword.trim(), usuario.passwordHash);
      if (!check.valid) {
        res.status(401).json({ error: 'Current password is incorrect', code: 'INVALID_PASSWORD' });
        return;
      }

      if (usuario.twoFactorEnabled && usuario.twoFactorSecret) {
        if (typeof code !== 'string' || !code.trim()) {
          res.status(400).json({ error: 'Missing required field: code', code: 'REAUTH_REQUIRED' });
          return;
        }
        if (!isValidTotp(usuario.twoFactorSecret, code.trim())) {
          res.status(401).json({ error: 'Invalid 2FA code', code: 'INVALID_2FA_CODE' });
          return;
        }
      }

      const deleted = await deleteAccount(userId);
      if (!deleted) {
        res.status(404).json({ error: 'User not found' });
        return;
      }
      logger.info('Account deleted by its owner');
      res.status(200).json({ message: 'Account deleted' });
    } catch (error) {
      logger.error('Delete account error:', error);
      next(error);
    }
  });

  // Who is verifying? Setup needs a normal session; the login step needs the short-lived
  // 2FA token issued after the password step. The id is never read from the body.
  const resolveTwoFactorIdentity = (req: Request, res: Response, next: NextFunction): void => {
    const setupMode = req.body?.setupMode === true || req.body?.setupMode === 'true';
    if (setupMode) {
      authMiddleware(req as AuthRequest, res, next);
      return;
    }

    const token = req.body?.tempToken || bearerToken(req);
    if (!token || typeof token !== 'string') {
      res.status(401).json({ error: 'Two-factor token required', code: 'TWO_FACTOR_TOKEN_REQUIRED' });
      return;
    }

    try {
      const claims = verifyTwoFactorToken(token);
      (req as TwoFactorRequest).userId = claims.userId;
      (req as TwoFactorRequest).twoFactorToken = claims;
      next();
    } catch (error) {
      if (error instanceof jwt.TokenExpiredError) {
        res.status(401).json({ error: 'Two-factor token expired. Log in again.', code: 'TOKEN_EXPIRED' });
      } else {
        res.status(401).json({ error: 'Invalid two-factor token', code: 'INVALID_TOKEN' });
      }
    }
  };

  // Verify 2FA code - both for login and setup verification
  router.post('/verify-2fa', resolveTwoFactorIdentity, verifyTwoFactorPerUser, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { userId: claimedUserId, code, setupMode } = req.body;
      const userId = ownUserId(req, res, claimedUserId);
      if (!userId) return;

      if (!code || typeof code !== 'string') {
        res.status(400).json({ error: 'Missing required field: code' });
        return;
      }

      const usuario = await usuarioRepo.findOne({ where: { id: userId } });
      if (!usuario) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      // Verify the code against the secret
      if (!usuario.twoFactorSecret) {
        res.status(400).json({ error: 'No 2FA secret found for this user' });
        return;
      }

      if (!isValidTotp(usuario.twoFactorSecret, code)) {
        res.status(401).json({ error: 'Invalid 2FA code' });
        return;
      }

      // If in setup mode, enable 2FA now
      if (setupMode === true || setupMode === 'true') {
        usuario.twoFactorEnabled = true;
        await usuarioRepo.save(usuario);
      } else {
        // During login, 2FA must already be enabled
        if (!usuario.twoFactorEnabled) {
          res.status(400).json({ error: '2FA not enabled for this user' });
          return;
        }

        // The temporary token is good for one successful verification only.
        const claims = (req as TwoFactorRequest).twoFactorToken;
        if (!claims || !(await consumeTwoFactorToken(claims.jti, claims.exp))) {
          res.status(401).json({
            error: 'This two-factor token has already been used. Log in again.',
            code: 'TWO_FACTOR_TOKEN_USED'
          });
          return;
        }
      }

      // Generate final token after successful 2FA
      const token = generateToken(usuario.id, usuario.email);
      res.status(200).json({
        message: '2FA verification successful',
        user: {
          id: usuario.id,
          name: usuario.nombre,
          email: usuario.email,
          edad: usuario.edad,
          genero: usuario.genero
        },
        token
      });
    } catch (error) {
      logger.error('Verify 2FA error:', error);
      next(error);
    }
  });

  // Get profile (own profile only)
  router.get('/profile/:userId', authMiddleware, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { userId } = req.params;
      // Someone else's profile: answer as if it did not exist.
      if (userId !== (req as AuthRequest).userId) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      const usuario = await usuarioRepo.findOne({ where: { id: userId } });
      if (!usuario) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      res.status(200).json({
        id: usuario.id,
        name: usuario.nombre,
        email: usuario.email,
        edad: usuario.edad,
        genero: usuario.genero,
        ocupacion: usuario.ocupacion,
        estiloCoaching: usuario.estiloCoaching,
        pais: usuario.pais ?? null,
        theme: usuario.tema || 'light',
        language: usuario.idioma || 'es',
        twoFactorEnabled: usuario.twoFactorEnabled
      });
    } catch (error) {
      logger.error('Get profile error:', error);
      next(error);
    }
  });

  // Check if profile is complete (for notification before chat)
  router.get('/profile-status/:userId', authMiddleware, async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { userId } = req.params;
      if (userId !== (req as AuthRequest).userId) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      const usuario = await usuarioRepo.findOne({ where: { id: userId } });
      if (!usuario) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      const isComplete = !!(usuario.nombre && usuario.email && usuario.edad && usuario.genero);
      const missingFields = [];

      if (!usuario.nombre) missingFields.push('name');
      if (!usuario.edad) missingFields.push('age');
      if (!usuario.genero) missingFields.push('gender');

      res.status(200).json({
        isComplete,
        missingFields,
        user: {
          id: usuario.id,
          name: usuario.nombre,
          email: usuario.email,
          edad: usuario.edad,
          genero: usuario.genero
        }
      });
    } catch (error) {
      logger.error('Profile status error:', error);
      next(error);
    }
  });

  // Logout - JWT is stateless; client clears token locally, server just acknowledges
  router.post('/logout', (_req: Request, res: Response): void => {
    res.json({ success: true, message: 'Logged out' });
  });

  return router;
}
