import { Router } from 'express';
import { z } from 'zod';
import { Category } from '../models/Category';
import { Area } from '../models/Area';
import { RecyclingCenter } from '../models/RecyclingCenter';
import { CollectionRequest } from '../models/CollectionRequest';
import { HttpError, asyncHandler } from '../utils/errors';
import { escapeRegex, oid, pageMeta, paging } from '../utils/helpers';

export const adminCatalogRouter = Router();

const examples = z.preprocess(
  (v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : v),
  z.array(z.string()).default([])
);
const categorySchema = z.object({
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().min(5).max(500),
  image: z.string().url('Category image is required'),
  pricePerKg: z.coerce.number().positive('Price must be greater than 0').max(100000),
  examples,
  isActive: z.boolean().default(true),
});

// ---------- Categories ----------
adminCatalogRouter.get('/categories', asyncHandler(async (req, res) => {
  const { page, limit, skip } = paging(req.query);
  const f: any = {};
  if (req.query.search) f.name = new RegExp(escapeRegex(String(req.query.search)), 'i');
  if (req.query.active === 'true' || req.query.active === 'false') f.isActive = req.query.active === 'true';
  const [data, total] = await Promise.all([
    Category.find(f).sort({ createdAt: -1 }).skip(skip).limit(limit), Category.countDocuments(f),
  ]);
  res.json({ success: true, data, meta: pageMeta(total, page, limit) });
}));

adminCatalogRouter.get('/categories/:id', asyncHandler(async (req, res) => {
  const data = await Category.findById(oid(req.params.id));
  if (!data) throw new HttpError(404, 'Category not found');
  res.json({ success: true, data });
}));

adminCatalogRouter.post('/categories', asyncHandler(async (req, res) => {
  const data = await Category.create(categorySchema.parse(req.body));
  res.status(201).json({ success: true, message: 'Category created', data });
}));

adminCatalogRouter.patch('/categories/:id', asyncHandler(async (req, res) => {
  const body = categorySchema.partial().parse(req.body);
  const data = await Category.findByIdAndUpdate(oid(req.params.id), body, { new: true, runValidators: true });
  if (!data) throw new HttpError(404, 'Category not found');
  res.json({ success: true, message: 'Category updated', data });
}));

adminCatalogRouter.delete('/categories/:id', asyncHandler(async (req, res) => {
  const id = oid(req.params.id);
  const used = await CollectionRequest.exists({ 'items.category': id });
  if (used) {
    await Category.findByIdAndUpdate(id, { isActive: false });
    return res.json({ success: true, deactivated: true, message: 'Category is used in requests, so it was deactivated instead of deleted' });
  }
  const r = await Category.findByIdAndDelete(id);
  if (!r) throw new HttpError(404, 'Category not found');
  res.json({ success: true, deleted: true, message: 'Category deleted' });
}));

// ---------- Areas ----------
const areaSchema = z.object({
  name: z.string().trim().min(2).max(80),
  city: z.string().trim().min(2).max(80),
  description: z.string().max(300).optional().default(''),
  isActive: z.boolean().default(true),
});

adminCatalogRouter.get('/areas', asyncHandler(async (req, res) => {
  const { page, limit, skip } = paging(req.query);
  const f: any = {};
  if (req.query.search) {
    const rx = new RegExp(escapeRegex(String(req.query.search)), 'i');
    f.$or = [{ name: rx }, { city: rx }];
  }
  if (req.query.active === 'true' || req.query.active === 'false') f.isActive = req.query.active === 'true';
  const [data, total] = await Promise.all([
    Area.find(f).sort({ city: 1, name: 1 }).skip(skip).limit(limit), Area.countDocuments(f),
  ]);
  res.json({ success: true, data, meta: pageMeta(total, page, limit) });
}));

adminCatalogRouter.post('/areas', asyncHandler(async (req, res) => {
  const data = await Area.create(areaSchema.parse(req.body));
  res.status(201).json({ success: true, message: 'Area created', data });
}));

adminCatalogRouter.patch('/areas/:id', asyncHandler(async (req, res) => {
  const data = await Area.findByIdAndUpdate(oid(req.params.id), areaSchema.partial().parse(req.body), { new: true });
  if (!data) throw new HttpError(404, 'Area not found');
  res.json({ success: true, message: 'Area updated', data });
}));

adminCatalogRouter.delete('/areas/:id', asyncHandler(async (req, res) => {
  const id = oid(req.params.id);
  if (await CollectionRequest.exists({ area: id })) {
    await Area.findByIdAndUpdate(id, { isActive: false });
    return res.json({ success: true, deactivated: true, message: 'Area is used in requests, so it was deactivated instead of deleted' });
  }
  const r = await Area.findByIdAndDelete(id);
  if (!r) throw new HttpError(404, 'Area not found');
  res.json({ success: true, deleted: true, message: 'Area deleted' });
}));

// ---------- Recycling centers ----------
const centerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  location: z.string().max(200).optional().default(''),
  isActive: z.boolean().default(true),
});

adminCatalogRouter.get('/centers', asyncHandler(async (_req, res) => {
  res.json({ success: true, data: await RecyclingCenter.find().sort({ name: 1 }) });
}));
adminCatalogRouter.post('/centers', asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await RecyclingCenter.create(centerSchema.parse(req.body)) });
}));
adminCatalogRouter.patch('/centers/:id', asyncHandler(async (req, res) => {
  const data = await RecyclingCenter.findByIdAndUpdate(oid(req.params.id), centerSchema.partial().parse(req.body), { new: true });
  if (!data) throw new HttpError(404, 'Center not found');
  res.json({ success: true, data });
}));
