import { Schema, model } from 'mongoose';

const schema = new Schema(
  {
    request: { type: Schema.Types.ObjectId, ref: 'CollectionRequest', required: true, index: true },
    requestNumber: String,
    customer: { type: String, required: true, index: true },
    tranId: { type: String, required: true, unique: true },
    amount: { type: Number, required: true },
    method: { type: String, default: 'SSLCommerz' },
    // GATEWAY = real SSLCommerz sandbox/live, DEMO = simulated (never gateway verified)
    mode: { type: String, enum: ['GATEWAY', 'DEMO'], default: 'GATEWAY' },
    status: { type: String, enum: ['PENDING', 'PAID', 'FAILED', 'CANCELLED'], default: 'PENDING' },
    verified: { type: Boolean, default: false },
    valId: String,
    bankTranId: String,
    cardType: String,
    paidAt: Date,
    gatewayResponse: Schema.Types.Mixed,
  },
  { timestamps: true }
);

// Database-level guarantee: only ONE successful payment per request.
schema.index({ request: 1 }, { unique: true, partialFilterExpression: { status: 'PAID' } });

export const Payment = model('Payment', schema);
