import { createRemoteJWKSet, jwtVerify } from 'jose';
import { NextFunction, Request, Response } from 'express';
import { Types } from 'mongoose';
import { env } from '../config/env';
import { usersCol } from '../config/db';
import { HttpError, asyncHandler } from '../utils/errors';

export type Role = 'admin' | 'operator' | 'customer';
export interface AuthUser {
  id: string;
  name: string;
  email: string;
  phone: string;
  image: string;
  role: Role;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;
const getJwks = () => (jwks ||= createRemoteJWKSet(new URL(env.JWKS_URL)));

// 1) Verifies the Better Auth JWT signature (via JWKS)  2) loads the user + role from MongoDB
export const authenticate = asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) throw new HttpError(401, 'Authentication required');

  let payload: any;
  try {
    const result = await jwtVerify(header.slice(7), getJwks(), env.JWT_ISSUER ? { issuer: env.JWT_ISSUER } : undefined);
    payload = result.payload;
  } catch {
    throw new HttpError(401, 'Invalid or expired token');
  }

  const id = String(payload.sub || payload.id || '');
  if (!id) throw new HttpError(401, 'Invalid token');

  const filter: any = Types.ObjectId.isValid(id) ? { $or: [{ _id: new Types.ObjectId(id) }, { _id: id }] } : { _id: id };
  const user: any = await usersCol().findOne(filter);
  if (!user) throw new HttpError(401, 'User not found');
  if (user.isActive === false) throw new HttpError(403, 'Your account has been deactivated');

  const role: Role = ['admin', 'operator', 'customer'].includes(user.role) ? user.role : 'customer';
  req.user = {
    id: String(user._id),
    name: user.name || '',
    email: user.email || '',
    phone: user.phone || '',
    image: user.image || '',
    role,
  };
  next();
});

export const requireRole =
  (...roles: Role[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) return next(new HttpError(401, 'Authentication required'));
    if (!roles.includes(req.user.role)) return next(new HttpError(403, 'Access denied for your role'));
    next();
  };
