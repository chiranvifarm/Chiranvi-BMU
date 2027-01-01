import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertLocalDemo, DEMO_CODE, DEMO_PEOPLE } from "./local-only-check.mjs";

/*
  npm run demo         starts the local database, runs new migrations, adds the demo data, opens the website
  npm run demo:reset   the same, on a new empty database (deletes the local demo data first)

  Everything stays on this computer: the website is given local addresses, which win over the ones in any
  .env file. The database and its made-up passwords are kept in .local-demo/ (not in git).
*/

const PROJECT_FOLDER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DEMO_FOLDER = path.join(PROJECT_FOLDER, ".local-demo");
const PORTS = { supabase: 54321, database: 54322, api: 54323 };
const WEBSITE_PORT = 3000;

// PostgREST: kept at 14.18, as newer Windows downloads miss a file. Checksums from its GitHub release page.
const POSTGREST = "https://github.com/PostgREST/postgrest/releases/download/v14.18/postgrest-v14.18-";
const POSTGREST_FILES = {
  "win32-x64": ["windows-x86-64.zip", "f24ca175b34d1ec0f3fc6d4c778f279f70577f6b3784b19aaa321e22bc3959b9"],
  "darwin-arm64": ["macos-aarch64.tar.xz", "e38374c68b927c565b62eebfd32f7b3ce4fe8801cac41c21565a1ce7dbac85b6"],
  "darwin-x64": ["macos-x86-64.tar.xz", "2209bae7c7d4b4e5b931c24febccbdf9dcfa685112bff1a2a21bbb2cb4e5be13"],
  "linux-x64": ["linux-static-x86-64.tar.xz", "98de1c0be7787aea5f5e11a25f303ea0077634d6fc1000b687bfa825fd27d299"],
};

async function getPostgrest(toolsFolder) {
  const program = path.join(toolsFolder, process.platform === "win32" ? "postgrest.exe" : "postgrest");
  if (existsSync(program)) return program;
  const [file, checksum] = POSTGREST_FILES[`${process.platform}-${process.arch}`] ?? [];
  if (!file) throw new Error(`The local demo doesn't support this computer yet (${process.platform} ${process.arch}).`);
  console.log("First start: downloading PostgREST (about 15 MB)...");
  const answer = await fetch(POSTGREST + file);
  if (!answer.ok) throw new Error(`Couldn't download PostgREST (${answer.status}). Check your internet and try again.`);
  const download = Buffer.from(await answer.arrayBuffer());
  if (createHash("sha256").update(download).digest("hex") !== checksum) throw new Error("The PostgREST download is not the expected file. Nothing was run.");
  mkdirSync(toolsFolder, { recursive: true });
  const saved = path.join(toolsFolder, file);
  writeFileSync(saved, download);
  // Windows has its own tar, which opens .zip (Git's tar doesn't)
  const tar = process.platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
  const unpacked = spawnSync(tar, ["-xf", saved, "-C", toolsFolder]);
  rmSync(saved);
  if (unpacked.status !== 0 || !existsSync(program)) throw new Error("Couldn't unpack PostgREST.");
  return program;
}

// Connects instead of listening: on Windows a second program can listen on a port that is already in use
function checkPortIsFree(port, hint = "Is the demo already running in another terminal?") {
  return new Promise((resolve, reject) => {
    const probe = net.connect({ port, host: "localhost" });
    probe.once("connect", () => {
      probe.destroy();
      reject(new Error(`Port ${port} is in use. ${hint}`));
    });
    probe.once("error", () => resolve());
  });
}

// Made once per database: random passwords that only work on this computer
function readSecrets(folder) {
  const file = path.join(folder, "secrets.json");
  if (!existsSync(file)) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(file, JSON.stringify({ databasePassword: randomBytes(18).toString("hex"), jwtSecret: randomBytes(32).toString("hex") }));
  }
  return JSON.parse(readFileSync(file, "utf8"));
}

export async function runMigrations(db, env) {
  assertLocalDemo(env, "run migrations");
  const folder = path.join(PROJECT_FOLDER, "supabase/migrations");
  const done = new Map((await db.query("select file, checksum from local_demo.migrations")).rows.map((row) => [row.file, row.checksum]));
  let count = 0;
  for (const file of readdirSync(folder).filter((name) => name.endsWith(".sql")).sort()) {
    const sql = readFileSync(path.join(folder, file), "utf8").replaceAll("\r\n", "\n");
    const checksum = createHash("sha256").update(sql).digest("hex");
    if (done.has(file)) {
      if (done.get(file) !== checksum) console.warn(`${file} changed after it ran here. Use "npm run demo:reset" to start from the new version.`);
      continue;
    }
    await db.query("begin");
    try {
      await db.query(sql);
      await db.query("insert into local_demo.migrations (file, checksum) values ($1, $2)", [file, checksum]);
      await db.query("commit");
    } catch (error) {
      await db.query("rollback");
      throw new Error(`Migration ${file} failed: ${error.message}`);
    }
    count++;
  }
  return count;
}

