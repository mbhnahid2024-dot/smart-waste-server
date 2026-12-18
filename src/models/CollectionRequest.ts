import { Schema, model } from 'mongoose';

export const REQUEST_STATUSES = [
  'REQUESTED', 'APPROVED', 'REJECTED', 'SCHEDULED', 'COLLECTED',
  'AWAITING_PAYMENT', 'PAID', 'COMPLETED', 'CANCELLED',
] as const;
export const PAYMENT_STATUSES = ['UNPAID', 'PENDING', 'PAID', 'FAILED'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

const itemSchema = new Schema({
  category: { type: Schema.Types.ObjectId, ref: 'Category', required: true },
  categoryName: { type: String, required: true },
  categoryImage: { type: String, default: '' },
  pricePerKg: { type: Number, required: true }, // price snapshot
  estimatedWeight: { type: Number, required: true, min: 0.1 },
  description: { type: String, default: '' },
  image: { type: String, default: '' },
  actualWeight: { type: Number, default: null },
  recyclableWeight: { type: Number, default: null },
  nonRecyclableWeight: { type: Number, default: null },
  recyclingCenter: { type: Schema.Types.ObjectId, ref: 'RecyclingCenter', default: null },
  recyclingCenterName: { type: String, default: '' },
  processingNotes: { type: String, default: '' },
  processingStatus: { type: String, enum: ['PENDING', 'PROCESSED'], default: 'PENDING' },
});

const schema = new Schema(
  {
    requestNumber: { type: String, required: true, unique: true },
    customer: { type: String, required: true, index: true },
    customerName: String,
    customerEmail: String,
    customerPhone: String,
    items: { type: [itemSchema], validate: (v: any[]) => v.length > 0 },
    area: { type: Schema.Types.ObjectId, ref: 'Area', required: true },
    areaName: String,
    city: String,
    address: { type: String, required: true },
    preferredDate: { type: Date, required: true },
    preferredTimeSlot: { type: String, required: true },
    instructions: { type: String, default: '' },
    status: { type: String, enum: REQUEST_STATUSES, default: 'REQUESTED', index: true },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: 'UNPAID', index: true },
    estimatedFee: { type: Number, required: true },
    finalFee: { type: Number, default: null },
    operator: { type: String, default: null, index: true },
    operatorName: { type: String, default: '' },
    scheduledDate: Date,
    scheduledTimeSlot: String,
    collectionDate: Date,
    collectionNotes: { type: String, default: '' },
    collectionProof: { type: String, default: '' },
    rejectionReason: { type: String, default: '' },
    timeline: [{ status: String, note: String, at: { type: Date, default: Date.now }, _id: false }],
  },
  { timestamps: true }
);

export const CollectionRequest = model('CollectionRequest', schema);
