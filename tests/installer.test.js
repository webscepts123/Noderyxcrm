import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { CmsStore } from "../app/Services/CmsStore.js";
import { Installer, adminAccounts, databaseSettings, envValue, updateEnv } from "../app/Services/Installer.js";
import { createInstallApp } from "../routes/install.js";

const ENV_KEYS = ["APP_KEY", "CMS_ADMIN_PASSWORD"];
const admin = { name: "Ada", email: "Ada@Example.com", password: "correct horse 1" };
const site = { siteName: "My Site", siteUrl: "https://example.com/", admins: [admin] };

async function withInstaller(callback, options = {}) {
  const root = await mkdtemp(join(tmpdir(), "nodecms-install-"));
  const saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  try {
    await writeFile(join(root, ".env.example"), "# Application\r\nAPP_KEY=\r\nSITE_NAME=\"old\"\r\nOTHER=kept\r\n");
    await callback(new Installer({ root, ...options }), root);
  } finally {
    for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    await rm(root, { recursive: true, force: true });
  }
}

test("values written to .env read back exactly", () => {
  for (const value of ["", "plain", "with space", "a#b", `it's`, `say "hi"`, "$& $1 `tick`", "back\\slash", "a=b"]) {
    assert.equal(parseEnv(updateEnv("X=old\nY=1\n", { X: value })).X, value);
  }
  assert.throws(() => envValue("line\nbreak"));
  assert.throws(() => envValue("\"'`"));
  const updated = updateEnv("# note\r\nA=1\r\nB=2", { A: "3", C: "4" });
  assert.equal(updated, "# note\r\nA=3\r\nB=2\r\nC=4\r\n");
});

test("database settings are validated and passwords are encoded into URLs", () => {
  assert.equal(databaseSettings({ type: "none" }), null);
  const base = { host: "127.0.0.1", name: "cms", user: "root", password: "p@ss/word" };
  assert.deepEqual(databaseSettings({ ...base, type: "mysql" }).config, { type: "mysql", host: "127.0.0.1", port: 3306, user: "root", password: "p@ss/word", database: "cms" });
  assert.equal(databaseSettings({ ...base, type: "postgres" }).env.DATABASE_URL, "postgresql://root:p%40ss%2Fword@127.0.0.1:5432/cms");
  assert.equal(databaseSettings({ type: "mongo", url: "mongodb+srv://u:p@host/shop?w=majority" }).env.DB_NAME, "shop");
  for (const bad of [{ type: "oracle" }, { ...base, type: "mysql", host: "a b" }, { ...base, type: "mysql", port: "99999" }, { ...base, type: "mysql", name: "" }, { type: "postgres", url: "http://x" }]) {
    assert.throws(() => databaseSettings(bad), { step: "database" });
  }
});

test("every administrator needs a unique email and a private password", () => {
  assert.equal(adminAccounts([admin, { name: "", email: "", password: "" }]).length, 1);
  assert.throws(() => adminAccounts([]), /at least one/);
  assert.throws(() => adminAccounts([admin, { ...admin, email: "ada@example.com" }]), /listed twice/);
  assert.throws(() => adminAccounts([{ ...admin, password: "short" }]), /10 to 200/);
  assert.throws(() => adminAccounts([{ ...admin, password: "changeme123" }]), /publicly known/);
});

