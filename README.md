# MandiLens
A prototype that helps farmers compare take-home earnings, sell together and follow an order.

## Features
- Login and account registration (Phone/Email + Password + Role) with session persistence
- Backend API (`/api/health`, `/api/auth`, `/api/state`) using Vercel Functions and Firebase Cloud Firestore + Firebase Auth (REST API)
- Net take-home comparison across mandis with Google Maps locations
- Local cold stores directory with contact details, Google Maps locations, and monthly storage estimator
- Grade-wise harvest pools and demo buyer bids
- Transport and order tracking (persisted to Firestore when Firebase credentials are configured, with Demo Mode fallback)
- On-device crop photo check and spoken guide using device voices
- Screen text in English, Hindi, Marathi, Gujarati and Odia

## Database setup (Firebase Spark free tier + Vercel)
- Firebase Project ID: `mandilens-ps04-825` (Cloud Firestore in `asia-south1`, Firebase Auth `emailPassword` & `anonymous`)
- Configured in Vercel Project Environment Variables: `FIREBASE_PROJECT_ID` and `FIREBASE_API_KEY`.
- `firestore.rules` enforces user-owned writes on `mandilens_users/{uid}` and authenticated writes on `mandilens_state` & `mandilens_audit`.

## Note
Prices, buyers, vehicles and payments are sample data.
Voice features depend on the browser and device.
Crop photo analysis runs locally on-device in the browser; a sample report is also available.

## Built with
HTML, JavaScript, React, htm, Tailwind CSS, Vercel Functions, Firebase Auth, and Firebase Cloud Firestore
