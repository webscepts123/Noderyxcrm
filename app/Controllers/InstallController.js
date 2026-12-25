import { Controller } from "noderyx-framework";
import { InstallError, MAX_ADMINS, MIN_PASSWORD_LENGTH } from "../Services/Installer.js";

export class InstallController extends Controller {
  get installer() { return this.service("installer"); }

  async form() {
    const code = String(this.query.code ?? "").trim();
    const unlocked = Boolean(code) && await this.installer.checkCode(code);
    const forwarded = String(this.request.headers["x-forwarded-proto"] ?? "").split(",")[0].trim();
    return this.render("install", {
      unlocked,
      wrongCode: Boolean(code) && !unlocked,
      code: unlocked ? code : "",
      hasKey: unlocked && this.installer.hasKey,
      siteUrl: `${forwarded === "https" ? "https" : "http"}://${this.request.headers.host ?? "localhost"}`,
      minPassword: MIN_PASSWORD_LENGTH,
      maxAdmins: MAX_ADMINS
    }, code && !unlocked ? 403 : 200);
  }

  /** Every write needs the setup code, which also stands in for a CSRF token. */
  async run(action) {
    const body = this.body && typeof this.body === "object" ? this.body : {};
    if (!await this.installer.checkCode(body.code)) return this.json({ error: "The setup code is wrong or has expired. Reload the page." }, 403);
    try { return this.json({ ok: true, ...await action(body) }); }
    catch (error) {
      if (error instanceof InstallError) return this.json({ error: error.message, step: error.step }, 422);
      console.error("[Install failed]", error);
      return this.json({ error: "Installation failed. The server log has the details." }, 500);
    }
  }

  async testDatabase() { return this.run((body) => this.installer.testDatabase(body.database)); }
  async install() { return this.run((body) => this.installer.install(body)); }
  async health() { return this.json({ status: "setup" }); }
}
