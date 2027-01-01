/*
  GET /api/demo-accounts
  The demo logins shown on the login page of the local demo (npm run demo). The server checks the same rule
  as the demo data: anywhere else (the live site, or a database that isn't on this computer) the list is empty.
*/

import { DEMO_CODE, DEMO_PEOPLE, isLocalDemo } from "@/scripts/demo/local-only-check.mjs";

// Checked on every request, never saved at build time
export const dynamic = "force-dynamic";

export function GET() {
  if (!isLocalDemo(process.env)) return Response.json({ accounts: [] });
  return Response.json({ accounts: DEMO_PEOPLE, code: DEMO_CODE });
}
