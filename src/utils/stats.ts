import { CollectionRequest } from '../models/CollectionRequest';
import { Payment } from '../models/Payment';
import { round2 } from './helpers';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const label = (id: { y: number; m: number }) => `${MONTHS[id.m - 1]} ${id.y}`;
const monthGroup = { y: { $year: '$createdAt' }, m: { $month: '$createdAt' } };

// All dashboard numbers come from MongoDB aggregation. `match` limits the data
// (empty = whole platform for Admin, { operator: id } = one operator).
export async function buildStats(match: Record<string, any> = {}) {
  const [counts, weights, revenue, monthlyReq, monthlyRev, category, status, area, center] = await Promise.all([
    CollectionRequest.aggregate([{ $match: match }, { $group: {
      _id: null,
      total: { $sum: 1 },
      pending: { $sum: { $cond: [{ $in: ['$status', ['REQUESTED', 'APPROVED']] }, 1, 0] } },
      newAssigned: { $sum: { $cond: [{ $eq: ['$status', 'APPROVED'] }, 1, 0] } },
      scheduled: { $sum: { $cond: [{ $eq: ['$status', 'SCHEDULED'] }, 1, 0] } },
      collected: { $sum: { $cond: [{ $in: ['$status', ['COLLECTED', 'AWAITING_PAYMENT', 'PAID', 'COMPLETED']] }, 1, 0] } },
      completed: { $sum: { $cond: [{ $eq: ['$status', 'COMPLETED'] }, 1, 0] } },
    } }]),
    CollectionRequest.aggregate([{ $match: match }, { $unwind: '$items' }, { $group: {
      _id: null,
      collected: { $sum: { $ifNull: ['$items.actualWeight', 0] } },
      recyclable: { $sum: { $ifNull: ['$items.recyclableWeight', 0] } },
      nonRecyclable: { $sum: { $ifNull: ['$items.nonRecyclableWeight', 0] } },
    } }]),
    CollectionRequest.aggregate([{ $match: { ...match, paymentStatus: 'PAID' } },
      { $group: { _id: null, revenue: { $sum: { $ifNull: ['$finalFee', 0] } } } }]),
    CollectionRequest.aggregate([{ $match: match }, { $group: { _id: monthGroup, count: { $sum: 1 } } },
      { $sort: { '_id.y': 1, '_id.m': 1 } }]),
    CollectionRequest.aggregate([{ $match: { ...match, paymentStatus: 'PAID' } },
      { $group: { _id: monthGroup, revenue: { $sum: { $ifNull: ['$finalFee', 0] } } } },
      { $sort: { '_id.y': 1, '_id.m': 1 } }]),
    CollectionRequest.aggregate([{ $match: match }, { $unwind: '$items' },
      { $group: { _id: '$items.categoryName', weight: { $sum: { $ifNull: ['$items.actualWeight', '$items.estimatedWeight'] } },
        recyclable: { $sum: { $ifNull: ['$items.recyclableWeight', 0] } },
        nonRecyclable: { $sum: { $ifNull: ['$items.nonRecyclableWeight', 0] } } } },
      { $sort: { weight: -1 } }]),
    CollectionRequest.aggregate([{ $match: match }, { $group: { _id: '$status', count: { $sum: 1 } } }]),
    CollectionRequest.aggregate([{ $match: match }, { $unwind: '$items' },
      { $group: { _id: { area: '$areaName', req: '$_id' }, weight: { $sum: { $ifNull: ['$items.actualWeight', 0] } } } },
      { $group: { _id: '$_id.area', requests: { $sum: 1 }, weight: { $sum: '$weight' } } },
      { $sort: { requests: -1 } }]),
    CollectionRequest.aggregate([{ $match: match }, { $unwind: '$items' },
      { $match: { 'items.recyclingCenterName': { $ne: '' }, 'items.processingStatus': 'PROCESSED' } },
      { $group: { _id: '$items.recyclingCenterName', processed: { $sum: 1 },
        recyclable: { $sum: '$items.recyclableWeight' }, nonRecyclable: { $sum: '$items.nonRecyclableWeight' } } },
      { $sort: { recyclable: -1 } }]),
  ]);

  const c = counts[0] || {};
  const w = weights[0] || {};
  return {
    summary: {
      totalRequests: c.total || 0, pendingRequests: c.pending || 0, newAssigned: c.newAssigned || 0,
      scheduledPickups: c.scheduled || 0, collectedRequests: c.collected || 0, completedRequests: c.completed || 0,
      totalCollectedWeight: round2(w.collected || 0), totalRecycledWeight: round2(w.recyclable || 0),
      totalNonRecycledWeight: round2(w.nonRecyclable || 0), totalRevenue: round2(revenue[0]?.revenue || 0),
    },
    monthlyRequests: monthlyReq.map((m) => ({ month: label(m._id), count: m.count })),
    monthlyRevenue: monthlyRev.map((m) => ({ month: label(m._id), revenue: round2(m.revenue) })),
    categoryDistribution: category.map((x) => ({ name: x._id, weight: round2(x.weight) })),
    recycledVsNon: [
      { name: 'Recycled', value: round2(w.recyclable || 0) },
      { name: 'Non-recycled', value: round2(w.nonRecyclable || 0) },
    ],
    recyclingByCategory: category.map((x) => ({ name: x._id, recyclable: round2(x.recyclable), nonRecyclable: round2(x.nonRecyclable) })),
    statusDistribution: status.map((s) => ({ status: s._id, count: s.count })),
    areaStats: area.map((a) => ({ area: a._id, requests: a.requests, weight: round2(a.weight) })),
    centerPerformance: center.map((x) => ({ center: x._id, processed: x.processed, recyclable: round2(x.recyclable), nonRecyclable: round2(x.nonRecyclable) })),
  };
}

export async function paidPaymentTotal() {
  const [r] = await Payment.aggregate([{ $match: { status: 'PAID' } }, { $group: { _id: null, amount: { $sum: '$amount' } } }]);
  return round2(r?.amount || 0);
}
