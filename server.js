import { ai, loadEnvironment, loadPackages, noderyx } from "noderyx-framework";
import { fileURLToPath } from "node:url";
import { CmsStore } from "./app/Services/CmsStore.js";
import { ThemeManager } from "./app/Services/ThemeManager.js";
import { PluginManager } from "./app/Services/PluginManager.js";
import { ArchiveInstaller } from "./app/Services/ArchiveInstaller.js";
import { AnalyticsStore } from "./app/Services/AnalyticsStore.js";
import { SiteMonitor } from "./app/Services/SiteMonitor.js";
import { Installer } from "./app/Services/Installer.js";
import { createInstallApp } from "./routes/install.js";
import { registerCmsRoutes, registerLoginRoutes, requireCmsAuthentication } from "./routes/cms.js";
import { registerWebRoutes } from "./routes/web.js";

loadEnvironment();
const views = fileURLToPath(new URL("./resources/views", import.meta.url));
const publicDirectory = fileURLToPath(new URL("./public", import.meta.url));

async function startCms() {
  // Imported here because the configuration reads .env, which the installer writes.
  const { default: config } = await import("./noderyx.config.js");

  const app = noderyx({
    requireAppKey: true,
    name: config.app.name,
    environment: config.app.environment,
    debug: config.app.debug,
    cache: config.cache,
    views,
    public: publicDirectory,
    security: {
      ...config.security,
      cors: config.security.cors.length
        ? { origins: config.security.cors, credentials: true }
        : null
    }
  });

  app.provide("ai", ai(config.ai));
  app.provide("cms", await new CmsStore().initialize());
  const analytics = new AnalyticsStore(undefined, { timezone: config.app.timezone, secret: config.security.appKey });
  app.provide("analytics", analytics);
  // Days follow the site's time zone, like the analytics.
  const monitor = new SiteMonitor(undefined, { today: () => analytics.today() }).start();
  app.provide("monitor", monitor);
  app.provide("themes", new ThemeManager());
  const plugins = new PluginManager(config.packages);
  app.provide("plugins", plugins);
  app.provide("archives", new ArchiveInstaller());

  // First, so it also times requests that another middleware answers.
  app.use(monitor.middleware);
  app.use(requireCmsAuthentication);
  registerWebRoutes(app);
  registerCmsRoutes(app);
  // Local plugins under packages/ load unless they were deactivated on the Plugins screen.
  await loadPackages(app, [...await plugins.enabledLocalPackages(), ...config.packages], { config, discover: false });
  // Last, so the custom login URL catch-all never shadows a site or plugin route.
  registerLoginRoutes(app);
  return app;
}

const installer = new Installer();
const setupCode = installer.required ? await installer.setupCode() : null;
const app = setupCode ? createInstallApp({ installer, startCms, views, publicDirectory }) : await startCms();

// Phusion Passenger (cPanel) may hand the application a unix socket path in
// PORT instead of a number, so only treat a numeric value as a TCP port.
const requestedPort = String(process.env.PORT ?? 3000);
const socketPath = /^\d+$/.test(requestedPort) ? null : requestedPort;
const host = process.env.HOST ?? "0.0.0.0";

if (socketPath) app.listen(socketPath, () => console.log(`Listening on ${socketPath}`));
else app.listen(Number(requestedPort), host, () => console.log(`Running at http://localhost:${requestedPort}`));

if (setupCode) {
  const origin = socketPath ? "https://your-domain" : `http://localhost:${requestedPort}`;
  console.log(`\nThis site is not set up yet. Open this address to install it:\n  ${origin}/install?code=${setupCode}\n`);
}
