import { Request, Response, NextFunction } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/db';
import { catalogOrder, invalidateProductsCache } from '../../services/cache.service';
import { successResponse } from '../../utils/apiResponse';
import { AppError } from '../../utils/AppError';

const listing = {
  where: { isActive: true },
  select: { id: true, name: true, brand: true, catalogPosition: true },
  orderBy: catalogOrder,
};
const ids = z.array(z.string().min(1)).min(1);
const reorder = z.object({ previous: ids, ordered: ids }).strict();
const conflict = () => new AppError('Каталог изменился. Загрузите список заново.', 409);

export async function readOrder(_req: Request, res: Response, next: NextFunction) {
  try {
    successResponse(res, await prisma.product.findMany(listing));
  } catch (error) { next(error); }
}

export async function saveOrder(req: Request, res: Response, next: NextFunction) {
  try {
    const { previous, ordered } = reorder.parse(req.body);
    await prisma.$transaction(async tx => {
      const current = await tx.product.findMany(listing);
      if (current.length !== previous.length || current.some((p, i) => previous[i] !== p.id)) {
        throw conflict();
      }
      const positions = new Map(ordered.map((id, i) => [id, i + 1]));
      if (ordered.length !== current.length || positions.size !== current.length ||
          current.some(p => !positions.has(p.id))) {
        throw new AppError('Укажите каждый активный товар ровно один раз.', 422);
      }
      for (const p of current) {
        const catalogPosition = positions.get(p.id)!;
        if (p.catalogPosition !== catalogPosition) {
          await tx.product.update({ where: { id: p.id }, data: { catalogPosition } });
        }
      }
      await tx.auditLog.create({ data: {
        userId: req.user!.id, action: 'CATALOG_REORDER', entityType: 'Product',
        ip: req.ip, details: { previous, ordered },
      } });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    await invalidateProductsCache();
    successResponse(res, { ordered });
  } catch (error) {
    next(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034' ? conflict() : error);
  }
}
