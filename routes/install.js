import { noderyx } from "noderyx-framework";
import { InstallController } from "../app/Controllers/InstallController.js";

/**
 * A small stand-in application that only serves the install form. Once the site
 * is installed (by this process or another worker) it passes every request to
 * the real application, so the same port keeps working without a restart.
 */
export function createInstallApp({ installer, startCms, views, publicDirectory }) {
  const app = noderyx({
    name: "Noderyx CMS setup",
    // Production mode leaves out live reload, which would reload the page
    // and lose the passwords shown on the last step.
    environment: "production",
    debug: false,
    pwa: false,
    cache: { driver: "none" },
    views,
    public: publicDirectory,
    // There is no APP_KEY yet to sign cookies with; the setup code protects each request.
    security: { csrf: false, session: false, headers: { hsts: false, referrerPolicy: "no-referrer", frameAncestors: "'none'" } }
  });
  app.provide("installer", installer);
  app.get("/install", InstallController.handle("form"));
  app.post("/install", InstallController.handle("install"));
  app.post("/install/test-database", InstallController.handle("testDatabase"));
  app.get("/health", InstallController.handle("health"));

  const handleSetup = app.handle.bind(app);
  let cms = null;
  app.handle = async (request, response) => {
    if (cms || installer.installed) {
      cms ??= (async () => { installer.loadSettings(); return startCms(); })();
      try { return (await cms).handle(request, response); }
      catch (error) {
        cms = null;
        console.error("[The CMS could not start]", error);
        response.writeHead(503, { "content-type": "text/plain; charset=utf-8", "retry-after": "5" });
        return response.end("The CMS is installed but could not start. Check the server log, then restart the application.");
      }
    }
    const { pathname } = new URL(request.url, "http://localhost");
    if (/^\/(install(\/test-database)?|health|public\/.+)$/.test(pathname)) return handleSetup(request, response);
    response.writeHead(request.method === "GET" ? 302 : 503, { location: "/install", "cache-control": "no-store" });
    return response.end();
  };
  return app;
}
