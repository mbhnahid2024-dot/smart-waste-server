import "dotenv/config";

const get = (key: string, fallback = "") => process.env[key] ?? fallback;
const clientUrl = get("CLIENT_URL", "http://localhost:3000").replace(/\/$/, "");

export const env = {
  PORT: Number(get("PORT", "5000")),
  MONGODB_URI: get("MONGODB_URI"),
  CLIENT_URL: clientUrl,
  SERVER_URL: get("SERVER_URL", "http://localhost:5000").replace(/\/$/, ""),
  JWKS_URL: get("AUTH_JWKS_URL", `${clientUrl}/api/auth/jwks`),
  JWT_ISSUER: get("JWT_ISSUER"),
  STRIPE_SECRET_KEY: get("STRIPE_SECRET_KEY"),
  STRIPE_WEBHOOK_SECRET: get("STRIPE_WEBHOOK_SECRET"),
  STRIPE_CURRENCY: get("STRIPE_CURRENCY", "bdt").toLowerCase(),
  DEMO_PAYMENT: get("DEMO_PAYMENT") === "true",
  CLOUDINARY_CLOUD_NAME: get("CLOUDINARY_CLOUD_NAME"),
  CLOUDINARY_API_KEY: get("CLOUDINARY_API_KEY"),
  CLOUDINARY_API_SECRET: get("CLOUDINARY_API_SECRET"),
  GEMINI_API_KEY: get("GEMINI_API_KEY"),
  GEMINI_MODEL: get("GEMINI_MODEL", "gemini-2.5-flash"),
};
