import crypto from "crypto";
import { Request, Response, Router } from "express";
import Stripe from "stripe";
import { authenticate, requireRole } from "../middleware/auth";
import { connectDB } from "../config/db";
import { env } from "../config/env";
import { CollectionRequest } from "../models/CollectionRequest";
import { Payment } from "../models/Payment";
import { HttpError, asyncHandler } from "../utils/errors";
import { oid, round2 } from "../utils/helpers";
import { timelineEntry } from "../utils/workflow";
import { notify } from "../utils/notify";

export const paymentsRouter = Router();

// The secret key stays on the server only.
const stripe = env.STRIPE_SECRET_KEY ? new Stripe(env.STRIPE_SECRET_KEY) : null;
const toMinor = (amount: number) => Math.round(amount * 100); // Stripe uses the smallest currency unit
const newTranId = () =>
  `SW${Date.now()}${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
const stripeReady = () => !!(stripe && env.STRIPE_WEBHOOK_SECRET);

// Marks the request as PAID. Safe to call twice: only one call can win.
async function markRequestPaid(
  requestId: any,
  customerId: string,
  amount: number,
) {
  const r = await CollectionRequest.findOneAndUpdate(
    {
      _id: requestId,
      status: "AWAITING_PAYMENT",
      paymentStatus: { $ne: "PAID" },
    },
    {
      status: "PAID",
      paymentStatus: "PAID",
      $push: {
        timeline: timelineEntry("PAID", `Payment of ${amount} verified`),
      },
    },
    { new: true },
  );
  if (r) {
    await notify(
      customerId,
      "Payment successful",
      `Payment for ${r.requestNumber} was received.`,
      `/dashboard/requests/${r._id}`,
    );
    await notify(
      r.operator,
      "Payment received",
      `${r.requestNumber} is paid. You can record recycling now.`,
      `/operator/requests/${r._id}`,
    );
  } else {
    console.error(
      "Payment confirmed but request was not in AWAITING_PAYMENT:",
      String(requestId),
    );
  }
  return r;
}

async function loadPayableRequest(requestId: string, customerId: string) {
  const doc = await CollectionRequest.findOne({
    _id: oid(requestId, "request"),
    customer: customerId,
  });
  if (!doc) throw new HttpError(404, "Request not found");
  if (doc.status !== "AWAITING_PAYMENT" || !doc.finalFee)
    throw new HttpError(409, "This request is not awaiting payment");
  if (
    doc.paymentStatus === "PAID" ||
    (await Payment.exists({ request: doc._id, status: "PAID" }))
  ) {
    throw new HttpError(409, "This request has already been paid");
  }
  return doc;
}

// Closes unfinished Stripe attempts for a request. Returns true if one is already paid and waiting for confirmation.
async function cancelPendingAttempts(requestId: any): Promise<boolean> {
  const pending = await Payment.find({
    request: requestId,
    status: "PENDING",
    mode: "GATEWAY",
  });
  for (const p of pending) {
    if (stripe && p.sessionId) {
      try {
        const s = await stripe.checkout.sessions.retrieve(p.sessionId);
        if (s.status === "complete") return true; // customer already paid, confirmation will follow
        if (s.status === "open")
          await stripe.checkout.sessions.expire(p.sessionId);
      } catch (e: any) {
        console.error("Could not expire Stripe session:", e?.message);
      }
    }
    await Payment.updateOne(
      { _id: p._id, status: "PENDING" },
      { status: "CANCELLED" },
    );
  }
  if (pending.length) {
    await CollectionRequest.updateOne(
      { _id: requestId, paymentStatus: { $ne: "PAID" } },
      { paymentStatus: "UNPAID" },
    );
  }
  return false;
}

// ---------- 1) Create a Stripe Checkout Session (server side) ----------
paymentsRouter.post(
  "/checkout/:requestId",
  authenticate,
  requireRole("customer"),
  asyncHandler(async (req, res) => {
    if (!stripe || !env.STRIPE_WEBHOOK_SECRET)
      throw new HttpError(503, "Stripe is not configured on the server");
    const doc = await loadPayableRequest(req.params.requestId, req.user!.id);
    if (await cancelPendingAttempts(doc._id))
      throw new HttpError(
        409,
        "A payment for this request is being processed. Please wait a moment.",
      );

    const amount = round2(doc.finalFee!); // always from the database, never from the browser
    const pay = await Payment.create({
      request: doc._id,
      requestNumber: doc.requestNumber,
      customer: req.user!.id,
      tranId: newTranId(),
      amount,
      currency: env.STRIPE_CURRENCY,
      method: "Stripe",
      mode: "GATEWAY",
      status: "PENDING",
    });

    try {
      const session = await stripe.checkout.sessions.create({
        mode: "payment",
        client_reference_id: String(doc._id),
        customer_email: doc.customerEmail || undefined,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: env.STRIPE_CURRENCY,
              unit_amount: toMinor(amount),
              product_data: { name: `Waste collection ${doc.requestNumber}` },
            },
          },
        ],
        metadata: {
          paymentId: String(pay._id),
          requestId: String(doc._id),
          tranId: pay.tranId,
        },
        success_url: `${env.CLIENT_URL}/dashboard/payments?result=success&request=${doc._id}`,
        cancel_url: `${env.CLIENT_URL}/dashboard/requests/${doc._id}?result=cancelled`,
      });
      pay.sessionId = session.id;
      await pay.save();
      doc.paymentStatus = "PENDING";
      await doc.save();
      res.json({
        success: true,
        data: { url: session.url, tranId: pay.tranId },
      });
    } catch (e: any) {
      pay.status = "FAILED";
      pay.gatewayResponse = { error: e?.message };
      await pay.save();
      doc.paymentStatus = "FAILED";
      await doc.save();
      console.error("Stripe checkout error:", e?.message);
      throw new HttpError(
        502,
        `Stripe error: ${String(e?.message || "could not start payment").slice(0, 200)}`,
      );
    }
  }),
);

// ---------- 2) Customer came back from Stripe and pressed Cancel ----------
paymentsRouter.post(
  "/cancel/:requestId",
  authenticate,
  requireRole("customer"),
  asyncHandler(async (req, res) => {
    const doc = await CollectionRequest.findOne({
      _id: oid(req.params.requestId, "request"),
      customer: req.user!.id,
    });
    if (!doc) throw new HttpError(404, "Request not found");
    await cancelPendingAttempts(doc._id);
    res.json({
      success: true,
      message: "Payment cancelled. You can try again anytime.",
    });
  }),
);

// ---------- 3) Read-only status of a request's payment ----------
paymentsRouter.get(
  "/status/:requestId",
  authenticate,
  requireRole("customer"),
  asyncHandler(async (req, res) => {
    const doc = await CollectionRequest.findOne({
      _id: oid(req.params.requestId, "request"),
      customer: req.user!.id,
    }).select("requestNumber status paymentStatus");
    if (!doc) throw new HttpError(404, "Request not found");
    res.json({
      success: true,
      data: {
        requestNumber: doc.requestNumber,
        status: doc.status,
        paymentStatus: doc.paymentStatus,
      },
    });
  }),
);

paymentsRouter.get("/config", (_req, res) => {
  res.json({
    success: true,
    data: { gatewayConfigured: stripeReady(), demoEnabled: env.DEMO_PAYMENT },
  });
});

// ---------- 4) Confirming a payment (used by the webhook AND the server-side check) ----------
async function findPayment(session: Stripe.Checkout.Session) {
  const bySession = await Payment.findOne({ sessionId: session.id });
  if (bySession) return bySession;
  const id = session.metadata?.paymentId;
  return id && /^[a-f\d]{24}$/i.test(id) ? Payment.findById(id) : null;
}

async function confirmPaid(
  pay: any,
  session: Stripe.Checkout.Session,
  eventId: string,
) {
  if (pay.status === "PAID") return; // duplicate event: nothing to do
  if (
    session.amount_total !== toMinor(pay.amount) ||
    (session.currency || "").toLowerCase() !==
      (pay.currency || env.STRIPE_CURRENCY)
  ) {
    console.error(
      "Stripe amount/currency mismatch for payment",
      String(pay._id),
      session.amount_total,
      session.currency,
    );
    await Payment.updateOne(
      { _id: pay._id, status: { $ne: "PAID" } },
      {
        status: "FAILED",
        gatewayResponse: {
          error: "Amount or currency mismatch",
          amount_total: session.amount_total,
          currency: session.currency,
        },
      },
    );
    return;
  }
  try {
    const claimed = await Payment.findOneAndUpdate(
      { _id: pay._id, status: { $in: ["PENDING", "CANCELLED", "FAILED"] } },
      {
        status: "PAID",
        verified: true,
        paidAt: new Date(),
        sessionId: session.id,
        eventId,
        paymentIntentId:
          typeof session.payment_intent === "string"
            ? session.payment_intent
            : session.payment_intent?.id,
        cardType: session.payment_method_types?.[0],
        gatewayResponse: {
          sessionId: session.id,
          payment_status: session.payment_status,
          amount_total: session.amount_total,
          currency: session.currency,
        },
      },
      { new: true },
    );
    if (!claimed) return;
    await markRequestPaid(pay.request, pay.customer, pay.amount);
  } catch (e: any) {
    if (e?.code === 11000) return; // another PAID payment already exists for this request
    throw e;
  }
}

async function closeAttempt(pay: any, status: "FAILED" | "CANCELLED") {
  if (pay.status !== "PENDING") return;
  await Payment.updateOne({ _id: pay._id, status: "PENDING" }, { status });
  const stillActive = await Payment.exists({
    request: pay.request,
    status: { $in: ["PENDING", "PAID"] },
  });
  if (!stillActive) {
    await CollectionRequest.updateOne(
      { _id: pay.request, paymentStatus: { $ne: "PAID" } },
      { paymentStatus: status === "FAILED" ? "FAILED" : "UNPAID" },
    );
  }
}

async function handleEvent(event: Stripe.Event) {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object as Stripe.Checkout.Session;
      const pay = await findPayment(session);
      if (!pay)
        return console.error(
          "Webhook: payment not found for session",
          session.id,
        );
      if (session.payment_status === "paid")
        await confirmPaid(pay, session, event.id);
      break; // "unpaid" = delayed method still processing; wait for async_payment_succeeded
    }
    case "checkout.session.async_payment_failed": {
      const pay = await findPayment(
        event.data.object as Stripe.Checkout.Session,
      );
      if (pay) await closeAttempt(pay, "FAILED");
      break;
    }
    case "checkout.session.expired": {
      const pay = await findPayment(
        event.data.object as Stripe.Checkout.Session,
      );
      if (pay) await closeAttempt(pay, "CANCELLED");
      break;
    }
    default:
      break; // other events are ignored
  }
}

// Mounted in app.ts with express.raw() BEFORE express.json(): Stripe needs the untouched body.
export async function stripeWebhook(req: Request, res: Response) {
  if (!stripe || !env.STRIPE_WEBHOOK_SECRET)
    return res.status(503).json({ message: "Stripe is not configured" });
  const signature = req.headers["stripe-signature"];
  if (!signature)
    return res.status(400).json({ message: "Missing Stripe signature" });

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      signature,
      env.STRIPE_WEBHOOK_SECRET,
    );
  } catch {
    return res.status(400).json({ message: "Invalid Stripe signature" });
  }
  try {
    await connectDB();
    await handleEvent(event);
    return res.json({ received: true });
  } catch (e: any) {
    console.error("Webhook processing failed:", e?.message);
    return res.status(500).json({ message: "Webhook processing failed" }); // Stripe will retry
  }
}

// ---------- 5) Backup check: ask Stripe directly if the session was paid ----------
// Used when the customer returns from Stripe. Stripe is the source of truth, not the browser.
paymentsRouter.post(
  "/confirm/:requestId",
  authenticate,
  requireRole("customer"),
  asyncHandler(async (req, res) => {
    if (!stripe)
      throw new HttpError(503, "Stripe is not configured on the server");
    const doc = await CollectionRequest.findOne({
      _id: oid(req.params.requestId, "request"),
      customer: req.user!.id,
    }).select("status paymentStatus");
    if (!doc) throw new HttpError(404, "Request not found");
    if (doc.paymentStatus === "PAID")
      return res.json({
        success: true,
        data: {
          paid: true,
          status: doc.status,
          paymentStatus: doc.paymentStatus,
        },
      });

    const attempts = await Payment.find({
      request: doc._id,
      mode: "GATEWAY",
      sessionId: { $exists: true, $ne: null },
      status: { $ne: "PAID" },
    })
      .sort({ createdAt: -1 })
      .limit(5);
    for (const pay of attempts) {
      try {
        const session = await stripe.checkout.sessions.retrieve(
          pay.sessionId as string,
        );
        if (session.payment_status === "paid") {
          await confirmPaid(pay, session, `verify_${session.id}`); // same safe, idempotent logic as the webhook
          break;
        }
      } catch (e: any) {
        console.error("Stripe verify failed:", e?.message);
      }
    }
    const fresh = await CollectionRequest.findById(doc._id).select(
      "status paymentStatus",
    );
    res.json({
      success: true,
      data: {
        paid: fresh?.paymentStatus === "PAID",
        status: fresh?.status,
        paymentStatus: fresh?.paymentStatus,
      },
    });
  }),
);

// ---------- DEMO payment (simulated). Only works when DEMO_PAYMENT=true ----------
paymentsRouter.post(
  "/demo/:requestId",
  authenticate,
  requireRole("customer"),
  asyncHandler(async (req, res) => {
    if (!env.DEMO_PAYMENT) throw new HttpError(403, "Demo payment is disabled");
    const doc = await loadPayableRequest(req.params.requestId, req.user!.id);
    await cancelPendingAttempts(doc._id);
    const amount = round2(doc.finalFee!);
    try {
      await Payment.create({
        request: doc._id,
        requestNumber: doc.requestNumber,
        customer: req.user!.id,
        tranId: `DEMO-${newTranId()}`,
        amount,
        method: "DEMO (simulated)",
        mode: "DEMO",
        status: "PAID",
        verified: false,
        paidAt: new Date(),
        gatewayResponse: { note: "Simulated payment. Not verified by Stripe." },
      });
    } catch (e: any) {
      if (e?.code === 11000)
        throw new HttpError(409, "This request has already been paid");
      throw e;
    }
    await markRequestPaid(doc._id, req.user!.id, amount);
    res.json({
      success: true,
      message: "Demo payment recorded (simulated, not a real transaction)",
    });
  }),
);
