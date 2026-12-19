import { app } from './app';
import { env } from './config/env';
import { connectDB } from './config/db';

connectDB()
  .then(() => app.listen(env.PORT, () => console.log(`Server running on http://localhost:${env.PORT}`)))
  .catch((e) => { console.error('MongoDB connection failed:', e.message); process.exit(1); });
