import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { authenticate } from '../middleware/auth';
import { env } from '../config/env';
import { Notification } from '../models/Notification';
import { Category } from '../models/Category';
import { HttpError, asyncHandler } from '../utils/errors';
import { oid, pageMeta, paging } from '../utils/helpers';
import { usersCol } from '../config/db';
import { Types } from 'mongoose';
import { cloudinaryReady, uploadBuffer } from '../utils/cloudinary';

export const miscRouter = Router();

// ---------- Current user ----------
miscRouter.get('/me', authenticate, (req, res) => {
  res.json({ success: true, data: req.user });
});

// ---------- Profile (any role). Role and email can never be changed here ----------
miscRouter.patch('/profile', authenticate, asyncHandler(async (req, res) => {
  const body = z.object({
    name: z.string().trim().min(2).max(80),
    phone: z.string().trim().regex(/^[+\d][\d\s-]{6,17}$/, 'Invalid phone number'),
    image: z.string().url().optional().or(z.literal('')),
  }).parse(req.body);
  const set: any = { name: body.name, phone: body.phone, updatedAt: new Date() };
  if (body.image !== undefined) set.image = body.image;
  await usersCol().updateOne({ _id: new Types.ObjectId(req.user!.id) } as any, { $set: set });
  res.json({ success: true, message: 'Profile updated' });
}));

// ---------- Image upload (JPG/PNG/WEBP, max 5MB) ----------
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) cb(null, true);
    else cb(new HttpError(400, 'Only JPG, PNG or WEBP images are allowed'));
  },
});
const FOLDERS = ['categories', 'profiles', 'waste', 'proofs'];

miscRouter.post('/upload', authenticate, upload.single('image'), asyncHandler(async (req, res) => {
  if (!req.file) throw new HttpError(400, 'No image uploaded (field name: image)');
  if (!cloudinaryReady()) throw new HttpError(503, 'Image hosting is not configured on the server');
  const folder = FOLDERS.includes(String(req.query.folder)) ? String(req.query.folder) : 'waste';
  if (folder === 'categories' && req.user!.role !== 'admin') throw new HttpError(403, 'Only admin can upload category images');
  let url: string;
  try {
    url = await uploadBuffer(req.file.buffer, folder);
  } catch (e: any) {
    // Cloudinary errors are plain objects, so show a clear message instead of a blank 500
    const reason = e?.message || e?.error?.message || 'unknown error';
    console.error('Cloudinary upload failed:', reason);
    throw new HttpError(502, `Image upload failed: ${reason}. Check the CLOUDINARY_* values in the server .env`);
  }
  res.status(201).json({ success: true, data: { url } });
}));

// ---------- Notifications ----------
miscRouter.get('/notifications', authenticate, asyncHandler(async (req, res) => {
  const { page, limit, skip } = paging(req.query);
  const f = { user: req.user!.id };
  const [data, total, unread] = await Promise.all([
    Notification.find(f).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Notification.countDocuments(f),
    Notification.countDocuments({ ...f, read: false }),
  ]);
  res.json({ success: true, data, unread, meta: pageMeta(total, page, limit) });
}));
miscRouter.patch('/notifications/read-all', authenticate, asyncHandler(async (req, res) => {
  await Notification.updateMany({ user: req.user!.id, read: false }, { read: true });
  res.json({ success: true });
}));
miscRouter.patch('/notifications/:id/read', authenticate, asyncHandler(async (req, res) => {
  await Notification.updateOne({ _id: oid(req.params.id), user: req.user!.id }, { read: true });
  res.json({ success: true });
}));

// ---------- Gemini AI assistant ----------
const chatSchema = z.object({
  messages: z.array(z.object({
    role: z.enum(['user', 'assistant']),
    content: z.string().trim().min(1).max(1000),
  })).min(1).max(20),
});

const BASE_INSTRUCTION = `You are EcoBot, the friendly waste management and recycling assistant of the Smart Waste Collection & Recycling Platform.
You help customers: explain waste categories, suggest the right category for an item, explain how plastic, paper, glass and metal are recycled, explain what the platform accepts, guide them through requesting a pickup, explain the collection process, and share waste-reduction tips.
Platform process: customer submits a request -> admin approves and assigns an operator -> operator schedules and collects -> final fee is calculated from actual weight -> customer pays online -> waste is sorted and recycled.
Customers request pickups from Dashboard > Request Pickup.
STRICT RULES: Never invent or guess collection records, request statuses, payments, operator assignments or platform statistics. If asked about someone's own requests or payments, tell them to open their dashboard. Only use the category list given below for accepted waste and prices. Politely decline questions unrelated to waste, recycling or this platform. Keep answers short, clear and practical.`;

miscRouter.post('/ai/chat', authenticate, asyncHandler(async (req, res) => {
  const { messages } = chatSchema.parse(req.body);
  if (!env.GEMINI_API_KEY) throw new HttpError(503, 'AI assistant is not configured on the server');
  if (messages[messages.length - 1].role !== 'user') throw new HttpError(400, 'Last message must be from the user');

  const cats = await Category.find({ isActive: true }).select('name pricePerKg examples');
  const catText = cats.length
    ? cats.map((c) => `- ${c.name}: ${c.pricePerKg} BDT per kg. Examples: ${c.examples.join(', ') || 'n/a'}`).join('\n')
    : 'No categories are currently available.';

  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${env.GEMINI_MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: `${BASE_INSTRUCTION}\n\nAccepted waste categories right now:\n${catText}` }] },
      contents: messages.map((m) => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.content }] })),
      generationConfig: { temperature: 0.5, maxOutputTokens: 600 },
    }),
  });
  const data: any = await r.json().catch(() => ({}));
  if (!r.ok) {
    const reason = data?.error?.message || `status ${r.status}`;
    console.error('Gemini error:', r.status, reason);
    if (r.status === 429) throw new HttpError(429, 'AI quota reached. Please wait a minute and try again.');
    throw new HttpError(502, `AI error: ${String(reason).slice(0, 180)}`);
  }
  const reply = data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join('') || '';
  if (!reply) throw new HttpError(502, 'The AI assistant returned an empty answer. Please rephrase.');
  res.json({ success: true, data: { reply } });
}));
