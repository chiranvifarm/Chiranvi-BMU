import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { assertLocalDemo, DEMO_CODE, isDemoPhone } from "./local-only-check.mjs";

/*
  LOCAL DEMO ONLY: stands in for a Supabase project on this computer, so the website's code stays the same.
    /auth/v1     a small imitation of Supabase's login: only the calls this website makes. Only demo numbers
                 can log in, with the code 123456; no message is ever sent.
    /rest/v1     passed on to PostgREST, the program Supabase itself uses: the database's real rules decide
    /storage/v1  a small imitation of file storage, for the leave documents only
  Listens on 127.0.0.1 only. Logins and documents need a last check on real Supabase before going live.
*/

const LOGIN_SECONDS = 3600;
const MAX_BODY_BYTES = 6 * 1024 * 1024; // a leave document is at most 5 MB
const DOCUMENT_TYPES = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", pdf: "application/pdf" };
// "5000000003/<uuid>.pdf": the only kind of path the website makes
const DOCUMENT_PATH = /^leave-documents\/((\d{10})\/[0-9a-f-]{36}\.(jpg|jpeg|png|webp|pdf))$/;

class Problem extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const now = () => Math.floor(Date.now() / 1000);

export function signToken(claims, secret) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const body = `${part({ alg: "HS256", typ: "JWT" })}.${part(claims)}`;
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
}

function readToken(token, secret) {
  const [header, payload, signature] = (token ?? "").split(".");
  if (!signature) return null;
  const expected = createHmac("sha256", secret).update(`${header}.${payload}`).digest();
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
  return claims.exp > now() ? claims : null;
}

const isLocalName = (host) => ["localhost", "127.0.0.1", "[::1]"].includes(host);

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new Problem(413, "too_large", "Too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(request) {
  const body = await readBody(request);
  try {
    return body.length ? JSON.parse(body.toString()) : {};
  } catch {
    throw new Problem(400, "bad_json", "Unreadable request");
  }
}

