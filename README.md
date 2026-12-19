# ♻️ Smart Waste Server

Backend API for the **Smart Waste Collection & Recycling Platform**. It handles authentication data, waste pickup requests, payments, uploads, and the AI assistant for the Admin, Operator, and Customer roles.

## 🔗 Links

- **Live API:** https://smart-waste-server-one.vercel.app
- **Server Repository:** https://github.com/mbhnahid2024-dot/smart-waste-server
- **Client Repository:** https://github.com/mbhnahid2024-dot/smart-waste-client
- **Live Client:** https://smart-waste-client-seven.vercel.app

## ✨ Features

- Role-based access control (Admin, Operator, Customer)
- Waste pickup request management
- Recycling and collection tracking
- Online payment with Stripe Checkout (test mode)
- Image upload with Cloudinary
- AI assistant powered by Google Gemini
- Secure REST API with validation and error handling

## 🛠️ Tech Stack

- Node.js
- Express.js
- TypeScript
- MongoDB Atlas
- Mongoose
- Stripe
- Cloudinary
- Google Gemini API
- Deployed on Vercel

## 📁 Project Structure

```
smart-waste-server/
├── src/
│   ├── app.ts
│   ├── server.ts
│   ├── config/
│   ├── middlewares/
│   ├── models/
│   ├── routes/
│   ├── controllers/
│   └── utils/
├── package.json
├── tsconfig.json
├── vercel.json
└── README.md
```

## ⚙️ Environment Variables

Create a `.env` file in the root folder:

```env
PORT=5000
MONGODB_URI=your_mongodb_atlas_connection_string
CLIENT_URL=http://localhost:3000
JWT_SECRET=your_secret_key
STRIPE_SECRET_KEY=your_stripe_test_secret_key
STRIPE_WEBHOOK_SECRET=your_stripe_webhook_secret
CLOUDINARY_CLOUD_NAME=your_cloud_name
CLOUDINARY_API_KEY=your_api_key
CLOUDINARY_API_SECRET=your_api_secret
GEMINI_API_KEY=your_gemini_api_key
```

> ⚠️ Never upload your real `.env` file to GitHub.

## 🚀 Run Locally

```powershell
git clone https://github.com/mbhnahid2024-dot/smart-waste-server.git
cd smart-waste-server
npm install
npm run dev
```

The server will start at `http://localhost:5000`.

## 📦 Build for Production

```powershell
npm run build
npm start
```

## 🔌 Main API Routes

| Method | Route                    | Description                    |
| ------ | ------------------------ | ------------------------------ |
| GET    | `/`                      | Server health check            |
| POST   | `/api/pickups`           | Create a pickup request        |
| GET    | `/api/pickups`           | Get pickup requests            |
| PATCH  | `/api/pickups/:id`       | Update pickup status           |
| POST   | `/api/payments/checkout` | Create Stripe checkout session |
| POST   | `/api/upload`            | Upload an image                |
| POST   | `/api/ai/chat`           | Ask the AI assistant           |

> Route names may differ slightly. Check the `src/routes` folder for the exact list.

## 👤 User Roles

- **Admin:** manages users, operators, requests, and reports
- **Operator:** handles assigned collections and updates status
- **Customer:** creates pickup requests and pays online

## 🌐 Deployment

The server is deployed on **Vercel**:
https://smart-waste-server-one.vercel.app

## 👨‍💻 Author

**MD Belal Hossain Nahid**
GitHub: [mbhnahid2024-dot](https://github.com/mbhnahid2024-dot)
