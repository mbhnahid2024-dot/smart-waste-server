import { Router } from 'express';
import { Category } from '../models/Category';
import { Area } from '../models/Area';
import { HttpError, asyncHandler } from '../utils/errors';
import { oid } from '../utils/helpers';

export const publicRouter = Router();

publicRouter.get('/categories', asyncHandler(async (_req, res) => {
  const data = await Category.find({ isActive: true }).sort({ name: 1 });
  res.json({ success: true, data });
}));

publicRouter.get('/categories/:id', asyncHandler(async (req, res) => {
  const data = await Category.findOne({ _id: oid(req.params.id), isActive: true });
  if (!data) throw new HttpError(404, 'Category not found');
  res.json({ success: true, data });
}));

publicRouter.get('/areas', asyncHandler(async (_req, res) => {
  const data = await Area.find({ isActive: true }).sort({ city: 1, name: 1 });
  res.json({ success: true, data });
}));
