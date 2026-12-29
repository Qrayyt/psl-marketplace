import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { redis } from '../config/redis';
import { Role } from '@prisma/client';

const REFRESH_PREFIX = 'refresh:';

type Session = { userId: string; role: Role; version?: number; sid?: string };

export async function createSession(user: { id: string; role: Role; sessionVersion: number }, sid?: string) {
  const claims = { userId: user.id, role: user.role, version: user.sessionVersion, sid: sid || randomUUID() };
  const accessToken = jwt.sign(claims, env.jwt.accessSecret, {
    jwtid: randomUUID(),
    expiresIn: parseDuration(env.jwt.accessExpiresIn),
  });
  const ttl = parseDuration(env.jwt.refreshExpiresIn);
  const refreshToken = jwt.sign(claims, env.jwt.refreshSecret, { jwtid: randomUUID(), expiresIn: ttl });
  await redis.set(REFRESH_PREFIX + refreshToken, user.id, 'EX', ttl);
  return { accessToken, refreshToken };
}

export async function signedOut(sid?: string) {
  return sid ? Boolean(await redis.exists('logout:' + sid)) : false;
}

function readRefresh(token: string) {
  try {
    return jwt.verify(token, env.jwt.refreshSecret, { algorithms: ['HS256'] }) as Session;
  } catch {
    return null;
  }
}

export async function verifyRefreshToken(token: string): Promise<Session | null> {
  const payload = readRefresh(token);
  if (!payload || (await signedOut(payload.sid))) return null;
  const stored = await redis.getdel(REFRESH_PREFIX + token);
  return payload.userId === stored ? payload : null;
}

export async function revokeRefreshToken(token: string): Promise<void> {
  const payload = readRefresh(token);
  if (!payload) return;
  // Keep the entire login signed out, including a rotation racing with logout.
  if (payload.sid) {
    const ttl = Math.max(parseDuration(env.jwt.accessExpiresIn), parseDuration(env.jwt.refreshExpiresIn));
    await redis.set('logout:' + payload.sid, '1', 'EX', ttl);
  }
  await redis.del(REFRESH_PREFIX + token);
}

function parseDuration(dur: string): number {
  const match = dur.match(/^(\d+)([smhd])$/);
  if (!match) return 7 * 86400; // default 7d
  const [, num, unit] = match;
  const n = parseInt(num, 10);
  switch (unit) {
    case 's':
      return n;
    case 'm':
      return n * 60;
    case 'h':
      return n * 3600;
    case 'd':
      return n * 86400;
    default:
      return 7 * 86400;
  }
}
