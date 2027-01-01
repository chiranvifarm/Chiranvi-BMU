# Dairy Store

Next.js + React + TypeScript + Tailwind CSS + Supabase starter for a dairy products e-commerce website.

## Stack
- Next.js App Router
- React
- TypeScript
- Tailwind CSS v4
- Supabase (database + authentication)

## Structure
- `app/` — routes, pages and API endpoints
- `components/` — reusable UI, layout and product components
- `lib/` — infrastructure/helpers such as Supabase clients
- `services/` — business/data-access operations
- `hooks/` — reusable React hooks
- `store/` — client-side application state
- `types/` — shared TypeScript types
- `validations/` — input validation schemas
- `supabase/` — database migrations and seed files
- `public/` — static assets

## Start: the local demo

Needs Node.js 22.18 or newer. No Docker and no Supabase account.

```
npm install
npm run demo
```

Open http://localhost:3000/login, choose a demo login and enter the code `123456`. No message is sent.

| Login | Number |
| --- | --- |
| Owner (PIN `123456`) | 5000000001 |
| Manager | 5000000002 |
| Delivery agent | 5000000003 |
| Customer | 5000000004 |

Any other number from 5000000000 to 5000000099 logs in as a new customer.

- `npm run demo` starts a database on your computer, runs new migrations, adds the demo data and opens the website. Your changes are kept for next time. Ctrl+C stops it.
- `npm run demo:reset` starts again with an empty demo database.
- `npm run demo:test` tests the safety rule and the demo.

The demo ignores the Supabase addresses in any `.env` file. **`npm run dev` does not:** it uses whatever database `.env` or `.env.local` names.

The database and its rules are real. Login and leave documents are small local imitations, so check changes to those on real Supabase before going live. Payments need Razorpay test keys.

## Live site

Set these only in Vercel → Settings → Environment Variables: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `GUPSHUP_API_KEY`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, and `SITE_IS_LIVE` on launch day.

Never:
- put live values in a file on your computer, or commit an `.env` file
- run `scripts/demo/setup.sql` on Supabase
- add a setting that skips the check in `scripts/demo/local-only-check.mjs`
- add demo numbers (50000 000xx) to the live database
