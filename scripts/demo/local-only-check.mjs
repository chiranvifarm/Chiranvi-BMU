/*
  The one safety rule of the local demo: demo data and demo logins exist only on a database on this computer.
  Used by the demo scripts (scripts/demo), the demo account list (app/api/demo-accounts) and the login check
  before every page (lib/supabase/proxy.ts).
  Both addresses must be local: the website itself talks to NEXT_PUBLIC_SUPABASE_URL, the scripts to
  DATABASE_URL. Missing or unreadable counts as not local. There is no setting that skips this.
*/

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]", "::1"];

/** The address's host, or null when it is missing or can't be read. Never the password. */
function hostOf(/** @type {string | undefined} */ address, /** @type {string[]} */ protocols) {
  try {
    const url = new URL(address ?? "");
    if (!protocols.includes(url.protocol) || !url.hostname) return null;
    // Postgres also takes the host from "?host=", which would win over the one in front
    if (url.searchParams.has("host") || url.searchParams.has("hostaddr")) return null;
    return url.hostname.toLowerCase();
  } catch {
    return null;
  }
}

const databaseHost = (/** @type {Env} */ env) => hostOf(env.DATABASE_URL, ["postgres:", "postgresql:"]);
const supabaseHost = (/** @type {Env} */ env) => hostOf(env.NEXT_PUBLIC_SUPABASE_URL, ["http:", "https:"]);

/** @typedef {Record<string, string | undefined>} Env */

/** True only in development, with the database and Supabase both on this computer. */
export function isLocalDemo(/** @type {Env} */ env) {
  return (
    env.NODE_ENV !== "production" &&
    LOCAL_HOSTS.includes(databaseHost(env) ?? "") &&
    LOCAL_HOSTS.includes(supabaseHost(env) ?? "")
  );
}

/** Stops a command that would change a database which isn't local. Shows the hosts only. */
export function assertLocalDemo(/** @type {Env} */ env, /** @type {string} */ action) {
  if (isLocalDemo(env)) return;
  throw new Error(
    `Stopped: "${action}" only runs on a local database in development. ` +
      `NODE_ENV: ${env.NODE_ENV ?? "not set"}, database host: ${databaseHost(env) ?? "missing or unreadable"}, ` +
      `Supabase host: ${supabaseHost(env) ?? "missing or unreadable"}.`,
  );
}

// ---------- Demo people ----------

// Every demo number starts with 50000000. Indian mobile numbers start with 6 to 9, so none is a real person's.
export const DEMO_PEOPLE = [
  { role: "Owner", name: "Demo Owner", mobileNumber: "5000000001" },
  { role: "Manager", name: "Demo Manager", mobileNumber: "5000000002" },
  { role: "Delivery agent", name: "Demo Agent", mobileNumber: "5000000003" },
  { role: "Customer", name: "Demo Customer", mobileNumber: "5000000004" },
];

// The login code (and the demo owner's PIN). Only the local login server accepts it.
export const DEMO_CODE = "123456";

/** "5000000001", "915000000001" or "+915000000001" */
export function isDemoPhone(/** @type {unknown} */ phone) {
  return typeof phone === "string" && /^(\+?91)?50000000\d\d$/.test(phone);
}

/** A demo number's login is refused everywhere except on a local demo. */
export function shouldRefuseDemoLogin(/** @type {unknown} */ phone, /** @type {Env} */ env) {
  return isDemoPhone(phone) && !isLocalDemo(env);
}