// Starts the database, the web API and the login server. Answers the website's settings and how to stop.
export async function startLocalStack({ folder = DEMO_FOLDER, ports = PORTS, toolsFolder = path.join(DEMO_FOLDER, "tools"), isReset = false } = {}) {
  const databaseFolder = path.join(folder, "database");
  const documentsFolder = path.join(folder, "documents");
  const env = { NODE_ENV: process.env.NODE_ENV, NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${ports.supabase}`, DATABASE_URL: `postgresql://postgres@127.0.0.1:${ports.database}/postgres` };
  assertLocalDemo(env, isReset ? "reset the demo" : "start the demo");
  for (const port of Object.values(ports)) await checkPortIsFree(port);
  if (isReset) for (const old of [databaseFolder, documentsFolder]) rmSync(old, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });

  const program = await getPostgrest(toolsFolder);
  const { databasePassword, jwtSecret } = readSecrets(folder);
  env.DATABASE_URL = `postgresql://postgres:${databasePassword}@127.0.0.1:${ports.database}/postgres`;
  const { default: EmbeddedPostgres } = await import("embedded-postgres");
  const { signToken, startLoginServer } = await import("./local-login-server.mjs");
  const { seedDemoData } = await import("./seed.mjs");

  const databaseLog = [];
  const noteLog = (line) => databaseLog.push(String(line)) > 30 && databaseLog.shift();
  const postgres = new EmbeddedPostgres({
    databaseDir: databaseFolder, user: "postgres", password: databasePassword, port: ports.database, persistent: true,
    initdbFlags: ["--encoding=UTF8", "--locale=C"], postgresFlags: ["-c", "listen_addresses=127.0.0.1"], onLog: noteLog, onError: noteLog,
  });
  let db, api, loginServer;
  async function stop() {
    loginServer?.closeAllConnections();
    loginServer?.close();
    api?.kill();
    await db?.end().catch(() => {});
    await postgres.stop().catch(() => {});
  }

  try {
    if (!existsSync(path.join(databaseFolder, "PG_VERSION"))) {
      console.log("First start: creating the local database...");
      await postgres.initialise();
    }
    await postgres.start().catch((error) => {
      throw new Error(`The local database didn't start. ${error ?? ""}\n${databaseLog.slice(-5).join("\n")}`);
    });
    db = postgres.getPgClient("postgres", "127.0.0.1");
    db.on("error", () => {}); // the connection ends when the database stops
    await db.connect();
    if (!(await db.query("select to_regclass('local_demo.migrations') as ready")).rows[0].ready) {
      await db.query(readFileSync(path.join(PROJECT_FOLDER, "scripts/demo/setup.sql"), "utf8"));
    }
    await db.query(`alter role authenticator password '${databasePassword}'`);
    const migrationCount = await runMigrations(db, env);
    await seedDemoData(db, env, PROJECT_FOLDER);

    let apiLog = "";
    api = spawn(program, [], {
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        // Windows: PostgREST uses the database package's libpq.dll
        PATH: [path.join(PROJECT_FOLDER, "node_modules/@embedded-postgres/windows-x64/native/bin"), process.env.PATH].join(path.delimiter),
        PGRST_DB_URI: `postgresql://authenticator:${databasePassword}@127.0.0.1:${ports.database}/postgres`,
        PGRST_DB_SCHEMAS: "public", PGRST_DB_EXTRA_SEARCH_PATH: "public,extensions", PGRST_DB_ANON_ROLE: "anon", PGRST_DB_MAX_ROWS: "1000",
        PGRST_JWT_SECRET: jwtSecret, PGRST_SERVER_HOST: "127.0.0.1", PGRST_SERVER_PORT: String(ports.api),
      },
    });
    for (const output of [api.stdout, api.stderr]) output.on("data", (text) => (apiLog = (apiLog + text).slice(-2000)));
    api.on("error", (error) => (apiLog += error.message));
    let isReady = false;
    for (let tries = 0; tries < 80 && !isReady && api.exitCode === null; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 150));
      isReady = await fetch(`http://127.0.0.1:${ports.api}/product_cards?limit=1`).then((answer) => answer.ok, () => false);
    }
    if (!isReady) throw new Error(`The local web API didn't start.\n${apiLog}`);
    loginServer = await startLoginServer({ env, db, port: ports.supabase, apiPort: ports.api, jwtSecret, documentsFolder });

    const key = (role) => signToken({ iss: "local-demo", role, exp: 4102444800 }, jwtSecret);
    return { env: { ...env, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key("anon"), SUPABASE_SECRET_KEY: key("service_role") }, db, migrationCount, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

async function main() {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 18)) throw new Error(`The local demo needs Node.js 22.18 or newer (this is ${process.versions.node}).`);
  // Otherwise localhost:3000 would still be the other server, which may use the live database
  await checkPortIsFree(WEBSITE_PORT, 'Stop the website running there first (Ctrl+C in its terminal): "npm run dev" may be using the live database.');
  const stack = await startLocalStack({ isReset: process.argv.includes("--reset") });
  console.log(`\nLocal demo database ready (${stack.migrationCount} new migrations). Nothing here touches the live database.`);
  for (const person of DEMO_PEOPLE) console.log(`  ${person.role.padEnd(15)} ${person.mobileNumber}`);
  console.log(`  Login code for all: ${DEMO_CODE} (also the owner's PIN). Press Ctrl+C to stop.\n`);

  const website = spawn(process.execPath, [path.join(PROJECT_FOLDER, "node_modules/next/dist/bin/next"), "dev", "-p", String(WEBSITE_PORT)], {
    cwd: PROJECT_FOLDER, stdio: "inherit", env: { ...process.env, ...stack.env, NODE_ENV: "development" },
  });
  let isStopping = false;
  async function stopAll(exitCode) {
    if (isStopping) return;
    isStopping = true;
    website.kill();
    await stack.stop();
    process.exit(exitCode);
  }
  website.on("exit", (code) => void stopAll(code ?? 0));
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => void stopAll(0));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`\n${error.message}\n`);
    process.exit(1);
  });
}
