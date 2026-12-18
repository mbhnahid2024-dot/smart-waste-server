import { HttpError } from './errors';
import { RequestStatus } from '../models/CollectionRequest';

// Allowed status changes. Anything else is rejected, so API calls cannot skip steps.
const TRANSITIONS: Record<RequestStatus, RequestStatus[]> = {
  REQUESTED: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['SCHEDULED', 'REJECTED', 'CANCELLED'],
  SCHEDULED: ['COLLECTED', 'CANCELLED', 'REJECTED'],
  COLLECTED: ['AWAITING_PAYMENT'],
  AWAITING_PAYMENT: ['PAID'],
  PAID: ['COMPLETED'],
  COMPLETED: [],
  REJECTED: [],
  CANCELLED: [],
};

export function assertTransition(from: RequestStatus, to: RequestStatus) {
  if (!TRANSITIONS[from]?.includes(to)) {
    throw new HttpError(409, `Invalid status change: ${from} -> ${to}`);
  }
}

export const timelineEntry = (status: string, note = '') => ({ status, note, at: new Date() });
