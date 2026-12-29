import { consentSchema, consentProof, requireConsent } from '../services/consent.service';
import { randomBytes, createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { env } from '../config/env';
import { redis } from '../config/redis';
import { Request, Response, NextFunction } from 'express';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import { prisma } from '../config/db';
import { AppError } from '../utils/AppError';
import { successResponse } from '../utils/apiResponse';
import { enqueueEmail } from '../jobs/email.queue';
import { createSession, verifyRefreshToken, revokeRefreshToken } from '../services/token.service';
import { logAudit } from '../services/audit.service';

const email = z.string().trim().email().max(254).toLowerCase();
const password = z
  .string()
  .min(8)
  .refine((value) => Buffer.byteLength(value) <= 72);
const registerSchema = z.object({
  email,
  password,
  name: z.string().trim().min(1).max(100),
  consent: consentSchema('registration'),
  phone: z.string().trim().max(30).optional(),
});

const loginSchema = z.object({
  email,
  password: z.string(),
});

const forgotPasswordSchema = z.object({
  email,
});

const resetPasswordSchema = z.object({
  token: z.string().regex(/^[0-9a-f]{64}$/),
  password,
});

async function findAccount(normalized: string, original: string) {
  // Preserve the exact login for legacy accounts that differ only in case.
  const exact = await prisma.user.findUnique({ where: { email: original } });
  if (exact) return exact;
  const matches = await prisma.user.findMany({
    where: { email: { equals: normalized, mode: 'insensitive' } },
    take: 2,
  });
  return matches.length === 1 ? matches[0] : null;
}

export async function register(req: Request, res: Response, next: NextFunction) {
  try {
    requireConsent(req.body?.consent, 'registration');
    const data = registerSchema.parse(req.body);

    const existing = await prisma.user.findFirst({
      where: { email: { equals: data.email, mode: 'insensitive' } },
    });
    if (existing) {
      throw new AppError('Email already registered', 409);
    }

    const passwordHash = await bcrypt.hash(data.password, 12);
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: { email: data.email, passwordHash, name: data.name, phone: data.phone },
      });
      await tx.auditLog.create({
        data: {
          userId: created.id,
          action: 'register',
          entityType: 'user',
          entityId: created.id,
          details: { consent: consentProof('registration') },
          ip: req.ip,
        },
      });
      return created;
    });

    const { accessToken, refreshToken } = await createSession(user);
    if (env.smtp.host)
      void enqueueEmail({ type: 'welcome', to: user.email, name: user.name }).catch(() =>
        console.warn('[Auth] Welcome email unavailable'),
      );

    successResponse(
      res,
      {
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          phone: user.phone,
          company: user.company,
          role: user.role,
        },
        accessToken,
        refreshToken,
      },
      201,
    );
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      return next(new AppError('Email already registered', 409));
    }
    next(err);
  }
}

export async function login(req: Request, res: Response, next: NextFunction) {
  try {
    const data = loginSchema.parse(req.body);

    const user = await findAccount(data.email, req.body.email.trim());
    if (!user) {
      throw new AppError('Invalid email or password', 401);
    }

    const valid = await bcrypt.compare(data.password, user.passwordHash);
    if (!valid) {
      throw new AppError('Invalid email or password', 401);
    }

    if (user.isBlocked) {
      throw new AppError('Account is blocked', 403);
    }

    const { accessToken, refreshToken } = await createSession(user);

    await logAudit({
      userId: user.id,
      action: 'login',
      entityType: 'user',
      entityId: user.id,
      ip: req.ip,
    });

    successResponse(res, {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        phone: user.phone,
        company: user.company,
        role: user.role,
      },
      accessToken,
      refreshToken,
    });
  } catch (err) {
    next(err);
  }
}

