import { Router } from 'express';
import { z } from 'zod';
import mongoose from 'mongoose';
import { env } from '../config/env';
import { usersCol } from '../config/db';
import { CollectionRequest } from '../models/CollectionRequest';
import { HttpError, asyncHandler } from '../utils/errors';
import { escapeRegex, oid, pageMeta, paging } from '../utils/helpers';
import { buildStats } from '../utils/stats';

export const adminOperatorsRouter = Router();

const phone = z.string().trim().regex(/^[+\d][\d\s-]{6,17}$/, 'Invalid phone number');
const createSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email(),
  phone,
  password: z.string().min(8, 'Temporary password must be at least 8 characters').max(64),
});
const updateSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  phone: phone.optional(),
  isActive: z.boolean().optional(),
});

const userFilter = (id: string): any => ({ _id: oid(id, 'operator id'), role: 'operator' });
const clean = (u: any) => ({
  id: String(u._id), name: u.name, email: u.email, phone: u.phone || '', image: u.image || '',
  isActive: u.isActive !== false, createdAt: u.createdAt,
});

adminOperatorsRouter.get('/operators', asyncHandler(async (req, res) => {
  const { page, limit, skip } = paging(req.query);
  const f: any = { role: 'operator' };
  if (req.query.search) {
    const rx = new RegExp(escapeRegex(String(req.query.search)), 'i');
    f.$or = [{ name: rx }, { email: rx }];
  }
  if (req.query.active === 'true') f.isActive = { $ne: false };
  if (req.query.active === 'false') f.isActive = false;
  const [users, total] = await Promise.all([
    usersCol().find(f).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    usersCol().countDocuments(f),
  ]);
  const counts = await CollectionRequest.aggregate([
    { $match: { operator: { $in: users.map((u) => String(u._id)) } } },
    { $group: { _id: '$operator', total: { $sum: 1 } } },
  ]);
  const map = new Map(counts.map((c) => [c._id, c.total]));
  res.json({
    success: true, meta: pageMeta(total, page, limit),
    data: users.map((u) => ({ ...clean(u), assignedRequests: map.get(String(u._id)) || 0 })),
  });
}));

adminOperatorsRouter.get('/operators/:id', asyncHandler(async (req, res) => {
  const u = await usersCol().findOne(userFilter(req.params.id));
  if (!u) throw new HttpError(404, 'Operator not found');
  const id = String(u._id);
  const [stats, requests] = await Promise.all([
    buildStats({ operator: id }),
    CollectionRequest.find({ operator: id }).sort({ createdAt: -1 }).limit(20)
      .select('requestNumber customerName status paymentStatus areaName createdAt'),
  ]);
  res.json({ success: true, data: { ...clean(u), stats, requests } });
}));

// Only Admin can create operators. We reuse Better Auth's sign-up so the password is hashed
// exactly the way Better Auth expects, then we set role = operator directly in the database.
adminOperatorsRouter.post('/operators', asyncHandler(async (req, res) => {
  const body = createSchema.parse(req.body);
  if (await usersCol().findOne({ email: body.email })) throw new HttpError(409, 'Email is already registered');

  const r = await fetch(`${env.CLIENT_URL}/api/auth/sign-up/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: env.CLIENT_URL },
    body: JSON.stringify({ name: body.name, email: body.email, password: body.password, phone: body.phone }),
  });
  if (!r.ok) {
    const t: any = await r.json().catch(() => ({}));
    throw new HttpError(400, t?.message || 'Could not create operator account');
  }
  await usersCol().updateOne({ email: body.email }, { $set: { role: 'operator', phone: body.phone, isActive: true } });
  const u = await usersCol().findOne({ email: body.email });
  res.status(201).json({ success: true, message: 'Operator created', data: clean(u) });
}));

adminOperatorsRouter.patch('/operators/:id', asyncHandler(async (req, res) => {
  const body = updateSchema.parse(req.body);
  const r = await usersCol().findOneAndUpdate(userFilter(req.params.id), { $set: body }, { returnDocument: 'after' });
  if (!r) throw new HttpError(404, 'Operator not found');
  res.json({ success: true, message: 'Operator updated', data: clean(r) });
}));

adminOperatorsRouter.delete('/operators/:id', asyncHandler(async (req, res) => {
  const f = userFilter(req.params.id);
  const u = await usersCol().findOne(f);
  if (!u) throw new HttpError(404, 'Operator not found');
  const id = String(u._id);
  if (await CollectionRequest.exists({ operator: id })) {
    await usersCol().updateOne(f, { $set: { isActive: false } });
    return res.json({ success: true, deactivated: true, message: 'Operator has collection records, so the account was deactivated instead of deleted' });
  }
  const db = mongoose.connection;
  await usersCol().deleteOne(f);
  await Promise.all(['account', 'session'].map((c) =>
    db.collection(c).deleteMany({ userId: { $in: [u._id, id] } } as any)));
  res.json({ success: true, deleted: true, message: 'Operator deleted' });
}));
