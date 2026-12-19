import mongoose from 'mongoose';
import { connectDB, usersCol } from '../config/db';

// Usage: npm run make-admin -- you@email.com
// Step 1: register normally on the website. Step 2: run this to promote that account.
(async () => {
  const email = (process.argv[2] || '').trim().toLowerCase();
  if (!email) { console.error('Usage: npm run make-admin -- you@email.com'); process.exit(1); }
  await connectDB();
  const r = await usersCol().updateOne({ email }, { $set: { role: 'admin', isActive: true } });
  console.log(r.matchedCount ? `Done: ${email} is now an admin.` : `No user found with email ${email}. Register on the website first.`);
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
