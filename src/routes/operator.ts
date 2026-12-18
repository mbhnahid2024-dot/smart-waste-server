import { Router } from 'express';
import { z } from 'zod';
import { authenticate, requireRole } from '../middleware/auth';
import { CollectionRequest } from '../models/CollectionRequest';
import { RecyclingCenter } from '../models/RecyclingCenter';
import { HttpError, asyncHandler } from '../utils/errors';
import { oid, pageMeta, paging, requestFilter, round2 } from '../utils/helpers';
import { assertTransition, timelineEntry } from '../utils/workflow';
import { notify } from '../utils/notify';
import { buildStats } from '../utils/stats';

export const operatorRouter = Router();
operatorRouter.use(authenticate, requireRole('operator'));

// Ownership check: an operator can ONLY load requests assigned to them
async function myRequest(req: any) {
  const doc = await CollectionRequest.findOne({ _id: oid(req.params.id), operator: req.user.id });
  if (!doc) throw new HttpError(404, 'Request not found');
  return doc;
}

operatorRouter.get('/stats', asyncHandler(async (req, res) => {
  res.json({ success: true, data: await buildStats({ operator: req.user!.id }) });
}));

operatorRouter.get('/centers', asyncHandler(async (_req, res) => {
  res.json({ success: true, data: await RecyclingCenter.find({ isActive: true }).sort({ name: 1 }) });
}));

operatorRouter.get('/requests', asyncHandler(async (req, res) => {
  const { page, limit, skip, sort } = paging(req.query);
  const filter = requestFilter(req.query, { operator: req.user!.id });
  const [data, total] = await Promise.all([
    CollectionRequest.find(filter).sort(sort).skip(skip).limit(limit).select('-timeline'),
    CollectionRequest.countDocuments(filter),
  ]);
  res.json({ success: true, data, meta: pageMeta(total, page, limit) });
}));

// Requests that are paid (ready for recycling) or already completed
operatorRouter.get('/recycling', asyncHandler(async (req, res) => {
  const { page, limit, skip } = paging(req.query);
  const filter = requestFilter(req.query, { operator: req.user!.id });
  if (!req.query.status) filter.status = { $in: ['PAID', 'COMPLETED'] };
  const [data, total] = await Promise.all([
    CollectionRequest.find(filter).sort({ updatedAt: -1 }).skip(skip).limit(limit).select('-timeline'),
    CollectionRequest.countDocuments(filter),
  ]);
  res.json({ success: true, data, meta: pageMeta(total, page, limit) });
}));

operatorRouter.get('/requests/:id', asyncHandler(async (req, res) => {
  res.json({ success: true, data: await myRequest(req) });
}));

// Step 2: confirm schedule
operatorRouter.patch('/requests/:id/schedule', asyncHandler(async (req, res) => {
  const body = z.object({
    date: z.string().refine((d) => !isNaN(Date.parse(d)), 'Invalid date'),
    timeSlot: z.string().trim().min(2).max(50),
  }).parse(req.body);
  const date = new Date(body.date);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  if (date < today) throw new HttpError(400, 'Scheduled date cannot be in the past');

  const doc = await myRequest(req);
  if (doc.status !== 'SCHEDULED') assertTransition(doc.status as any, 'SCHEDULED'); // allow re-scheduling
  doc.status = 'SCHEDULED';
  doc.scheduledDate = date;
  doc.scheduledTimeSlot = body.timeSlot;
  doc.timeline.push(timelineEntry('SCHEDULED', `${date.toDateString()} (${body.timeSlot})`) as any);
  await doc.save();
  await notify(doc.customer, 'Pickup scheduled', `${doc.requestNumber}: ${date.toDateString()} at ${body.timeSlot}.`, `/dashboard/requests/${doc._id}`);
  res.json({ success: true, message: 'Pickup scheduled', data: doc });
}));

