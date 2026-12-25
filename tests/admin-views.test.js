import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { noderyx } from "noderyx-framework";
import { AnalyticsStore } from "../app/Services/AnalyticsStore.js";
import { CmsStore } from "../app/Services/CmsStore.js";
import { PluginManager } from "../app/Services/PluginManager.js";
import { SiteMonitor } from "../app/Services/SiteMonitor.js";
import { ThemeManager } from "../app/Services/ThemeManager.js";
import { registerCmsRoutes } from "../routes/cms.js";

const views = fileURLToPath(new URL("../resources/views", import.meta.url));

/** The page that shows each view, apart from the sign-in form, which has no menu. */
const pages = {
  "admin-settings": "/nodecms/admin-settings",
  backups: "/nodecms/backups",
  categories: "/nodecms/categories",
  comments: "/nodecms/comments",
  dashboard: "/nodecms",
  editor: "/nodecms/posts/:post/edit",
  integrations: "/nodecms/integrations",
  media: "/nodecms/media",
  menus: "/nodecms/menus",
  plugins: "/nodecms/plugins",
  posts: "/nodecms/posts",
  revisions: "/nodecms/posts/:post/revisions",
  roles: "/nodecms/roles",
  settings: "/nodecms/settings",
  themes: "/nodecms/themes",
  users: "/nodecms/users",
  workspace: "/nodecms/workspace/tasks"
};

async function addPlugin(root, folder, manifest) {
  await mkdir(join(root, "packages", folder), { recursive: true });
  await writeFile(join(root, "packages", folder, "package.json"), JSON.stringify(manifest));
}

test("every admin view is covered by the plugin menu test", async () => {
  const files = (await readdir(join(views, "admin"))).map((file) => file.replace(/\.noderframe$/, ""));
  assert.deepEqual(files.filter((name) => name !== "login").sort(), Object.keys(pages).sort());
});

test("every admin view renders with plugins in the menu", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "nodecms-views-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await addPlugin(root, "shop", { name: "@acme/shop", displayName: "Shop <b>", version: "1.0.0", noderyx: { adminUrl: "/nodecms/shop" } });
  await addPlugin(root, "stripe", { name: "stripe-payments", noderyx: { adminUrl: "/nodecms/stripe" } });

  const previous = process.env.CMS_ADMIN_PASSWORD;
  process.env.CMS_ADMIN_PASSWORD = "a private password";
  t.after(() => { if (previous === undefined) delete process.env.CMS_ADMIN_PASSWORD; else process.env.CMS_ADMIN_PASSWORD = previous; });
  const store = await new CmsStore(join(root, "storage", "cms.json")).initialize();
  const plugins = new PluginManager([], join(root, "packages"), join(root, "storage", "plugins.json"));
  await plugins.enabledLocalPackages();

  const app = noderyx({
    environment: "production", debug: false, pwa: false, cache: { driver: "none" }, views,
    security: { csrf: false, session: false }
  });
  app.provide("cms", store);
  app.provide("analytics", new AnalyticsStore(join(root, "storage", "analytics")));
  app.provide("monitor", new SiteMonitor(join(root, "storage", "monitor")));
  app.provide("themes", new ThemeManager(join(root, "storage", "themes")));
  app.provide("plugins", plugins);
  const user = (await store.read()).users.find((item) => item.role === "Administrator");
  app.use((context, next) => { context.session = { user }; return next(); });
  registerCmsRoutes(app);

  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const post = (await store.read()).posts[0].id;

  for (const [view, path] of Object.entries(pages)) {
    await t.test(view, async () => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}${path.replace(":post", post)}`, { redirect: "manual" });
      const html = await response.text();
      assert.equal(response.status, 200, html.slice(0, 300));
      assert.match(html, /href="\/public\/fontawesome\/css\/all\.min\.css"/);
      assert.match(html, /<a href="\/nodecms\/shop" class="nav-plugin">\s*<span class="nav-plugin-icon fa-solid fa-cart-shopping" aria-hidden="true"><\/span>\s*<span class="nav-plugin-label">Shop &lt;b&gt;<\/span>/);
      assert.match(html, /<span class="nav-plugin-icon fa-brands fa-stripe" aria-hidden="true">/);
    });
  }
});
