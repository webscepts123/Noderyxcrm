import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseEnv } from "node:util";
import { connect as openDatabase } from "noderyx-framework";
import { CmsStore, validateLoginSlug } from "./CmsStore.js";

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_ADMINS = 20;
// Shipped in older .env.example files, so it never counts as a real password.
const PLACEHOLDER_PASSWORD = "changeme123";
const DEFAULT_PORTS = { mysql: 3306, postgres: 5432, mongo: 27017 };
const CONNECT_TIMEOUT_MS = 5000;
/** The only variables the installer writes, and so the only ones it reloads. */
const MANAGED_KEYS = [
  "APP_KEY", "APP_URL", "SITE_NAME", "SITE_URL", "CMS_ADMIN_NAME", "CMS_ADMIN_EMAIL", "CMS_ADMIN_PASSWORD",
  "DB_TYPE", "DB_HOST", "DB_PORT", "DB_USER", "DB_PASSWORD", "DB_NAME", "DATABASE_URL", "MONGODB_URL"
];

/** A problem the person installing can fix; `step` is the form step it belongs to. */
export class InstallError extends Error {
  constructor(step, message) { super(message); this.step = step; }
}

const text = (value, max = 200) => String(value ?? "").trim().slice(0, max);

/** Quote a value so that Node's .env parser reads back exactly the same string. */
export function envValue(value) {
  const plain = String(value);
  const candidates = /^[\w.:/@%+=-]*$/.test(plain) ? [plain] : [`"${plain}"`, `'${plain}'`, `\`${plain}\``];
  const match = /[\r\n]/.test(plain) ? null : candidates.find((candidate) => parseEnv(`X=${candidate}`).X === plain);
  if (match === undefined || match === null) throw new Error("This value mixes quote characters that a .env file cannot hold.");
  return match;
}

/** Set variables in .env text, leaving comments, order, and other variables alone. */
export function updateEnv(contents, values) {
  let result = contents;
  const eol = contents.includes("\r\n") ? "\r\n" : "\n";
  for (const [key, value] of Object.entries(values)) {
    const line = `${key}=${envValue(value)}`;
    const pattern = new RegExp(`^${key}=.*$`, "gm");
    if (pattern.test(result)) result = result.replace(pattern, () => line);
    else result = `${result}${result && !result.endsWith("\n") ? eol : ""}${line}${eol}`;
  }
  return result;
}

/** Validate the database step. Returns null when the site runs without one. */
export function databaseSettings(input = {}) {
  const type = text(input.type) || "none";
  if (type === "none") return null;
  if (!DEFAULT_PORTS[type]) throw new InstallError("database", "Choose MySQL, PostgreSQL, MongoDB, or no database.");
  const url = type === "mysql" ? "" : text(input.url, 2000);
  let name = text(input.name, 128);

  if (url) {
    const scheme = type === "postgres" ? /^postgres(ql)?:\/\//i : /^mongodb(\+srv)?:\/\//i;
    if (!scheme.test(url)) throw new InstallError("database", `The connection string must start with ${type === "postgres" ? "postgresql://" : "mongodb://"}.`);
    if (type === "postgres") return { env: { DB_TYPE: type, DATABASE_URL: url }, config: { type, connectionString: url } };
    name ||= decodeURIComponent(url.match(/^[^:]+:\/\/[^/]+\/([^?]+)/)?.[1] ?? "");
    if (!name) throw new InstallError("database", "Enter the database name.");
    return { env: { DB_TYPE: type, MONGODB_URL: url, DB_NAME: name }, config: { type, url, database: name } };
  }

  const host = text(input.host);
  const port = Number(text(input.port) || DEFAULT_PORTS[type]);
  const user = text(input.user, 128);
  const password = String(input.password ?? "");
  if (!/^[A-Za-z0-9._:-]+$/.test(host)) throw new InstallError("database", "Enter the database host, for example 127.0.0.1.");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new InstallError("database", "The database port must be a number from 1 to 65535.");
  if (!name) throw new InstallError("database", "Enter the database name.");
  if (!user && type !== "mongo") throw new InstallError("database", "Enter the database user.");

  const env = { DB_TYPE: type, DB_HOST: host, DB_PORT: String(port), DB_USER: user, DB_PASSWORD: password, DB_NAME: name };
  if (type === "mysql") return { env, config: { type, host, port, user, password, database: name } };
  const login = user ? `${encodeURIComponent(user)}:${encodeURIComponent(password)}@` : "";
  const address = `${host.includes(":") ? `[${host}]` : host}:${port}/${encodeURIComponent(name)}`;
  if (type === "postgres") {
    const connectionString = `postgresql://${login}${address}`;
    return { env: { ...env, DATABASE_URL: connectionString }, config: { type, connectionString } };
  }
  const mongoUrl = `mongodb://${login}${address}`;
  return { env: { ...env, MONGODB_URL: mongoUrl }, config: { type, url: mongoUrl, database: name } };
}

