import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env';
import { connectDB } from './config/db';
import { api } from './routes';
import { errorHandler } from './utils/errors';

export const app = express();

app.use(helmet());
app.use(cors({ origin: env.CLIENT_URL, credentials: true }));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true })); // SSLCommerz sends form data

// Make sure MongoDB is connected before any route runs (works on Vercel too)
app.use(async (_req, _res, next) => {
  try { await connectDB(); next(); } catch (e) { next(e); }
});

app.get('/', (_req, res) => res.json({ name: 'Smart Waste Server', status: 'ok' }));
app.use('/api', api);
app.use((_req, res) => res.status(404).json({ success: false, message: 'Route not found' }));
app.use(errorHandler);
