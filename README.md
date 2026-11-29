# MandiLens
A prototype that helps farmers compare take-home earnings, sell together and follow an order.

## Features
- Login and account registration (Phone/Email + Password + Role) with session persistence
- Backend API (`/api/health`, `/api/auth`, `/api/state`) using Vercel Functions and Neon Postgres (`@neondatabase/serverless`)
- Net take-home comparison across mandis with Google Maps locations
- Grade-wise harvest pools and demo buyer bids
- Transport and order tracking (persisted to Postgres when `DATABASE_URL` is configured, with Demo Mode fallback)
- On-device crop photo check and spoken guide using device voices
- Screen text in English, Hindi, Marathi, Gujarati and Odia

## Database setup (Vercel)
Connect **Neon Postgres** from the Vercel Marketplace (or set `DATABASE_URL` in Project Settings -> Environment Variables). Tables (`mandilens_users`, `mandilens_sessions`, `mandilens_state`, `mandilens_audit`) are created automatically on first request.

## Note
Prices, buyers, vehicles and payments are sample data.
Voice features depend on the browser and device.
Crop photo analysis runs locally on-device in the browser; a sample report is also available.

## Built with
HTML, JavaScript, React, htm, Tailwind CSS, Vercel Functions, and Neon Postgres (`@neondatabase/serverless`)
