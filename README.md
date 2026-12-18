# Smart Waste Server

Express + TypeScript + Mongoose API for the Smart Waste Collection & Recycling Platform.

## Setup
1. `npm install`
2. Copy `.env.example` to `.env` and fill the values.
3. `npm run seed` (categories, areas, recycling centers)
4. `npm run dev` -> http://localhost:5000/api/health

## Admin
Register normally on the frontend, then run `npm run make-admin -- you@email.com`.

## Auth
The frontend (Better Auth + JWT plugin) issues JWTs. This API verifies them with the frontend JWKS
(`AUTH_JWKS_URL`) and re-reads the user's role from MongoDB on every request.

## Main endpoints
Public: `GET /api/categories`, `GET /api/areas`
Customer: `/api/customer/*`, Operator: `/api/operator/*`, Admin: `/api/admin/*`
Payments: `/api/payments/*`, AI: `POST /api/ai/chat`, Upload: `POST /api/upload`, Notifications: `/api/notifications`
