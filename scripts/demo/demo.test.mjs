import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { createClient } from "@supabase/supabase-js";
import { assertLocalDemo, DEMO_CODE, DEMO_PEOPLE, isDemoPhone, isLocalDemo, shouldRefuseDemoLogin } from "./local-only-check.mjs";
import { seedDemoData } from "./seed.mjs";
import { runMigrations, startLocalStack } from "./start.mjs";

/*
  npm run demo:test. The safety rule, then the whole local demo on a temporary database (its own folder and
  ports, so a running demo isn't touched). Never connects to anything but this computer.
*/

const PROJECT_FOLDER = path.resolve(import.meta.dirname, "../..");
const LOCAL = { NODE_ENV: "development", DATABASE_URL: "postgresql://postgres:secret-word@127.0.0.1:54322/postgres", NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" };
const REMOTE_DATABASE = "postgresql://postgres:secret-word@db.example.supabase.co:5432/postgres";
const [OWNER, MANAGER, AGENT, CUSTOMER] = DEMO_PEOPLE.map((person) => person.mobileNumber);

describe("the local-only rule", () => {
  test("local development is allowed, by every local name", () => {
    for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
      assert.equal(isLocalDemo({ ...LOCAL, DATABASE_URL: `postgres://a:b@${host}:5432/x`, NEXT_PUBLIC_SUPABASE_URL: `http://${host}:54321` }), true, host);
    }
  });

  const refused = {
    "production, even with a local database": { NODE_ENV: "production" },
    "a remote database in development": { DATABASE_URL: REMOTE_DATABASE },
    "a remote Supabase with a local database": { NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co" },
    "a missing DATABASE_URL": { DATABASE_URL: undefined },
    "an empty DATABASE_URL": { DATABASE_URL: "" },
    "an unreadable DATABASE_URL": { DATABASE_URL: "not an address" },
    "a missing Supabase address": { NEXT_PUBLIC_SUPABASE_URL: undefined },
    "a name that only starts like localhost": { DATABASE_URL: "postgres://a:b@localhost.example.com/x" },
    "localhost as the user name": { DATABASE_URL: "postgres://localhost:b@db.example.com/x" },
    "a remote host hidden in ?host=": { DATABASE_URL: "postgres://a:b@localhost/x?host=db.example.com" },
    "a second, remote host": { DATABASE_URL: "postgres://a:b@localhost,db.example.com/x" },
  };
  for (const [name, change] of Object.entries(refused)) {
    test(`refused: ${name}`, () => assert.equal(isLocalDemo({ ...LOCAL, ...change }), false));
  }

  test("commands stop on a remote database, naming the host but never the password", () => {
    assert.throws(() => assertLocalDemo({ ...LOCAL, DATABASE_URL: REMOTE_DATABASE }, "add demo data"), (error) => {
      assert.match(error.message, /db\.example\.supabase\.co/);
      assert.doesNotMatch(error.message, /secret-word|postgresql:\/\//);
      return true;
    });
  });

  test("seed and migrate stop before using a database that isn't local", async () => {
    const db = { query: () => assert.fail("the database was used") };
    for (const env of [{ ...LOCAL, DATABASE_URL: REMOTE_DATABASE }, { ...LOCAL, NODE_ENV: "production" }]) {
      await assert.rejects(seedDemoData(db, env, PROJECT_FOLDER), /Stopped/);
      await assert.rejects(runMigrations(db, env), /Stopped/);
    }
  });

  test("demo logins are refused in production and on a remote database, real numbers never", () => {
    for (const phone of [OWNER, `91${OWNER}`, `+91${OWNER}`]) {
      assert.equal(isDemoPhone(phone), true);
      assert.equal(shouldRefuseDemoLogin(phone, { ...LOCAL, NODE_ENV: "production" }), true);
      assert.equal(shouldRefuseDemoLogin(phone, { ...LOCAL, NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co" }), true);
      assert.equal(shouldRefuseDemoLogin(phone, LOCAL), false);
    }
    for (const phone of ["919876543210", "", undefined]) assert.equal(shouldRefuseDemoLogin(phone, { NODE_ENV: "production" }), false);
  });
});

describe("the local demo", () => {
  let stack, folder;
  const visitor = () => createClient(stack.env.NEXT_PUBLIC_SUPABASE_URL, stack.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  async function logIn(mobileNumber) {
    const client = visitor();
    assert.equal((await client.auth.signInWithOtp({ phone: `+91${mobileNumber}` })).error, null);
    const { error } = await client.auth.verifyOtp({ phone: `+91${mobileNumber}`, token: DEMO_CODE, type: "sms" });
    assert.equal(error, null);
    return client;
  }
  const event = { name: "Test", guest_limit: 5, starts_at: "2030-01-01T10:00:00+05:30", place: "Farm" };

  before(async () => {
    folder = mkdtempSync(path.join(os.tmpdir(), "chiranvi-demo-test-"));
    stack = await startLocalStack({ folder, ports: { supabase: 54421, database: 54422, api: 54423 } });
  });
  after(async () => {
    await stack?.stop();
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  });

  test("one login per role, and none of the real team", async () => {
    const { rows } = await stack.db.query("select mobile_number, role_id from public.staff_members order by mobile_number");
    assert.deepEqual(rows, [{ mobile_number: OWNER, role_id: "owner" }, { mobile_number: MANAGER, role_id: "manager" }, { mobile_number: AGENT, role_id: "delivery-agent" }]);
  });

  test("running the seed and migrations again adds nothing", async () => {
    const counts = async () => (await stack.db.query(
      `select (select count(*) from auth.users) users, (select count(*) from public.staff_members) staff, (select count(*) from public.customers) customers,
              (select count(*) from public.addresses) addresses, (select count(*) from public.product_pages) pages, (select count(*) from public.product_cards) cards,
              (select count(*) from public.events) events, (select count(*) from public.event_guests) guests`)).rows[0];
    const first = await counts();
    assert.ok(Number(first.pages) > 20 && Number(first.cards) > 10);
    await seedDemoData(stack.db, stack.env, PROJECT_FOLDER);
    assert.equal(await runMigrations(stack.db, stack.env), 0);
    assert.deepEqual(await counts(), first);
  });

  test("wrong codes and real numbers can't log in", async () => {
    await visitor().auth.signInWithOtp({ phone: `+91${OWNER}` });
    assert.ok((await visitor().auth.verifyOtp({ phone: `+91${OWNER}`, token: "000000", type: "sms" })).error);
    assert.ok((await visitor().auth.signInWithOtp({ phone: "+919876543210" })).error);
  });

  test("the database's rules decide who sees and adds events", async () => {
    const [owner, manager, customer] = await Promise.all([logIn(OWNER), logIn(MANAGER), logIn(CUSTOMER)]);
    for (const client of [owner, manager]) assert.equal((await client.from("events").insert(event)).error, null);
    assert.ok((await customer.from("events").insert(event)).error);
    assert.deepEqual((await customer.from("events").select()).data, []);
    assert.ok((await visitor().from("events").select()).error);
    const { data } = await owner.from("events").select("*, event_guests(*)").eq("name", "Demo farm day");
    assert.equal(data[0].event_guests.length, 1);
  });

  test("the login renews, knows the person and ends at logout", async () => {
    const client = await logIn(CUSTOMER);
    assert.equal((await client.auth.refreshSession()).error, null);
    assert.equal((await client.auth.getClaims()).data.claims.phone, `91${CUSTOMER}`);
    const { access_token: oldToken } = (await client.auth.getSession()).data.session;
    await client.auth.signOut({ scope: "local" });
    assert.ok((await visitor().auth.getUser(oldToken)).error);
  });

  test("the owner's PIN works and counts as a fresh password check", async () => {
    const client = visitor();
    assert.ok((await client.auth.signInWithPassword({ phone: `+91${OWNER}`, password: "999999" })).error);
    assert.equal((await client.auth.signInWithPassword({ phone: `+91${OWNER}`, password: DEMO_CODE })).error, null);
    assert.equal((await client.rpc("has_recent_password_check")).data, true);
  });

  test("leave documents: own folder only, opened by the person and the team's owner", async () => {
    const [owner, agent, customer] = await Promise.all([logIn(OWNER), logIn(AGENT), logIn(CUSTOMER)]);
    const file = new Blob(["%PDF-demo"], { type: "application/pdf" });
    const document = `${AGENT}/${crypto.randomUUID()}.pdf`;
    const documents = (client) => client.storage.from("leave-documents");
    assert.ok((await documents(customer).upload(document, file)).error);
    assert.equal((await documents(agent).upload(document, file)).error, null);
    assert.ok((await documents(customer).createSignedUrl(document, 60)).error);
    const { data, error } = await documents(owner).createSignedUrl(document, 60);
    assert.equal(error, null);
    assert.equal(await (await fetch(data.signedUrl)).text(), "%PDF-demo");
    assert.equal((await fetch(data.signedUrl.slice(0, -3))).ok, false);
  });

  test("another website in the same browser can't use it", async () => {
    const answer = await fetch(`${stack.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/user`, { headers: { origin: "https://example.com" } });
    assert.equal(answer.status, 403);
  });
});
