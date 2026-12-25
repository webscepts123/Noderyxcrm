import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { compileFile } from "noderyx-framework";
import { PluginManager } from "../app/Services/PluginManager.js";
import { DEFAULT_PLUGIN_ICON, hasSolidIcon, pluginIcon, topicIcons } from "../app/Services/PluginIcons.js";

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "nodecms-plugins-"));
  const folder = join(root, "packages", "shop");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "package.json"), JSON.stringify({ name: "@acme/shop", displayName: "Shop", version: "2.3.0", description: "Storefront.", author: "Acme <dev@acme.test>", homepage: "javascript:alert(1)", noderyx: { category: "Store" } }));
  return { root, folder, manager: new PluginManager([], join(root, "packages"), join(root, "storage", "plugins.json")) };
}

test("lists core and local plugins with manifest metadata", async () => {
  const { root, manager } = await fixture();
  try {
    const plugins = await manager.all();
    assert.ok(plugins.some((plugin) => plugin.isCore && plugin.active));
    const shop = plugins.find((plugin) => plugin.id === "@acme/shop");
    assert.equal(shop.name, "Shop");
    assert.equal(shop.version, "2.3.0");
    assert.equal(shop.author, "Acme");
    assert.equal(shop.category, "Store");
    assert.equal(shop.homepage, "", "unsafe homepage URLs are dropped");
    assert.equal(shop.state, "active");
    assert.equal(shop.canDelete, false);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("deactivated plugins are skipped at boot and can then be deleted", async () => {
  const { root, folder, manager } = await fixture();
  try {
    assert.equal((await manager.enabledLocalPackages()).length, 1);
    await assert.rejects(manager.remove("@acme/shop"), /Deactivate/);
    await manager.setActive("@acme/shop", false);
    const shop = (await manager.all()).find((plugin) => plugin.id === "@acme/shop");
    assert.equal(shop.state, "inactive");
    assert.equal(shop.restartRequired, true);
    assert.equal((await new PluginManager([], join(root, "packages"), join(root, "storage", "plugins.json")).enabledLocalPackages()).length, 0);
    await assert.rejects(manager.setActive("content", false), /local plugins/);
    await manager.remove("@acme/shop");
    assert.equal(existsSync(folder), false);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("plugins get a matching Font Awesome icon", () => {
  assert.equal(pluginIcon({ name: "Shop" }), "fa-solid fa-cart-shopping");
  assert.equal(pluginIcon({ name: "Stripe Payments" }), "fa-brands fa-stripe");
  assert.equal(pluginIcon({ name: "Umbrella" }), "fa-solid fa-umbrella");
  assert.equal(pluginIcon({ name: "Meta Tags" }), "fa-solid fa-tags");
  assert.equal(pluginIcon({ name: "Acme", keywords: ["newsletter"] }), "fa-solid fa-envelope");
  assert.equal(pluginIcon({ name: "Acme", description: "Adds a booking page." }), "fa-solid fa-calendar-check");
  assert.equal(pluginIcon({ name: "Zzyzx" }), DEFAULT_PLUGIN_ICON);
  for (const icon of topicIcons) assert.ok(hasSolidIcon(icon), `${icon} is in the bundled Font Awesome`);
});

test("a declared icon wins, and an unknown one falls back", () => {
  assert.equal(pluginIcon({ name: "Shop", icon: "fa-solid fa-gem" }), "fa-solid fa-gem");
  assert.equal(pluginIcon({ name: "Shop", icon: "gem" }), "fa-solid fa-gem");
  assert.equal(pluginIcon({ name: "Shop", icon: "fab fa-paypal" }), "fa-brands fa-paypal");
  assert.equal(pluginIcon({ name: "Shop", icon: 'x" onload="alert(1)' }), "fa-solid fa-cart-shopping");
});

test("the admin menu lists only running plugins with an admin page", async () => {
  const { root, folder, manager } = await fixture();
  try {
    assert.deepEqual(await manager.navigation(), [], "no admin page, no link");
    await manager.enabledLocalPackages();
    await writeFile(join(folder, "package.json"), JSON.stringify({ name: "@acme/shop", noderyx: { adminUrl: "/nodecms/shop" } }));
    assert.deepEqual(await manager.navigation(), [{ name: "Shop", url: "/nodecms/shop", icon: "fa-solid fa-cart-shopping" }]);
    await manager.setActive("@acme/shop", false);
    assert.deepEqual(await manager.navigation(), []);
    await manager.setActive("@acme/shop", true);
    manager.booted = new Set();
    assert.deepEqual(await manager.navigation(), [], "a plugin that is not loaded yet has no working page");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("every admin page shows the plugin menu", async () => {
  const views = new URL("../resources/views/admin/", import.meta.url);
  const admin = { hasPluginNav: true, pluginNav: [{ name: "Shop", url: "/nodecms/shop", icon: "fa-solid fa-cart-shopping" }] };
  let checked = 0;
  for (const file of await readdir(views)) {
    if (!(await readFile(new URL(file, views), "utf8")).includes("nav.admin-nav")) continue;
    const html = await compileFile(fileURLToPath(new URL(file, views)), { admin });
    assert.match(html, /<a href="\/nodecms\/shop" class="nav-plugin">\s*<span class="nav-plugin-icon fa-solid fa-cart-shopping"/, file);
    assert.ok(html.includes("/public/fontawesome/css/all.min.css"), file);
    checked++;
  }
  assert.ok(checked > 0);
});