export async function refresh(req: Request, res: Response, next: NextFunction) {
  try {
    const { refreshToken: token } = req.body;
    if (typeof token !== 'string' || !token || token.length > 4096) {
      throw new AppError('Refresh token is required', 400);
    }

    const payload = await verifyRefreshToken(token);
    if (!payload) {
      throw new AppError('Invalid or expired refresh token', 401);
    }

    const user = await prisma.user.findUnique({ where: { id: payload.userId } });
    if (!user || user.isBlocked || (payload.version ?? 0) !== user.sessionVersion) {
      throw new AppError('User not found or blocked', 401);
    }

    const tokens = await createSession(user, payload.sid);

    successResponse(res, tokens);
  } catch (err) {
    next(err);
  }
}

export async function logout(req: Request, res: Response, next: NextFunction) {
  try {
    const { refreshToken: token } = req.body;
    if (typeof token === 'string' && token.length <= 4096) {
      await revokeRefreshToken(token);
    }
    successResponse(res, { message: 'Logged out' });
  } catch (err) {
    next(err);
  }
}

function resetKey(token: string) {
  return 'reset:' + createHash('sha256').update(token).digest('hex');
}

export async function forgotPassword(req: Request, res: Response, next: NextFunction) {
  try {
    const data = forgotPasswordSchema.parse(req.body);
    if (!env.smtp.host) throw new AppError('Почта для восстановления пока недоступна.', 503);
    const origin = new URL(process.env.STOREFRONT_URL || env.cors.origin);
    if (!env.isDev && origin.protocol !== 'https:') throw new AppError('Проверьте адрес магазина.', 503);
    const user = await findAccount(data.email, req.body.email.trim());
    if (user && !user.isBlocked) {
      const token = randomBytes(32).toString('hex');
      await redis.set(
        resetKey(token),
        JSON.stringify({ id: user.id, version: user.sessionVersion }),
        'EX',
        3600,
      );
      const resetLink = new URL('/auth.html?mode=reset#token=' + token, origin).href;
      await enqueueEmail({ type: 'reset-password', to: user.email, name: user.name, resetLink });
    }
    successResponse(res, { message: 'Если аккаунт существует, письмо придёт на указанную почту.' });
  } catch (error) {
    next(error);
  }
}

export async function resetPassword(req: Request, res: Response, next: NextFunction) {
  try {
    const data = resetPasswordSchema.parse(req.body);
    const invalid = () => new AppError('Запросите новую ссылку для сброса пароля.', 400);
    const stored = await redis.getdel(resetKey(data.token));
    if (!stored) throw invalid();
    const { id, version } = JSON.parse(stored);
    const passwordHash = await bcrypt.hash(data.password, 12);
    const result = await prisma.user.updateMany({
      where: { id, isBlocked: false, sessionVersion: version },
      data: { passwordHash, sessionVersion: { increment: 1 } },
    });
    if (!result.count) throw invalid();
    await logAudit({ userId: id, entityType: 'user', entityId: id, action: 'password_reset', ip: req.ip });
    successResponse(res, { message: 'Пароль изменён.' });
  } catch (error) {
    next(error);
  }
}

export async function getProfile(req: Request, res: Response, next: NextFunction) {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      select: {
        id: true,
        email: true,
        name: true,
        phone: true,
        company: true,
        role: true,
        createdAt: true,
      },
    });

    if (!user) {
      throw new AppError('User not found', 404);
    }

    successResponse(res, user);
  } catch (err) {
    next(err);
  }
}

export async function updateProfile(req: Request, res: Response, next: NextFunction) {
  try {
    const updateSchema = z.object({
      name: z.string().trim().min(1).max(100).optional(),
      company: z.string().trim().max(150).optional(),
      phone: z.string().trim().max(30).optional(),
    });

    const data = updateSchema.parse(req.body);
    const user = await prisma.user.update({
      where: { id: req.user!.id },
      data,
      select: {
        id: true,
        email: true,
        name: true,
        phone: true,
        company: true,
        role: true,
        createdAt: true,
      },
    });

    successResponse(res, user);
  } catch (err) {
    next(err);
  }
}
