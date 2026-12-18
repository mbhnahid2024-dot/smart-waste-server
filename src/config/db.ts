import mongoose from 'mongoose';
import { env } from './env';

let connecting: Promise<typeof mongoose> | null = null;

// Cached connection (important for Vercel serverless)
export async function connectDB() {
  if (mongoose.connection.readyState === 1) return mongoose;
  if (!env.MONGODB_URI) throw new Error('MONGODB_URI is not set');
  if (!connecting) connecting = mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
  try {
    return await connecting;
  } catch (e) {
    connecting = null;
    throw e;
  }
}

// Better Auth stores users in the "user" collection of the same database.
export const usersCol = () => mongoose.connection.collection('user');