/** Validate every administrator row; completely empty rows are ignored. */
export function adminAccounts(input) {
  const rows = (Array.isArray(input) ? input : [])
    .map((row) => ({ name: text(row?.name, 80), email: text(row?.email).toLowerCase(), password: String(row?.password ?? "") }))
    .filter((row) => row.name || row.email || row.password);
  if (!rows.length) throw new InstallError("admins", "Add at least one administrator.");
  if (rows.length > MAX_ADMINS) throw new InstallError("admins", `Add up to ${MAX_ADMINS} administrators here; create the rest under Users.`);
  const seen = new Set();
  for (const [index, row] of rows.entries()) {
    const label = row.email || `Administrator ${index + 1}`;
    if (!row.name) throw new InstallError("admins", `${label}: enter a name.`);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) throw new InstallError("admins", `${label}: enter a valid email address.`);
    if (seen.has(row.email)) throw new InstallError("admins", `${row.email} is listed twice. Each administrator needs their own email.`);
    if (row.password.length < MIN_PASSWORD_LENGTH || row.password.length > 200) throw new InstallError("admins", `${label}: use a password of ${MIN_PASSWORD_LENGTH} to 200 characters.`);
    if (row.password === PLACEHOLDER_PASSWORD) throw new InstallError("admins", `${label}: choose a different password; that one is publicly known.`);
    seen.add(row.email);
  }
  return rows;
}

function databaseMessage(error) {
  const code = error?.code ?? error?.cause?.code;
  if (code === "ECONNREFUSED") return "Nothing answered at that host and port. Check both, and that the database server is running.";
  if (["ENOTFOUND", "EAI_AGAIN"].includes(code)) return "That database host could not be found.";
  if (code === "ETIMEDOUT" || /timeout|timed out/i.test(error?.message ?? "")) return "The database did not answer in time. Check the host, port, and firewall.";
  if (["ER_ACCESS_DENIED_ERROR", "28P01", "28000", 18, 8000, 13].includes(code)) return "The database rejected that user or password.";
  if (code === "ER_DBACCESS_DENIED_ERROR") return "That user is not allowed to use this database.";
  if (["ER_BAD_DB_ERROR", "3D000"].includes(code)) return "That database does not exist. Create it first, then try again.";
  return `Could not connect: ${error?.message || "unknown error"}`;
}

/**
 * First-run setup: writes .env and creates storage/cms.json. That file is the
 * marker for "installed", so a site that has content can never be set up again.
 */
export class Installer {
  constructor({ root = process.cwd(), connect = openDatabase } = {}) {
    this.root = root;
    this.connect = connect;
    this.storeFile = join(root, "storage", "cms.json");
    this.codeFile = join(root, "storage", ".install-code");
    this.envFile = join(root, ".env");
    this.busy = false;
  }

  get installed() { return existsSync(this.storeFile); }

  /** Hosts that provide a real administrator password in the environment skip the form. */
  get required() {
    const password = process.env.CMS_ADMIN_PASSWORD;
    return !this.installed && (!password || password === PLACEHOLDER_PASSWORD);
  }

  get hasKey() { return (process.env.APP_KEY ?? "").length >= 32; }

