import crypto from 'crypto';
import { Types } from 'mongoose';
import { HttpError } from './errors';

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function requestNumber() {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return `SW-${ymd}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

export function oid(id: string, label = 'id') {
  if (!Types.ObjectId.isValid(id)) throw new HttpError(400, `Invalid ${label}`);
  return new Types.ObjectId(id);
}

export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const SORTS = ['createdAt', '-createdAt', 'estimatedFee', '-estimatedFee', 'finalFee', '-finalFee', 'preferredDate', '-preferredDate'];

// Reads page / limit / sort from the query string safely
export function paging(q: any, defaultSort = '-createdAt') {
  const page = Math.max(1, parseInt(q.page) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(q.limit) || 10));
  const sortKey = SORTS.includes(q.sort) ? q.sort : defaultSort;
  const sort: Record<string, 1 | -1> = sortKey.startsWith('-') ? { [sortKey.slice(1)]: -1 } : { [sortKey]: 1 };
  return { page, limit, skip: (page - 1) * limit, sort };
}

export const pageMeta = (total: number, page: number, limit: number) => ({
  total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)),
});

// Search + filters shared by customer / operator / admin request lists
export function requestFilter(q: any, base: Record<string, any> = {}) {
  const f: Record<string, any> = { ...base };
  if (q.status && typeof q.status === 'string') f.status = q.status;
  if (q.paymentStatus && typeof q.paymentStatus === 'string') f.paymentStatus = q.paymentStatus;
  if (q.area && Types.ObjectId.isValid(q.area)) f.area = new Types.ObjectId(q.area);
  if (q.search && typeof q.search === 'string') {
    const rx = new RegExp(escapeRegex(q.search.trim()), 'i');
    f.$or = [{ requestNumber: rx }, { customerName: rx }];
  }
  if (q.from || q.to) {
    f.createdAt = {};
    if (q.from) f.createdAt.$gte = new Date(q.from);
    if (q.to) f.createdAt.$lte = new Date(q.to);
  }
  return f;
}
