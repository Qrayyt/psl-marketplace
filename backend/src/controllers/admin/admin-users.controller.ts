import { Request, Response, NextFunction } from 'express';
import { prisma } from '../../config/db';
import { successResponse, paginatedResponse } from '../../utils/apiResponse';
import { AppError } from '../../utils/AppError';
import { Prisma, Role } from '@prisma/client';
import { z } from 'zod';

export async function listUsers(req: Request, res: Response, next: NextFunction) {
  try {
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 20));
    const skip = (page - 1) * limit;
    const search = z.string().trim().max(254).optional().parse(req.query.search);
    const role = z.nativeEnum(Role).optional().parse(req.query.role);
    const blocked = z.enum(['true', 'false']).optional().parse(req.query.blocked);

    const where: Record<string, unknown> = {};
    if (search) {
      where.OR = [
        { phone: { contains: search, mode: 'insensitive' } },
        { company: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
        { name: { contains: search, mode: 'insensitive' } },
      ];
    }
    if (role) where.role = role;
    if (blocked !== undefined) where.isBlocked = blocked === 'true';

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        select: {
          id: true,
          email: true,
          name: true,
          phone: true,
          company: true,
          role: true,
          isBlocked: true,
          createdAt: true,
          _count: { select: { orders: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip,
        take: limit,
      }),
      prisma.user.count({ where }),
    ]);

    paginatedResponse(res, users, { page, limit, total, totalPages: Math.ceil(total / limit) });
  } catch (err) {
    next(err);
  }
}

export async function getUser(req: Request, res: Response, next: NextFunction) {
  try {
    const id = req.params.id as string;

    const user = await prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        name: true,
        phone: true,
        company: true,
        role: true,
        isBlocked: true,
        createdAt: true,
        orders: {
          orderBy: { createdAt: 'desc' },
          take: 10,
          include: { items: { include: { product: true } } },
        },
        addresses: true,
      },
    });

    if (!user) throw new AppError('Пользователь не найден', 404);
    successResponse(res, user);
  } catch (err) {
    next(err);
  }
}

const changes = z
  .object({
    role: z.nativeEnum(Role).optional(),
    isBlocked: z.boolean().optional(),
    name: z.string().trim().min(1).max(100).optional(),
    phone: z.string().trim().max(30).nullable().optional(),
    company: z.string().trim().max(150).nullable().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0);

async function editUser(req: Request, res: Response, next: NextFunction, input: unknown) {
  try {
    const id = req.params.id as string;
    const patch = changes.parse(input);
    const actor = req.user!.id;
    const user = await prisma.$transaction(
      async (tx) => {
        const current = await tx.user.findUniqueOrThrow({ where: { id } });
        const roleChange = patch.role !== undefined && patch.role !== current.role;
        const blockChange = patch.isBlocked !== undefined && patch.isBlocked !== current.isBlocked;
        if (actor === id && (roleChange || blockChange)) {
          throw new AppError('Нельзя изменить собственные права или заблокировать себя.', 409);
        }
        if (current.role === 'ADMIN' && !current.isBlocked && (roleChange || blockChange)) {
          const admins = await tx.user.count({ where: { role: 'ADMIN', isBlocked: false } });
          if (admins < 2) throw new AppError('Нужен хотя бы один активный администратор.', 409);
        }
        const updated = await tx.user.update({
          where: { id },
          data: { ...patch, ...(roleChange || blockChange ? { sessionVersion: { increment: 1 } } : {}) },
          select: {
            id: true,
            name: true,
            email: true,
            company: true,
            phone: true,
            role: true,
            isBlocked: true,
            createdAt: true,
          },
        });
        if ((blockChange && updated.isBlocked) || (roleChange && updated.role === 'USER')) {
          await tx.supportCase.updateMany({
            where: { managerId: id, status: 'ACTIVE' },
            data: { managerId: null, status: 'WAITING' },
          });
        }
        await tx.auditLog.create({
          data: {
            userId: actor,
            action: blockChange ? (updated.isBlocked ? 'user_blocked' : 'user_unblocked') : 'user_updated',
            entityType: 'user',
            entityId: id,
            ip: req.ip,
            details: { fields: Object.keys(patch), role: updated.role, isBlocked: updated.isBlocked },
          },
        });
        return updated;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    successResponse(res, user);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2025') return next(new AppError('Пользователь не найден.', 404));
      if (error.code === 'P2034') return next(new AppError('Данные изменились. Обновите список.', 409));
    }
    next(error);
  }
}

export const updateUser = (req: Request, res: Response, next: NextFunction) =>
  editUser(req, res, next, req.body);
export const blockUser = (req: Request, res: Response, next: NextFunction) =>
  editUser(req, res, next, { isBlocked: true });
export const unblockUser = (req: Request, res: Response, next: NextFunction) =>
  editUser(req, res, next, { isBlocked: false });