  /** One code per installation, shared by every worker process through storage/. */
  async setupCode() {
    await mkdir(dirname(this.codeFile), { recursive: true });
    try { await writeFile(this.codeFile, randomBytes(10).toString("hex"), { flag: "wx", mode: 0o600 }); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
    return (await readFile(this.codeFile, "utf8")).trim();
  }

  async checkCode(candidate) {
    const digest = (value) => createHash("sha256").update(String(value ?? "").trim()).digest();
    return timingSafeEqual(digest(candidate), digest(await this.setupCode()));
  }

  async testDatabase(input) {
    const settings = databaseSettings(input);
    if (!settings) return;
    const limits = {
      mysql: { connectTimeout: CONNECT_TIMEOUT_MS },
      postgres: { connectionTimeoutMillis: CONNECT_TIMEOUT_MS },
      mongo: { options: { serverSelectionTimeoutMS: CONNECT_TIMEOUT_MS } }
    };
    let db = null;
    try {
      db = await this.connect({ ...settings.config, ...limits[settings.config.type] });
      // Pools connect lazily, and MongoDB only checks permissions on a read.
      if (db.kind === "mongo") await db.collection("noderyx_install_check").findOne({});
      else await db.query("SELECT 1");
    } catch (error) {
      throw new InstallError("database", databaseMessage(error));
    } finally {
      await db?.close().catch(() => {});
    }
  }

  async install(input = {}) {
    if (this.installed || this.busy) throw new InstallError("site", "This site is already installed. Reload the page to continue.");
    this.busy = true;
    try {
      const siteName = text(input.siteName, 100);
      if (!siteName) throw new InstallError("site", "Enter a site name.");
      const siteUrl = text(input.siteUrl).replace(/\/+$/, "");
      if (!/^https?:$/.test(URL.parse(siteUrl)?.protocol ?? "")) throw new InstallError("site", "Enter the full site address, starting with http:// or https://.");
      let loginSlug;
      try { loginSlug = validateLoginSlug(input.loginSlug); } catch (error) { throw new InstallError("site", error.message); }

      const suppliedKey = text(input.appKey, 300);
      if (suppliedKey && !/^[\x21-\x7e]{32,256}$/.test(suppliedKey)) throw new InstallError("key", "The application key needs 32 to 256 characters without spaces.");
      const appKey = suppliedKey || (this.hasKey ? process.env.APP_KEY : randomBytes(32).toString("base64url"));

      const database = databaseSettings(input.database);
      const admins = adminAccounts(input.admins);
      if (database && input.database.skipTest !== true) await this.testDatabase(input.database);

      const values = {
        APP_KEY: appKey, APP_URL: siteUrl, SITE_NAME: siteName, SITE_URL: siteUrl,
        CMS_ADMIN_NAME: admins[0].name, CMS_ADMIN_EMAIL: admins[0].email,
        // Only the hash in cms.json is kept.
        CMS_ADMIN_PASSWORD: "",
        ...database?.env
      };
      for (const [key, value] of Object.entries(values)) {
        try { envValue(value); } catch (error) { throw new InstallError(/^(DB_|DATABASE|MONGO)/.test(key) ? "database" : "site", error.message); }
      }
      // Hash passwords before touching .env: the dev server restarts as soon as it changes.
      const store = new CmsStore(this.storeFile);
      const data = store.starterData({ siteName, tagline: text(input.tagline) || undefined, admins, loginSlug });
      try {
        await mkdir(dirname(this.storeFile), { recursive: true });
        await this.writeEnv(values);
        await store.save(data);
      } catch (error) {
        if (!["EACCES", "EPERM", "EROFS"].includes(error.code)) throw error;
        throw new InstallError("site", `The server cannot write ${error.path?.includes(".env") ? ".env" : "the storage folder"}. Give the application write access to its folder, then try again.`);
      }
      await rm(this.codeFile, { force: true }).catch(() => {});
      return { loginPath: store.loginPath(), admins: admins.map(({ name, email }) => ({ name, email })) };
    } finally {
      this.busy = false;
    }
  }

  async writeEnv(values) {
    const source = [this.envFile, join(this.root, ".env.example")].find((file) => existsSync(file));
    const contents = updateEnv(source ? await readFile(source, "utf8") : "", values);
    const temporary = `${this.envFile}.tmp`;
    await writeFile(temporary, contents, { mode: 0o600 });
    await rename(temporary, this.envFile);
  }

  /** Bring this process up to date with what the installer saved, possibly from another worker. */
  loadSettings() {
    if (!existsSync(this.envFile)) return;
    const saved = parseEnv(readFileSync(this.envFile, "utf8"));
    for (const key of MANAGED_KEYS) if (saved[key] !== undefined) process.env[key] = saved[key];
  }
}
