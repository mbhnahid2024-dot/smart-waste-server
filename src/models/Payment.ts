import { Schema, model } from "mongoose";

const schema = new Schema(
  {
    request: {
      type: Schema.Types.ObjectId,
      ref: "CollectionRequest",
      required: true,
    },
    requestNumber: String,
    customer: { type: String, required: true, index: true },
    tranId: { type: String, required: true, unique: true },
    amount: { type: Number, required: true },
    currency: String, // currency sent to Stripe for this attempt
    method: { type: String, default: "Stripe" },
    // GATEWAY = real Stripe payment (test or live), DEMO = simulated (never gateway verified)
    mode: { type: String, enum: ["GATEWAY", "DEMO"], default: "GATEWAY" },
    status: {
      type: String,
      enum: ["PENDING", "PAID", "FAILED", "CANCELLED"],
      default: "PENDING",
    },
    verified: { type: Boolean, default: false },
    sessionId: { type: String, index: true, sparse: true }, // Stripe Checkout Session id
    paymentIntentId: String,
    eventId: String, // Stripe event or server check that confirmed the payment
    cardType: String,
    paidAt: Date,
    gatewayResponse: Schema.Types.Mixed,
  },
  { timestamps: true },
);

// Database-level guarantee: only ONE successful payment per request.
schema.index(
  { request: 1 },
  { unique: true, partialFilterExpression: { status: "PAID" } },
);
schema.index({ request: 1, status: 1 });

export const Payment = model("Payment", schema);
