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

// Health check: does not require MongoDB
app.get("/", (_req, res) => {
  res.json({
    name: "Smart Waste Server",
    status: "ok",
  });
});

// Stripe webhook requires raw request body
app.post(
  "/api/payments/webhook",
  express.raw({ type: "application/json" }),
  async (req, res, next) => {
    try {
      await connectDB();
      next();
    } catch (error) {
      next(error);
    }
  },
  stripeWebhook,
);

app.use(express.json({ limit: "1mb" }));

// Connect MongoDB before API routes
app.use("/api", async (_req, _res, next) => {
  try {
    await connectDB();
    next();
  } catch (error) {
    next(error);
  }
});

app.use("/api", api);

app.use((_req, res) => {
  res.status(404).json({
    success: false,
    message: "Route not found",
  });
});

app.use(errorHandler);
