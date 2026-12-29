import { signedOut } from '../services/token.service';
import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { prisma } from '../config/db';
import { AppError } from '../utils/AppError';
import { Role } from '@prisma/client';

interface JwtPayload {
  userId: string;
  role: Role;
  version?: number;
  sid?: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        role: Role;
      };
    }
  }
}

async function resolveUser(req: Request) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return;
  let payload: JwtPayload;
  try {
    payload = jwt.verify(header.slice(7), env.jwt.accessSecret, { algorithms: ['HS256'] }) as JwtPayload;
  } catch {
    return;
  }
  if (typeof payload?.userId !== 'string' || (await signedOut(payload.sid))) return;
  const user = await prisma.user.findUnique({
    where: { id: payload.userId },
    select: { id: true, role: true, isBlocked: true, sessionVersion: true },
  });
  if (!user || user.isBlocked || user.sessionVersion !== (payload.version ?? 0)) return;
  return { id: user.id, role: user.role };
}

export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  try {
    req.user = await resolveUser(req);
    if (!req.user) return next(new AppError('Войдите в аккаунт заново.', 401));
    next();
  } catch (error) {
    next(error);
  }
}

export async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    req.user = await resolveUser(req);
    next();
  } catch (error) {
    next(error);
  }
}

export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(new AppError('Authentication required', 401));
    }
    if (!roles.includes(req.user.role)) {
      return next(new AppError('Insufficient permissions', 403));
    }
    next();
  };
}