test("installing writes .env, creates the administrators, and cannot be repeated", async () => {
  await withInstaller(async (installer, root) => {
    assert.equal(installer.required, true);
    await installer.setupCode();
    const second = { name: "Grace", email: "grace@example.com", password: "another secret 2" };
    const result = await installer.install({ ...site, loginSlug: "team-door", admins: [admin, second] });
    assert.equal(result.loginPath, "/team-door");

    const env = parseEnv(await readFile(join(root, ".env"), "utf8"));
    assert.ok(env.APP_KEY.length >= 32);
    assert.equal(env.SITE_NAME, "My Site");
    assert.equal(env.APP_URL, "https://example.com");
    assert.equal(env.CMS_ADMIN_PASSWORD, "");
    assert.equal(env.OTHER, "kept");

    const contents = await readFile(installer.storeFile, "utf8");
    assert.ok(!contents.includes(admin.password));
    const store = await new CmsStore(installer.storeFile).initialize();
    assert.equal(store.loginPath(), "/team-door");
    assert.equal((await store.authenticate("ada@example.com", admin.password)).role, "Administrator");
    assert.equal((await store.authenticate(second.email, second.password)).role, "Administrator");
    assert.equal(await store.authenticate("admin@example.com", "changeme123"), null);

    assert.equal(existsSync(installer.codeFile), false);
    assert.equal(installer.required, false);
    await assert.rejects(installer.install(site), /already installed/);
  });
});

test("an existing key is kept unless a new one is supplied", async () => {
  await withInstaller(async (installer, root) => {
    process.env.APP_KEY = "k".repeat(43);
    await assert.rejects(installer.install({ ...site, appKey: "short" }), { step: "key" });
    await installer.install(site);
    assert.equal(parseEnv(await readFile(join(root, ".env"), "utf8")).APP_KEY, "k".repeat(43));
  });
});

test("a failed database test stops the installation unless it is skipped", async () => {
  const connect = async () => { throw Object.assign(new Error("no"), { code: "ER_ACCESS_DENIED_ERROR" }); };
  await withInstaller(async (installer, root) => {
    const database = { type: "mysql", host: "db", name: "cms", user: "cms", password: "pa#ss" };
    await assert.rejects(installer.install({ ...site, database }), { step: "database", message: /rejected/ });
    assert.equal(existsSync(join(root, ".env")), false);
    assert.equal(installer.installed, false);
    await installer.install({ ...site, database: { ...database, skipTest: true } });
    assert.equal(parseEnv(await readFile(join(root, ".env"), "utf8")).DB_PASSWORD, "pa#ss");
  }, { connect });
});

test("the form is skipped when the host provides an administrator password", async () => {
  await withInstaller(async (installer) => {
    process.env.CMS_ADMIN_PASSWORD = "changeme123";
    assert.equal(installer.required, true);
    process.env.CMS_ADMIN_PASSWORD = "a private password";
    assert.equal(installer.required, false);
  });
});

test("the install app requires the setup code, then hands over to the CMS", async () => {
  await withInstaller(async (installer) => {
    installer.loadSettings = () => {};
    const app = createInstallApp({
      installer,
      startCms: async () => ({ handle: (_request, response) => response.end("cms") }),
      views: fileURLToPath(new URL("../resources/views", import.meta.url)),
      publicDirectory: fileURLToPath(new URL("../public", import.meta.url))
    });
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = (path, body) => fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    try {
      const redirect = await fetch(`${base}/nodecms`, { redirect: "manual" });
      assert.equal(redirect.status, 302);
      assert.equal(redirect.headers.get("location"), "/install");
      const code = await installer.setupCode();
      const locked = await (await fetch(`${base}/install`)).text();
      assert.ok(!locked.includes("install-form") && !locked.includes(code));
      assert.equal((await fetch(`${base}/install?code=wrong`)).status, 403);
      assert.match(await (await fetch(`${base}/install?code=${code}`)).text(), /install-form/);
      assert.equal((await post("/install", site)).status, 403);
      assert.equal((await post("/install/test-database", { database: { type: "mysql" } })).status, 403);
      const invalid = await post("/install", { ...site, code, siteName: "" });
      assert.equal(invalid.status, 422);
      assert.equal((await invalid.json()).step, "site");
      assert.equal(installer.installed, false);
      assert.equal((await post("/install", { ...site, code })).status, 200);
      assert.equal(await (await fetch(`${base}/install`)).text(), "cms");
    } finally { server.closeAllConnections(); server.close(); }
  });
});
