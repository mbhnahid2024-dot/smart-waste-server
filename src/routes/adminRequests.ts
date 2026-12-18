import { Router } from 'express';
import { z } from 'zod';
import { usersCol } from '../config/db';
import { Types } from 'mongoose';
import { CollectionRequest } from '../models/CollectionRequest';
import { Payment } from '../models/Payment';
import { HttpError, asyncHandler } from '../utils/errors';
import { oid, pageMeta, paging, requestFilter } from '../utils/helpers';
import { assertTransition, timelineEntry } from '../utils/workflow';
import { notify } from '../utils/notify';
import { buildStats } from '../utils/stats';

export const adminRequestsRouter = Router();

adminRequestsRouter.get('/stats', asyncHandler(async (_req, res) => {
  const [stats, customers, operators] = await Promise.all([
    buildStats({}),
    usersCol().countDocuments({ role: 'customer' }),
    usersCol().countDocuments({ role: 'operator' }),
  ]);
  res.json({ success: true, data: { ...stats, summary: { ...stats.summary, totalCustomers: customers, totalOperators: operators } } });
}));

adminRequestsRouter.get('/requests', asyncHandler(async (req, res) => {
  const { page, limit, skip, sort } = paging(req.query);
  const filter = requestFilter(req.query);
  if (req.query.operator && typeof req.query.operator === 'string') filter.operator = req.query.operator;
  const [data, total] = await Promise.all([
    CollectionRequest.find(filter).sort(sort).skip(skip).limit(limit).select('-timeline'),
    CollectionRequest.countDocuments(filter),
  ]);
  res.json({ success: true, data, meta: pageMeta(total, page, limit) });
}));

adminRequestsRouter.get('/requests/:id', asyncHandler(async (req, res) => {
  const data = await CollectionRequest.findById(oid(req.params.id));
  if (!data) throw new HttpError(404, 'Request not found');
  const payments = await Payment.find({ request: data._id }).sort({ createdAt: -1 }).select('-gatewayResponse');
  res.json({ success: true, data, payments });
}));

async function activeOperator(id: string) {
  if (!Types.ObjectId.isValid(id)) throw new HttpError(400, 'Invalid operator id');
  const op: any = await usersCol().findOne({ _id: new Types.ObjectId(id), role: 'operator' } as any);
  if (!op || op.isActive === false) throw new HttpError(400, 'Selected operator is not active');
  return op;
}

const assignSchema = z.object({ operatorId: z.string().min(1, 'Select an operator') });

// Approve + assign
adminRequestsRouter.patch('/requests/:id/approve', asyncHandler(async (req, res) => {
  const { operatorId } = assignSchema.parse(req.body);
  const op = await activeOperator(operatorId);
  const doc = await CollectionRequest.findOneAndUpdate(
    { _id: oid(req.params.id), status: 'REQUESTED' },
    { status: 'APPROVED', operator: String(op._id), operatorName: op.name,
      $push: { timeline: timelineEntry('APPROVED', `Approved and assigned to ${op.name}`) } },
    { new: true }
  );
  if (!doc) throw new HttpError(409, 'Only REQUESTED requests can be approved');
  await Promise.all([
    notify(doc.customer, 'Request approved', `${doc.requestNumber} was approved. Operator: ${op.name}.`, `/dashboard/requests/${doc._id}`),
    notify(String(op._id), 'New request assigned', `${doc.requestNumber} was assigned to you.`, `/operator/requests/${doc._id}`),
  ]);
  res.json({ success: true, message: 'Request approved and operator assigned', data: doc });
}));

// Reassign before collection starts
adminRequestsRouter.patch('/requests/:id/assign', asyncHandler(async (req, res) => {
  const { operatorId } = assignSchema.parse(req.body);
  const op = await activeOperator(operatorId);
  const before = await CollectionRequest.findOne({ _id: oid(req.params.id), status: { $in: ['APPROVED', 'SCHEDULED'] } });
  if (!before) throw new HttpError(409, 'Operator can only be reassigned for APPROVED or SCHEDULED requests');
  const oldOp = before.operator;
  before.operator = String(op._id);
  before.operatorName = op.name;
  before.timeline.push(timelineEntry(before.status, `Reassigned to ${op.name}`) as any);
  await before.save();
  await Promise.all([
    notify(before.customer, 'Operator changed', `${before.requestNumber} is now handled by ${op.name}.`, `/dashboard/requests/${before._id}`),
    notify(String(op._id), 'New request assigned', `${before.requestNumber} was assigned to you.`, `/operator/requests/${before._id}`),
    notify(oldOp, 'Request reassigned', `${before.requestNumber} was reassigned to another operator.`, '/operator/requests'),
  ]);
  res.json({ success: true, message: 'Operator reassigned', data: before });
}));

adminRequestsRouter.patch('/requests/:id/reject', asyncHandler(async (req, res) => {
  const { reason } = z.object({ reason: z.string().trim().min(3, 'Rejection reason is required').max(300) }).parse(req.body);
  const doc = await CollectionRequest.findById(oid(req.params.id));
  if (!doc) throw new HttpError(404, 'Request not found');
  assertTransition(doc.status as any, 'REJECTED');
  doc.status = 'REJECTED';
  doc.rejectionReason = reason;
  doc.timeline.push(timelineEntry('REJECTED', reason) as any);
  await doc.save();
  await notify(doc.customer, 'Request rejected', `${doc.requestNumber} was rejected: ${reason}`, `/dashboard/requests/${doc._id}`);
  res.json({ success: true, message: 'Request rejected', data: doc });
}));

adminRequestsRouter.patch('/requests/:id/cancel', asyncHandler(async (req, res) => {
  const doc = await CollectionRequest.findById(oid(req.params.id));
  if (!doc) throw new HttpError(404, 'Request not found');
  assertTransition(doc.status as any, 'CANCELLED');
  doc.status = 'CANCELLED';
  doc.timeline.push(timelineEntry('CANCELLED', 'Cancelled by admin') as any);
  await doc.save();
  await Promise.all([
    notify(doc.customer, 'Request cancelled', `${doc.requestNumber} was cancelled by admin.`, `/dashboard/requests/${doc._id}`),
    notify(doc.operator, 'Request cancelled', `${doc.requestNumber} was cancelled by admin.`, '/operator/requests'),
  ]);
  res.json({ success: true, message: 'Request cancelled', data: doc });
}));

// Requests with collection or payment data can never be deleted
adminRequestsRouter.delete('/requests/:id', asyncHandler(async (req, res) => {
  const doc = await CollectionRequest.findById(oid(req.params.id));
  if (!doc) throw new HttpError(404, 'Request not found');
  const hasPayment = await Payment.exists({ request: doc._id });
  if (hasPayment || doc.collectionDate || !['REQUESTED', 'REJECTED', 'CANCELLED'].includes(doc.status)) {
    throw new HttpError(409, 'Requests with collection or payment records cannot be deleted');
  }
  await doc.deleteOne();
  res.json({ success: true, message: 'Request deleted' });
}));