// Step 3 + 4: record actual weights, then the backend calculates the final fee
operatorRouter.patch('/requests/:id/collect', asyncHandler(async (req, res) => {
  const body = z.object({
    items: z.array(z.object({
      itemId: z.string().min(1),
      actualWeight: z.coerce.number().positive('Actual weight must be greater than 0').max(100000),
    })).min(1),
    proofImage: z.string().url().optional().or(z.literal('')).default(''),
    notes: z.string().max(500).optional().default(''),
    collectionDate: z.string().optional(),
  }).parse(req.body);

  const doc = await myRequest(req);
  assertTransition(doc.status as any, 'COLLECTED');

  if (body.items.length !== doc.items.length) throw new HttpError(400, 'Enter actual weight for every selected category');
  for (const it of doc.items) {
    const given = body.items.find((x) => x.itemId === String(it._id));
    if (!given) throw new HttpError(400, `Missing weight for ${it.categoryName}`);
    it.actualWeight = round2(given.actualWeight);
  }
  const collectedAt = body.collectionDate && !isNaN(Date.parse(body.collectionDate)) ? new Date(body.collectionDate) : new Date();
  if (collectedAt.getTime() > Date.now() + 24 * 3600 * 1000) throw new HttpError(400, 'Collection date cannot be in the future');

  doc.collectionDate = collectedAt;
  doc.collectionNotes = body.notes;
  doc.collectionProof = body.proofImage;
  doc.status = 'COLLECTED';
  doc.timeline.push(timelineEntry('COLLECTED', 'Waste collected') as any);

  // Final Fee = sum(actual weight x SAVED price per kg). Never taken from the client.
  doc.finalFee = round2(doc.items.reduce((s, i) => s + (i.actualWeight || 0) * i.pricePerKg, 0));
  assertTransition('COLLECTED', 'AWAITING_PAYMENT');
  doc.status = 'AWAITING_PAYMENT';
  doc.paymentStatus = 'UNPAID';
  doc.timeline.push(timelineEntry('AWAITING_PAYMENT', `Final fee: ${doc.finalFee}`) as any);
  await doc.save();

  await notify(doc.customer, 'Waste collected', `${doc.requestNumber}: final fee is ${doc.finalFee} BDT. Please pay now.`, `/dashboard/requests/${doc._id}`);
  res.json({ success: true, message: 'Collection recorded. Final fee calculated.', data: doc });
}));

// Recycling record for ONE category item (only after verified payment)
operatorRouter.patch('/requests/:id/recycling/:itemId', asyncHandler(async (req, res) => {
  const body = z.object({
    recyclableWeight: z.coerce.number().min(0),
    nonRecyclableWeight: z.coerce.number().min(0),
    recyclingCenterId: z.string().optional().or(z.literal('')),
    notes: z.string().max(500).optional().default(''),
  }).parse(req.body);

  const doc = await myRequest(req);
  if (doc.status !== 'PAID' || doc.paymentStatus !== 'PAID') throw new HttpError(409, 'Recycling can only be recorded after payment is verified');
  const item = doc.items.id(req.params.itemId);
  if (!item) throw new HttpError(404, 'Category item not found');

  const total = round2(body.recyclableWeight + body.nonRecyclableWeight);
  if (Math.abs(total - (item.actualWeight || 0)) > 0.01) {
    throw new HttpError(400, `Recyclable + non-recyclable (${total} kg) must equal collected weight (${item.actualWeight} kg)`);
  }
  if (body.recyclingCenterId) {
    const c = await RecyclingCenter.findOne({ _id: oid(body.recyclingCenterId, 'center'), isActive: true });
    if (!c) throw new HttpError(400, 'Selected recycling center is not active');
    item.recyclingCenter = c._id as any;
    item.recyclingCenterName = c.name;
  }
  item.recyclableWeight = round2(body.recyclableWeight);
  item.nonRecyclableWeight = round2(body.nonRecyclableWeight);
  item.processingNotes = body.notes;
  item.processingStatus = 'PROCESSED';
  await doc.save();
  res.json({ success: true, message: `${item.categoryName} processed`, data: doc });
}));

operatorRouter.patch('/requests/:id/complete', asyncHandler(async (req, res) => {
  const doc = await myRequest(req);
  assertTransition(doc.status as any, 'COMPLETED');
  if (doc.items.some((i) => i.processingStatus !== 'PROCESSED')) throw new HttpError(409, 'Process every waste category before completing');
  doc.status = 'COMPLETED';
  doc.timeline.push(timelineEntry('COMPLETED', 'Recycling finished') as any);
  await doc.save();
  await notify(doc.customer, 'Recycling completed', `${doc.requestNumber} is complete. View the recycling summary.`, `/dashboard/requests/${doc._id}`);
  res.json({ success: true, message: 'Request completed', data: doc });
}));