// env: the demo's addresses (checked first); db: a client on the local database
export async function startLoginServer({ env, db: client, port, apiPort, jwtSecret, documentsFolder }) {
  assertLocalDemo(env, "start the demo login server");

  // One database connection: each question waits for the one before it
  let lastQuery = Promise.resolve();
  const db = {
    query: (...question) => {
      const answer = lastQuery.then(() => client.query(...question));
      lastQuery = answer.catch(() => {});
      return answer;
    },
  };

  const showUser = (user) => ({
    id: user.id,
    aud: "authenticated",
    role: "authenticated",
    email: user.email ?? "",
    phone: user.phone,
    phone_confirmed_at: user.created_at,
    last_sign_in_at: user.last_sign_in_at,
    app_metadata: { provider: "phone", providers: ["phone"] },
    user_metadata: {},
    identities: [],
    created_at: user.created_at,
    updated_at: user.updated_at,
    is_anonymous: false,
  });

  const findUser = async (column, value) => (await db.query(`select * from auth.users where ${column} = $1`, [value])).rows[0];

  function sessionAnswer(user, session) {
    const claims = {
      iss: `http://127.0.0.1:${port}/auth/v1`, sub: user.id, aud: "authenticated", role: "authenticated", phone: user.phone, email: user.email ?? "",
      session_id: session.id, amr: session.amr, is_anonymous: false, iat: now(), exp: now() + LOGIN_SECONDS,
    };
    return {
      access_token: signToken(claims, jwtSecret), token_type: "bearer", expires_in: LOGIN_SECONDS, expires_at: claims.exp,
      refresh_token: session.refresh_token, user: showUser(user),
    };
  }

  async function logIn(userId, method) {
    const user = (await db.query("update auth.users set last_sign_in_at = now() where id = $1 returning *", [userId])).rows[0];
    const session = await db.query("insert into local_demo.sessions (user_id, refresh_token, amr) values ($1, $2, $3) returning *", [
      userId, randomBytes(24).toString("base64url"), JSON.stringify([{ method, timestamp: now() }]),
    ]);
    return sessionAnswer(user, session.rows[0]);
  }

  // The logged-in person of a request; their session must not have been logged out
  async function whoIs(request) {
    const claims = readToken(request.headers.authorization?.replace(/^Bearer /i, ""), jwtSecret);
    const user = claims?.session_id
      ? (await db.query("select u.* from auth.users u join local_demo.sessions s on s.user_id = u.id where s.id = $1", [claims.session_id])).rows[0]
      : null;
    if (!user) throw new Problem(403, "session_not_found", "Not logged in");
    return { user, sessionId: claims.session_id };
  }

  function demoPhone(phone) {
    if (!isDemoPhone(phone)) throw new Problem(400, "sms_send_failed", "The local demo only logs in demo numbers (50000 000xx)");
    return phone.replace("+", "");
  }

  async function answerLogin(request, route, query) {
    if (route === "POST /otp") {
      const { phone } = await readJson(request);
      // A demo number without a login yet becomes a new customer, like on the real site
      await db.query("insert into auth.users (phone) values ($1) on conflict (phone) do nothing", [demoPhone(phone)]);
      return {};
    }
    if (route === "POST /verify") {
      const { phone, token, type } = await readJson(request);
      const wrongCode = new Problem(403, "otp_expired", "Token has expired or is invalid");
      const number = demoPhone(phone);
      if (token !== DEMO_CODE) throw wrongCode;
      if (type === "phone_change") {
        const changed = await db.query("update auth.users set phone = phone_change, phone_change = null, updated_at = now() where phone_change = $1 returning id", [number]);
        if (!changed.rowCount) throw wrongCode;
        return logIn(changed.rows[0].id, "otp");
      }
      const user = await findUser("phone", number);
      if (!user || type !== "sms") throw wrongCode;
      return logIn(user.id, "otp");
    }
    if (route === "POST /token" && query.get("grant_type") === "password") {
      const { phone, password } = await readJson(request);
      const found = await db.query("select id from auth.users where phone = $1 and encrypted_password = extensions.crypt($2, encrypted_password)", [demoPhone(phone), String(password)]);
      if (!found.rowCount) throw new Problem(400, "invalid_credentials", "Invalid login credentials");
      return logIn(found.rows[0].id, "password");
    }
    if (route === "POST /token" && query.get("grant_type") === "refresh_token") {
      const { refresh_token: refreshToken } = await readJson(request);
      const session = (await db.query("select * from local_demo.sessions where refresh_token = $1", [String(refreshToken)])).rows[0];
      if (!session) throw new Problem(400, "refresh_token_not_found", "Invalid Refresh Token");
      return sessionAnswer(await findUser("id", session.user_id), session);
    }
    if (route === "GET /user") return showUser((await whoIs(request)).user);
    if (route === "PUT /user") {
      const { user } = await whoIs(request);
      const { password, phone } = await readJson(request);
      if (password) {
        await db.query("update auth.users set encrypted_password = extensions.crypt($1, extensions.gen_salt('bf')), updated_at = now() where id = $2", [String(password), user.id]);
      }
      if (phone) {
        const number = demoPhone(phone);
        if (await findUser("phone", number)) throw new Problem(422, "phone_exists", "This number already has a login");
        await db.query("update auth.users set phone_change = $1 where id = $2", [number, user.id]);
      }
      return showUser(await findUser("id", user.id));
    }
    if (route === "POST /logout") {
      const { user, sessionId } = await whoIs(request);
      const scope = query.get("scope") ?? "global";
      await db.query(
        `delete from local_demo.sessions where user_id = $1 and ($2 = 'global' or ($2 = 'local' and id = $3) or ($2 = 'others' and id <> $3))`,
        [user.id, scope, sessionId],
      );
      return null;
    }
    throw new Problem(404, "not_in_demo", "The local demo login doesn't have this. See scripts/demo/local-login-server.mjs");
  }

  // Their own folder, or (reading) someone who may see the team: the database answers that
  async function checkDocumentAccess(request, ownerMobile, isReading) {
    const { user } = await whoIs(request);
    if (user.phone === `91${ownerMobile}`) return;
    if (isReading) {
      const answer = await fetch(`http://127.0.0.1:${apiPort}/rpc/has_permission`, {
        method: "POST",
        headers: { authorization: request.headers.authorization, "content-type": "application/json" },
        body: JSON.stringify({ module: "staff", action: "view" }),
      });
      if (answer.ok && (await answer.json()) === true) return;
    }
    throw new Problem(403, "not_allowed", "Not allowed");
  }

  async function answerStorage(request, response, address) {
    const [, isSigning, documentPath] = address.pathname.match(/^\/storage\/v1\/object\/(sign\/)?(.+)$/) ?? [];
    const [, filePath, ownerMobile, extension] = decodeURIComponent(documentPath ?? "").match(DOCUMENT_PATH) ?? [];
    if (!filePath) throw new Problem(404, "not_in_demo", "The local demo only stores leave documents");
    const savedAt = path.join(documentsFolder, filePath);

    if (request.method === "POST" && isSigning) {
      await checkDocumentAccess(request, ownerMobile, true);
      const { expiresIn } = await readJson(request);
      const token = signToken({ file: filePath, exp: now() + Number(expiresIn) }, jwtSecret);
      return { signedURL: `/object/sign/leave-documents/${filePath}?token=${token}` };
    }
    if (request.method === "GET" && isSigning) {
      if (readToken(address.searchParams.get("token"), jwtSecret)?.file !== filePath) throw new Problem(400, "bad_link", "This link has expired");
      const file = await readFile(savedAt).catch(() => null);
      if (!file) throw new Problem(404, "not_found", "Not found");
      response.writeHead(200, { "content-type": DOCUMENT_TYPES[extension], "x-content-type-options": "nosniff" }).end(file);
      return undefined;
    }
    if (request.method === "POST") {
      await checkDocumentAccess(request, ownerMobile, false);
      const form = await new Response(await readBody(request), { headers: { "content-type": request.headers["content-type"] ?? "" } }).formData();
      const file = form.get("");
      if (!(file instanceof Blob)) throw new Problem(400, "no_file", "No file");
      await mkdir(path.dirname(savedAt), { recursive: true });
      await writeFile(savedAt, Buffer.from(await file.arrayBuffer()), { flag: "wx" });
      return { Id: randomUUID(), Key: `leave-documents/${filePath}` };
    }
    throw new Problem(405, "not_in_demo", "Not in the local demo");
  }

  function passToDatabaseApi(request, response, address) {
    const headers = { ...request.headers, host: `127.0.0.1:${apiPort}` };
    delete headers.origin;
    const onward = http.request(
      { host: "127.0.0.1", port: apiPort, method: request.method, path: address.pathname.slice("/rest/v1".length) + address.search, headers },
      (answer) => {
        const answerHeaders = Object.entries(answer.headers).filter(([name]) => !name.startsWith("access-control-"));
        for (const [name, value] of answerHeaders) response.setHeader(name, value);
        response.writeHead(answer.statusCode);
        answer.pipe(response);
      },
    );
    onward.on("error", () => (response.headersSent ? response.destroy() : response.writeHead(502).end()));
    request.pipe(onward);
  }

  const server = http.createServer(async (request, response) => {
    try {
      const address = new URL(request.url, `http://${request.headers.host}`);
      const origin = request.headers.origin;
      // Only pages on this computer may use it (not some other website open in the same browser)
      if (!isLocalName(address.hostname) || (origin && !isLocalName(URL.parse(origin)?.hostname))) throw new Problem(403, "not_local", "Local only");
      if (origin) {
        response.setHeader("access-control-allow-origin", origin);
        response.setHeader("access-control-expose-headers", "content-range, x-supabase-api-version");
        response.setHeader("vary", "origin");
      }
      if (request.method === "OPTIONS") {
        response.writeHead(204, {
          "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, HEAD",
          "access-control-allow-headers": request.headers["access-control-request-headers"] ?? "",
          "access-control-max-age": "600",
        }).end();
        return;
      }
      if (address.pathname.startsWith("/rest/v1/")) return passToDatabaseApi(request, response, address);
      let answer;
      if (address.pathname.startsWith("/auth/v1/")) answer = await answerLogin(request, `${request.method} ${address.pathname.slice("/auth/v1".length)}`, address.searchParams);
      else if (address.pathname.startsWith("/storage/v1/")) answer = await answerStorage(request, response, address);
      else throw new Problem(404, "not_found", "Not found");
      if (answer === undefined) return; // already sent
      if (answer === null) response.writeHead(204).end();
      else response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answer));
    } catch (error) {
      if (!(error instanceof Problem)) console.error("Local demo login server:", error);
      if (response.headersSent) return response.destroy();
      const status = error.status ?? 500;
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify({ code: status, error_code: error.code ?? "unexpected_failure", msg: error.status ? error.message : "Something went wrong" }));
    }
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(port, "127.0.0.1", resolve));
  return server;
}
