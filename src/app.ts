import express from "express";
import cors from "cors";
import helmet from "helmet";
import { env } from "./config/env";
import { connectDB } from "./config/db";
import { api } from "./routes";
import { stripeWebhook } from "./routes/payments";
import { errorHandler } from "./utils/errors";

export const app = express();

app.use(helmet());
app.use(cors({ origin: env.CLIENT_URL, credentials: true }));

// Stripe webhook needs the RAW body to check the signature, so it must come BEFORE express.json()
app.post(
  "/api/payments/webhook",
  express.raw({ type: "application/json" }),
  stripeWebhook,
);

app.use(express.json({ limit: "1mb" }));

// Make sure MongoDB is connected before any route runs (works on Vercel too)
app.use(async (_req, _res, next) => {
  try {
    await connectDB();
    next();
  } catch (e) {
    next(e);
  }
});

app.get("/", (_req, res) =>
  res.json({ name: "Smart Waste Server", status: "ok" }),
);
app.use("/api", api);
app.use((_req, res) =>
  res.status(404).json({ success: false, message: "Route not found" }),
);
app.use(errorHandler);

// Vercel looks for a default export in src/app.ts, so keep both the named and default export
export default app;
