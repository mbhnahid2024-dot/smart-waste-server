import crypto from 'crypto';
import { Router, Response } from 'express';
import { authenticate, requireRole } from '../middleware/auth';
import { env } from '../config/env';
import { CollectionRequest } from '../models/CollectionRequest';
import { Payment } from '../models/Payment';
import { HttpError, asyncHandler } from '../utils/errors';
import { oid, round2 } from '../utils/helpers';
import { timelineEntry } from '../utils/workflow';
import { notify } from '../utils/notify';

export const paymentsRouter = Router();

const GATEWAY = env.SSL_IS_LIVE ? 'https://securepay.sslcommerz.com' : 'https://sandbox.sslcommerz.com';
const newTranId = () => `SW${Date.now()}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
const clientRedirect = (res: Response, result: string, tran?: string) =>
  res.redirect(303, `${env.CLIENT_URL}/dashboard/payments?result=${result}${tran ? `&tran=${tran}` : ''}`);

// Marks request as PAID. Safe to call twice: only one call can win.
async function markRequestPaid(requestId: any, customerId: string, amount: number) {
  const r = await CollectionRequest.findOneAndUpdate(
    { _id: requestId, status: 'AWAITING_PAYMENT', paymentStatus: { $ne: 'PAID' } },
    { status: 'PAID', paymentStatus: 'PAID', $push: { timeline: timelineEntry('PAID', `Payment of ${amount} BDT verified`) } },
    { new: true }
  );
  if (r) {
    await notify(customerId, 'Payment successful', `Payment for ${r.requestNumber} was received.`, `/dashboard/requests/${r._id}`);
    await notify(r.operator, 'Payment received', `${r.requestNumber} is paid. You can record recycling now.`, `/operator/requests/${r._id}`);
  }
  return r;
}

async function loadPayableRequest(requestId: string, customerId: string) {
  const doc = await CollectionRequest.findOne({ _id: oid(requestId, 'request'), customer: customerId });
  if (!doc) throw new HttpError(404, 'Request not found');
  if (doc.status !== 'AWAITING_PAYMENT' || !doc.finalFee) throw new HttpError(409, 'This request is not awaiting payment');
  if (doc.paymentStatus === 'PAID' || (await Payment.exists({ request: doc._id, status: 'PAID' }))) {
    throw new HttpError(409, 'This request has already been paid');
  }
  return doc;
}

// ---------- Start a real SSLCommerz payment ----------
paymentsRouter.post('/init/:requestId', authenticate, requireRole('customer'), asyncHandler(async (req, res) => {
  if (!env.SSL_STORE_ID || !env.SSL_STORE_PASSWORD) throw new HttpError(503, 'SSLCommerz is not configured on the server');
  const doc = await loadPayableRequest(req.params.requestId, req.user!.id);

  // old unfinished attempts are closed, so retry always works
  await Payment.updateMany({ request: doc._id, status: 'PENDING' }, { status: 'CANCELLED' });
  const amount = round2(doc.finalFee!);
  const pay = await Payment.create({
    request: doc._id, requestNumber: doc.requestNumber, customer: req.user!.id,
    tranId: newTranId(), amount, method: 'SSLCommerz', mode: 'GATEWAY', status: 'PENDING',
  });
  doc.paymentStatus = 'PENDING';
  await doc.save();

  const form = new URLSearchParams({
    store_id: env.SSL_STORE_ID, store_passwd: env.SSL_STORE_PASSWORD,
    total_amount: String(amount), currency: 'BDT', tran_id: pay.tranId,
    success_url: `${env.SERVER_URL}/api/payments/success`,
    fail_url: `${env.SERVER_URL}/api/payments/fail`,
    cancel_url: `${env.SERVER_URL}/api/payments/cancel`,
    ipn_url: `${env.SERVER_URL}/api/payments/ipn`,
    shipping_method: 'NO', product_name: `Waste collection ${doc.requestNumber}`,
    product_category: 'Service', product_profile: 'general',
    cus_name: doc.customerName || 'Customer', cus_email: doc.customerEmail || 'customer@example.com',
    cus_add1: doc.address, cus_city: doc.city || 'Dhaka', cus_country: 'Bangladesh',
    cus_phone: doc.customerPhone || '01700000000',
  });
  const r = await fetch(`${GATEWAY}/gwprocess/v4/api.php`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form,
  });
  const data: any = await r.json().catch(() => ({}));
  if (!data?.GatewayPageURL) {
    pay.status = 'FAILED';
    pay.gatewayResponse = { reason: data?.failedreason || 'No gateway URL' };
    await pay.save();
    doc.paymentStatus = 'FAILED';
    await doc.save();
    throw new HttpError(502, data?.failedreason || 'Could not start the payment session');
  }
  res.json({ success: true, data: { url: data.GatewayPageURL, tranId: pay.tranId } });
}));

// ---------- Server-side verification with SSLCommerz ----------
async function verifyAndConfirm(tranId: string, valId: string) {
  const pay = await Payment.findOne({ tranId });
  if (!pay) return { ok: false, code: 'unknown' };
  if (pay.status === 'PAID') return { ok: true, code: 'already', pay }; // duplicate callback

  const url = `${GATEWAY}/validator/api/validationserverAPI.php?val_id=${encodeURIComponent(valId)}` +
    `&store_id=${encodeURIComponent(env.SSL_STORE_ID)}&store_passwd=${encodeURIComponent(env.SSL_STORE_PASSWORD)}&format=json`;
  const v: any = await fetch(url).then((r) => r.json()).catch(() => null);

  const valid = v && ['VALID', 'VALIDATED'].includes(v.status) && v.tran_id === pay.tranId &&
    v.currency_type === 'BDT' && Math.abs(Number(v.amount) - pay.amount) < 0.01;
  if (!valid) {
    if (pay.status === 'PENDING') {
      pay.status = 'FAILED'; pay.gatewayResponse = v || { error: 'verification failed' };
      await pay.save();
      await CollectionRequest.updateOne({ _id: pay.request, paymentStatus: { $ne: 'PAID' } }, { paymentStatus: 'FAILED' });
    }
    return { ok: false, code: 'invalid' };
  }

  try {
    // only a PENDING payment can become PAID; the unique partial index blocks a 2nd PAID per request
    const claimed = await Payment.findOneAndUpdate(
      { _id: pay._id, status: 'PENDING' },
      { status: 'PAID', verified: true, valId, bankTranId: v.bank_tran_id, cardType: v.card_type, paidAt: new Date(), gatewayResponse: v },
      { new: true }
    );
    if (!claimed) return { ok: true, code: 'already', pay };
    await markRequestPaid(pay.request, pay.customer, pay.amount);
    return { ok: true, code: 'paid', pay: claimed };
  } catch (e: any) {
    if (e?.code === 11000) return { ok: true, code: 'already', pay };
    throw e;
  }
}

// SSLCommerz posts to these URLs (browser redirect) - GET is also accepted.
paymentsRouter.all('/success', asyncHandler(async (req, res) => {
  const p = { ...(req.query as any), ...(req.body || {}) };
  if (!p.tran_id || !p.val_id) return clientRedirect(res, 'failed');
  const r = await verifyAndConfirm(String(p.tran_id), String(p.val_id));
  clientRedirect(res, r.ok ? 'success' : 'failed', String(p.tran_id));
}));

async function closeAttempt(tranId: string, status: 'FAILED' | 'CANCELLED') {
  const pay = await Payment.findOneAndUpdate({ tranId, status: 'PENDING' }, { status });
  if (pay) {
    // a failed/cancelled attempt never marks the request as paid; customer can retry
    await CollectionRequest.updateOne(
      { _id: pay.request, paymentStatus: { $ne: 'PAID' } },
      { paymentStatus: status === 'FAILED' ? 'FAILED' : 'UNPAID' }
    );
  }
}
paymentsRouter.all('/fail', asyncHandler(async (req, res) => {
  const t = String({ ...(req.query as any), ...(req.body || {}) }.tran_id || '');
  if (t) await closeAttempt(t, 'FAILED');
  clientRedirect(res, 'failed', t);
}));
paymentsRouter.all('/cancel', asyncHandler(async (req, res) => {
  const t = String({ ...(req.query as any), ...(req.body || {}) }.tran_id || '');
  if (t) await closeAttempt(t, 'CANCELLED');
  clientRedirect(res, 'cancelled', t);
}));

// Server-to-server notification from SSLCommerz (same verification, no redirect)
paymentsRouter.post('/ipn', asyncHandler(async (req, res) => {
  const p = req.body || {};
  if (p.tran_id && p.val_id && ['VALID', 'VALIDATED'].includes(p.status)) {
    await verifyAndConfirm(String(p.tran_id), String(p.val_id));
  }
  res.json({ received: true });
}));

// ---------- DEMO payment (simulated). Only works when DEMO_PAYMENT=true ----------
paymentsRouter.post('/demo/:requestId', authenticate, requireRole('customer'), asyncHandler(async (req, res) => {
  if (!env.DEMO_PAYMENT) throw new HttpError(403, 'Demo payment is disabled');
  const doc = await loadPayableRequest(req.params.requestId, req.user!.id);
  await Payment.updateMany({ request: doc._id, status: 'PENDING' }, { status: 'CANCELLED' });
  const amount = round2(doc.finalFee!);
  try {
    await Payment.create({
      request: doc._id, requestNumber: doc.requestNumber, customer: req.user!.id,
      tranId: `DEMO-${newTranId()}`, amount, method: 'DEMO (simulated)', mode: 'DEMO',
      status: 'PAID', verified: false, paidAt: new Date(), gatewayResponse: { note: 'Simulated payment. Not verified by SSLCommerz.' },
    });
  } catch (e: any) {
    if (e?.code === 11000) throw new HttpError(409, 'This request has already been paid');
    throw e;
  }
  await markRequestPaid(doc._id, req.user!.id, amount);
  res.json({ success: true, message: 'Demo payment recorded (simulated, not a real transaction)' });
}));

paymentsRouter.get('/config', (_req, res) => {
  res.json({ success: true, data: { gatewayConfigured: !!(env.SSL_STORE_ID && env.SSL_STORE_PASSWORD), demoEnabled: env.DEMO_PAYMENT } });
});
