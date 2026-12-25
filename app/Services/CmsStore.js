import { sanitizeBlocks, decorateBlocks } from "../../public/builder-model.js";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { BackupManager } from "./BackupManager.js";

const now = () => new Date().toISOString();

function slugify(value) {
  return String(value ?? "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "untitled";
}

function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}

const ROLES = ["Administrator", "Editor", "Author"];
const PERMISSION_CATALOG = [
  { id: "content", label: "Posts & pages", description: "Create, edit, publish, and delete posts and pages." },
  { id: "media", label: "Media library", description: "Upload and manage images and files." },
  { id: "categories", label: "Categories", description: "Create and manage content categories." },
  { id: "comments", label: "Comments", description: "Moderate, reply to, and delete comments." },
  { id: "menus", label: "Menus", description: "Edit the site navigation menu." },
  { id: "workspace", label: "Editorial workspace", description: "Manage editorial tasks and team notes." },
  { id: "settings", label: "Settings & SEO", description: "Change site settings and SEO defaults." },
  { id: "themes", label: "Themes", description: "Activate and upload themes." },
  { id: "plugins", label: "Plugins", description: "Install and manage plugins." },
  { id: "backups", label: "Backups", description: "Create, download, restore, and delete backups." },
  { id: "integrations", label: "Integrations", description: "Connect third-party services." }
];
const ADMIN_ONLY_PERMISSIONS = ["settings", "themes", "plugins", "backups", "integrations"];

export const DEFAULT_LOGIN_PATH = "/nodecms/login";
// Single path segments the public site, CMS, or framework already answer, so a
// custom login slug can never shadow them.
const RESERVED_SLUGS = ["nodecms", "public", "post", "page", "category", "health", "builder-style", "admin-theme.css", "uploads", "api", "login", "admin", "install", "__noderyx", "__untitled"];
const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const UPLOAD_TYPES = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };

// Every colour the admin appearance screen can change, with its default (the
// stock Noderyx palette) so a blank or reset field falls back cleanly.
export const ADMIN_APPEARANCE_DEFAULTS = Object.freeze({
  brandName: "Noderyx CMS",
  logoUrl: "",
  showBrandName: true,
  accentColor: "#237a52",
  sidebarBg: "#12271d",
  sidebarText: "#d9e6de",
  sidebarActive: "#37c684",
  toolbarBg: "#12271d",
  toolbarText: "#e4e7eb",
  loginBg: "#10291d",
  loginBgEnd: "#276a4b",
  loginCardBg: "#ffffff",
  loginText: "#17221c",
  widgetBg: "#ffffff",
  widgetText: "#17221c",
  widgetAccent: "#237a52",
  welcomeBg: "#ffffff",
  welcomeText: "#17221c",
  sidebarHeading: "#7f9088",
  sidebarHoverBg: "#263a30",
  sidebarHoverText: "#d9e6de",
  sidebarActiveBg: "#28553d",
  sidebarActiveText: "#ffffff",
  buttonText: "#ffffff",
  linkColor: "#237a52",
  pageBg: "#f0f0f1",
  pageHeading: "#1d2327",
  pageText: "#1d2327",
  pageMuted: "#646970",
  panelBg: "#ffffff",
  borderColor: "#dcdcde",
  tableHeadBg: "#f6f7f7",
  tableHoverBg: "#eff6f1",
  inputBg: "#ffffff",
  inputText: "#1d2327",
  loginButtonBg: "#237a52",
  loginButtonText: "#ffffff",
  loginHeading: "#17221c",
  loginInputBg: "#ffffff",
  loginInputText: "#1d2327",
  loginInputBorder: "#ccd7d0",
  loginCardBorder: "#dcdcde",
  loginButtonHover: "#1e6746",
  loginLogoUrl: "",
  loginBrandName: "",
  loginButtonRadius: "3",
  loginButtonSize: "medium",
  loginButtonWidth: "full",
  loginFieldRadius: "8",
  loginTitle: "Welcome back",
  loginSubtitle: "Sign in to manage your website.",
  loginEmailLabel: "Email",
  loginPasswordLabel: "Password",
  loginButtonLabel: "Sign in",
  loginBackLabel: "← Back to site",
  loginFooter: "",
  loginShowBrand: true,
  loginShowBack: true,
  loginBgImage: "",
  loginBgStyle: "gradient",
  loginBgOverlay: "0",
  loginPosition: "center",
  loginAlign: "left",
  loginCardWidth: "440",
  loginCardRadius: "4",
  loginCardShadow: "soft",
  loginLogoSize: "64",
  bodyFont: "system",
  headingFont: "inherit",
  menuFont: "inherit",
  fontSize: "13",
  menuFontSize: "13",
  menuFontWeight: "400"
});

// Fonts are system stacks: the CSP blocks third-party font hosts, and a stack
// needs no download. Only these ids are stored; the CSS comes from this list.
export const ADMIN_FONTS = Object.freeze([
  { id: "system", label: "System default", stack: '-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif' },
  { id: "arial", label: "Arial / Helvetica", stack: 'Arial,Helvetica,sans-serif' },
  { id: "verdana", label: "Verdana", stack: 'Verdana,Geneva,sans-serif' },
  { id: "tahoma", label: "Tahoma", stack: 'Tahoma,Geneva,sans-serif' },
  { id: "trebuchet", label: "Trebuchet MS", stack: '"Trebuchet MS",Tahoma,sans-serif' },
  { id: "humanist", label: "Humanist (Optima / Candara)", stack: 'Optima,Candara,"Noto Sans",sans-serif' },
  { id: "rounded", label: "Rounded", stack: 'ui-rounded,"Hiragino Maru Gothic ProN",Quicksand,Comfortaa,"Arial Rounded MT Bold",Calibri,sans-serif' },
  { id: "georgia", label: "Georgia", stack: 'Georgia,"Times New Roman",serif' },
  { id: "palatino", label: "Palatino", stack: '"Palatino Linotype",Palatino,"Book Antiqua",serif' },
  { id: "times", label: "Times New Roman", stack: '"Times New Roman",Times,serif' },
  { id: "mono", label: "Monospace", stack: 'ui-monospace,Consolas,Menlo,"Courier New",monospace' }
]);
const FONT_IDS = ADMIN_FONTS.map((font) => font.id);
const FONT_SIZES = ["12", "13", "14", "15", "16", "17", "18"];
export const ADMIN_TYPOGRAPHY = Object.freeze({
  bodyFont: FONT_IDS,
  headingFont: ["inherit", ...FONT_IDS],
  menuFont: ["inherit", ...FONT_IDS],
  fontSize: FONT_SIZES,
  menuFontSize: FONT_SIZES,
  menuFontWeight: ["400", "500", "600", "700"]
});

export const ADMIN_LOGIN_LAYOUT = Object.freeze({
  loginBgStyle: ["gradient", "solid", "image"],
  loginBgOverlay: ["0", "20", "40", "60", "80"],
  loginPosition: ["left", "center", "right"],
  loginAlign: ["left", "center"],
  loginCardWidth: ["360", "440", "520", "620"],
  loginCardRadius: ["0", "4", "12", "20", "28"],
  loginCardShadow: ["none", "soft", "strong"],
  loginLogoSize: ["40", "64", "96", "128"],
  loginFieldRadius: ["0", "3", "8", "14", "24"],
  loginButtonRadius: ["0", "3", "8", "14", "24"],
  loginButtonSize: ["small", "medium", "large"],
  loginButtonWidth: ["full", "left", "center", "right"]
});
const ADMIN_CHOICES = { ...ADMIN_TYPOGRAPHY, ...ADMIN_LOGIN_LAYOUT };
// Wording on the login form. A blank optional text hides that line; a blank
// required one falls back to its default so the form always stays usable.
const LOGIN_TEXTS = {
  loginBrandName: { max: 60 }, loginTitle: { max: 80 }, loginSubtitle: { max: 200 }, loginFooter: { max: 200 },
  loginEmailLabel: { max: 40, required: true }, loginPasswordLabel: { max: 40, required: true },
  loginButtonLabel: { max: 40, required: true }, loginBackLabel: { max: 60, required: true }
};
// The CSP only allows same-origin images, so these must live on this site. The
// pattern also keeps the path safe inside a quoted CSS url().
const SITE_IMAGE = /^\/(?!\/)[^\s"'()<>\\]+$/;

/** Blend two #rrggbb colours; `amount` is the percentage of the first. */
function mixHex(first, second, amount) {
  const channel = (hex, i) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return "#" + [0, 1, 2].map((i) => Math.round((channel(first, i) * amount + channel(second, i) * (100 - amount)) / 100).toString(16).padStart(2, "0")).join("");
}

/**
 * Fill in and validate a stored appearance. Colours added after a site was
 * branded follow that site's own palette rather than the stock green one.
 */
export function resolveAdminAppearance(stored = {}) {
  const result = { ...ADMIN_APPEARANCE_DEFAULTS, ...stored };
  const valid = (key) => HEX_COLOR.test(String(stored[key] ?? ""));
  for (const key of APPEARANCE_COLORS) if (!valid(key)) result[key] = ADMIN_APPEARANCE_DEFAULTS[key];
  const inherit = (key, value) => { if (!valid(key)) result[key] = value; };
  const { sidebarBg, sidebarText, accentColor } = result;
  if (sidebarBg !== ADMIN_APPEARANCE_DEFAULTS.sidebarBg || sidebarText !== ADMIN_APPEARANCE_DEFAULTS.sidebarText) {
    inherit("sidebarHeading", mixHex(sidebarText, sidebarBg, 65));
    inherit("sidebarHoverBg", mixHex(sidebarText, sidebarBg, 10));
    inherit("sidebarHoverText", sidebarText);
    inherit("sidebarActiveBg", mixHex(sidebarText, sidebarBg, 18));
    inherit("sidebarActiveText", sidebarText);
  }
  inherit("linkColor", accentColor);
  inherit("loginButtonBg", accentColor);
  inherit("loginHeading", result.loginText);
  inherit("loginInputBg", result.inputBg);
  inherit("loginInputText", result.inputText);
  inherit("loginButtonHover", mixHex("#000000", result.loginButtonBg, 15));
  for (const key of ["loginBgImage", "loginLogoUrl"]) if (!SITE_IMAGE.test(String(result[key]))) result[key] = "";
  for (const [key, allowed] of Object.entries(ADMIN_CHOICES)) if (!allowed.includes(String(result[key]))) result[key] = ADMIN_APPEARANCE_DEFAULTS[key];
  return result;
}
const APPEARANCE_COLORS = Object.keys(ADMIN_APPEARANCE_DEFAULTS).filter((key) => HEX_COLOR.test(String(ADMIN_APPEARANCE_DEFAULTS[key])));

export function validateLoginSlug(value) {
  const slug = String(value ?? "").trim().toLowerCase().replace(/^\/+|\/+$/g, "");
  if (!slug) return "";
  if (!/^[a-z0-9][a-z0-9-]{2,63}$/.test(slug)) throw new Error("Use 3–64 lowercase letters, numbers, or hyphens for the login URL.");
  if (RESERVED_SLUGS.includes(slug)) throw new Error(`"/${slug}" is already used by the site. Choose another login URL.`);
  return slug;
}

export class CmsStore {
  constructor(file = join(process.cwd(), "storage", "cms.json")) {
    this.file = file;
    this.queue = Promise.resolve();
    this.vault = new BackupManager(join(dirname(file), "backups"));
  }

  permissionCatalog() { return PERMISSION_CATALOG; }
  defaultPermissionsFor(role) {
    return Object.fromEntries(PERMISSION_CATALOG.map((permission) => [permission.id, role === "Administrator" || !ADMIN_ONLY_PERMISSIONS.includes(permission.id)]));
  }

  /** Contents of a brand-new site. The first administrator becomes the author of the welcome post. */
  starterData({ siteName, tagline = "Ideas, stories, and updates.", admins, loginSlug = "" }) {
    const createdAt = now();
    return {
      settings: { siteName, tagline, description: "A modern publishing site powered by Noderyx.", theme: "default", postsPerPage: 9 },
      users: admins.map((admin, index) => ({ id: index + 1, name: admin.name, email: admin.email, password: hashPassword(admin.password), role: "Administrator", createdAt })),
      categories: [{ id: 1, name: "General", slug: "general", description: "General updates" }],
      posts: [{ id: 1, type: "post", title: "Welcome to Noderyx CMS", slug: "welcome-to-noderyx-cms", excerpt: "Your new publishing platform is ready.", content: "This is your first post. Sign in to the dashboard to edit it, publish new stories, create pages, and customize your site.", status: "published", categoryId: 1, authorId: 1, featuredImage: "", createdAt, updatedAt: createdAt, publishedAt: createdAt }],
      media: [],
      comments: [],
      menus: [{ id: 1, name: "Primary", location: "primary", items: [{ id: 1, label: "Home", url: "/", order: 1 }] }],
      revisions: [],
      integrations: {},
      adminAppearance: { ...ADMIN_APPEARANCE_DEFAULTS },
      adminSecurity: { loginSlug },
      rolePermissions: Object.fromEntries(ROLES.map((role) => [role, this.defaultPermissionsFor(role)]))
    };
  }

  async initialize() {
    await mkdir(dirname(this.file), { recursive: true });
    try {
      const data = JSON.parse(await readFile(this.file, "utf8"));
      if (this.normalize(data)) await this.save(data);
      else this.loginSlug = String(data.adminSecurity?.loginSlug ?? "");
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
      // The install form normally creates this file; without a configured password
      // the account gets a random one, never a publicly known default.
      await this.save(this.starterData({
        siteName: process.env.SITE_NAME ?? "Noderyx CMS",
        admins: [{ name: process.env.CMS_ADMIN_NAME || "Administrator", email: process.env.CMS_ADMIN_EMAIL || "admin@example.com", password: process.env.CMS_ADMIN_PASSWORD || randomBytes(24).toString("base64url") }]
      }));
    }
    return this;
  }

  normalize(data) {
    let changed = false;
    for (const [key, fallback] of Object.entries({ users: [], posts: [], categories: [], media: [], comments: [], revisions: [] })) {
      if (!Array.isArray(data[key])) { data[key] = fallback; changed = true; }
    }
    if (!Array.isArray(data.menus)) { data.menus = [{ id: 1, name: "Primary", location: "primary", items: [{ id: 1, label: "Home", url: "/", order: 1 }] }]; changed = true; }
    data.settings ??= {};
    const settings = { metaTitle: "", metaDescription: data.settings.description ?? "", socialImage: "", indexSite: true };
    for (const [key, value] of Object.entries(settings)) if (data.settings[key] === undefined) { data.settings[key] = value; changed = true; }
    if (!data.integrations || typeof data.integrations !== "object") { data.integrations = {}; changed = true; }
    if (!data.adminAppearance || typeof data.adminAppearance !== "object") { data.adminAppearance = {}; changed = true; }
    if (Object.keys(ADMIN_APPEARANCE_DEFAULTS).some((key) => data.adminAppearance[key] === undefined)) { data.adminAppearance = resolveAdminAppearance(data.adminAppearance); changed = true; }
    if (!data.adminSecurity || typeof data.adminSecurity !== "object") { data.adminSecurity = { loginSlug: "" }; changed = true; }
    if (!data.rolePermissions || typeof data.rolePermissions !== "object") { data.rolePermissions = {}; changed = true; }
    for (const role of ROLES) {
      const defaults = this.defaultPermissionsFor(role);
      if (!data.rolePermissions[role] || typeof data.rolePermissions[role] !== "object") { data.rolePermissions[role] = { ...defaults }; changed = true; continue; }
      for (const permission of PERMISSION_CATALOG) {
        const forced = role === "Administrator";
        const value = forced ? true : Boolean(data.rolePermissions[role][permission.id] ?? defaults[permission.id]);
        if (data.rolePermissions[role][permission.id] !== value) { data.rolePermissions[role][permission.id] = value; changed = true; }
      }
    }
    return changed;
  }

  async read() { return JSON.parse(await readFile(this.file, "utf8")); }
  async save(data) {
    // The auth middleware runs synchronously on every request, so it reads the
    // login slug from memory. Every write goes through here, which keeps it fresh.
    this.loginSlug = typeof data?.adminSecurity?.loginSlug === "string" ? data.adminSecurity.loginSlug : "";
    this.queue = this.queue.then(async () => {
      const temporary = `${this.file}.tmp`;
      await writeFile(temporary, JSON.stringify(data, null, 2));
      await rename(temporary, this.file);
    });
    return this.queue;
  }

  async mutate(callback) { const data = await this.read(); const result = await callback(data); await this.save(data); return result; }
  async saveWorkspaceItem(kind, input, authorId) {
    if (!["tasks", "notes"].includes(kind)) throw new Error("Unknown workspace collection");
    const title = String(input.title ?? "").trim();
    const content = String(input.content ?? "").trim();
    if (!title || title.length > 160 || content.length > 10000) throw new Error("Enter a title up to 160 characters and details up to 10,000 characters.");
    const dueDate = String(input.dueDate ?? "");
    if (kind === "tasks" && dueDate && (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || !Number.isFinite(Date.parse(dueDate)) || new Date(dueDate).toISOString().slice(0, 10) !== dueDate)) throw new Error("Enter a valid due date.");
    if (kind === "tasks" && (!["todo", "progress", "done"].includes(input.status) || !["low", "normal", "high"].includes(input.priority))) throw new Error("Choose a valid task status and priority.");
    return this.mutate(data => {
      data[kind] ??= [];
      const existing = input.id ? data[kind].find(item => item.id === Number(input.id)) : null;
      if (input.id && !existing) throw new Error("This item no longer exists.");
      const item = {
        id: existing?.id ?? Math.max(0, ...data[kind].map(item => item.id)) + 1,
        title, content, authorId: existing?.authorId ?? authorId,
        createdAt: existing?.createdAt ?? now(), updatedAt: now(),
        ...(kind === "tasks" ? { status: input.status, priority: input.priority, dueDate } : {})
      };
      if (existing) data[kind][data[kind].indexOf(existing)] = item;
      else data[kind].push(item);
      return item;
    });
  }

  async deleteWorkspaceItem(kind, id) {
    if (!["tasks", "notes"].includes(kind)) throw new Error("Unknown workspace collection");
    return this.mutate(data => { data[kind] = (data[kind] ?? []).filter(item => item.id !== Number(id)); });
  }

  async publicPosts(type = "post") { const data = await this.read(); return data.posts.filter((post) => post.type === type && post.status === "published").sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).map((post) => this.decorate(post, data)); }
  async findPublished(slug, type) { const data = await this.read(); const post = data.posts.find((item) => item.slug === slug && item.status === "published" && (!type || item.type === type)); return post ? this.decorate(post, data) : null; }
  async dashboard() { const data = await this.read(); return { data, counts: { posts: data.posts.filter((p) => p.type === "post").length, pages: data.posts.filter((p) => p.type === "page").length, drafts: data.posts.filter((p) => p.status === "draft").length, media: data.media.length, comments: data.comments.length, users: data.users.length } }; }
  decorate(post, data) { const category = data.categories.find((c) => c.id === post.categoryId); return { ...post, blocks: post.blocks?.length ? decorateBlocks(post.blocks) : null, category: category?.name ?? "Uncategorized", categorySlug: category?.slug ?? "uncategorized", author: data.users.find((u) => u.id === post.authorId)?.name ?? "Editor", date: new Date(post.publishedAt ?? post.createdAt).toLocaleDateString("en", { year: "numeric", month: "short", day: "numeric" }) }; }

  async authenticate(email, password) {
    const data = await this.read(); const user = data.users.find((item) => item.email.toLowerCase() === String(email).toLowerCase());
    if (!user) return null;
    const [salt, stored] = user.password.split(":"); const candidate = scryptSync(String(password), salt, 64); const expected = Buffer.from(stored, "hex");
    return candidate.length === expected.length && timingSafeEqual(candidate, expected) ? { id: user.id, name: user.name, email: user.email, role: user.role } : null;
  }

  async seedAdmin({ name, email, password }) {
    const normalizedEmail = String(email).trim().toLowerCase();
    if (!normalizedEmail || !password) throw new Error("Admin email and password are required");

    return this.mutate((data) => {
      data.users ??= [];
      const existing = data.users.find((user) => user.email.toLowerCase() === normalizedEmail);
      const admin = {
        id: existing?.id ?? Math.max(0, ...data.users.map((user) => Number(user.id) || 0)) + 1,
        name: String(name || "Administrator").trim(),
        email: normalizedEmail,
        password: hashPassword(String(password)),
        role: "Administrator",
        createdAt: existing?.createdAt ?? now()
      };

      if (existing) Object.assign(existing, admin);
      else data.users.push(admin);
      return { id: admin.id, name: admin.name, email: admin.email, role: admin.role };
    });
  }

  async savePost(input, authorId) {
    return this.mutate((data) => {
      const id = Number(input.id); const existing = data.posts.find((p) => p.id === id); const title = String(input.title ?? "").trim();
      const base = { layout: ["standard", "wide", "canvas"].includes(input.layout) ? input.layout : (existing?.layout ?? "standard"), type: input.type === "page" ? "page" : "post", title, slug: slugify(input.slug || title), excerpt: String(input.excerpt ?? "").trim(), content: String(input.content ?? "").trim(), blocks: input.blocks === undefined ? (existing?.blocks ?? []) : sanitizeBlocks(input.blocks), status: input.status === "published" ? "published" : "draft", categoryId: Number(input.categoryId) || 1, featuredImage: String(input.featuredImage ?? "").trim(), seoTitle: String(input.seoTitle ?? "").trim(), seoDescription: String(input.seoDescription ?? "").trim(), updatedAt: now() };
      if (existing) {
        data.revisions.push({ id: Math.max(0, ...data.revisions.map((r) => r.id)) + 1, postId: existing.id, title: existing.title, layout: existing.layout ?? "standard", content: existing.content, blocks: existing.blocks ?? [], excerpt: existing.excerpt, status: existing.status, authorId, createdAt: now() });
        Object.assign(existing, base); if (base.status === "published" && !existing.publishedAt) existing.publishedAt = now(); return existing;
      }
      const post = { id: Math.max(0, ...data.posts.map((p) => p.id)) + 1, ...base, authorId, createdAt: now(), publishedAt: base.status === "published" ? now() : null }; data.posts.push(post); return post;
    });
  }

  async deletePost(id) { return this.mutate((data) => { data.posts = data.posts.filter((p) => p.id !== Number(id)); }); }
  async addCategory(input) { return this.mutate((data) => data.categories.push({ id: Math.max(0, ...data.categories.map((c) => c.id)) + 1, name: String(input.name).trim(), slug: slugify(input.slug || input.name), description: String(input.description ?? "").trim() })); }
  async storeImageUpload(dataUrl, name) {
    const match = String(dataUrl).match(/^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) throw new Error("Unsupported image upload");
    const directory = join(process.cwd(), "public", "uploads");
    await mkdir(directory, { recursive: true });
    const filename = `${Date.now()}-${slugify(name || "image")}.${UPLOAD_TYPES[match[1]]}`;
    await writeFile(join(directory, filename), Buffer.from(match[2], "base64"));
    return `/public/uploads/${filename}`;
  }
  async addMedia(input) {
    let url = String(input.url ?? "").trim();
    if (input.dataUrl) url = await this.storeImageUpload(input.dataUrl, input.title || input.filename);
    if (!url) throw new Error("Media URL or file is required");
    return this.mutate((data) => data.media.push({ id: Math.max(0, ...data.media.map((m) => m.id)) + 1, title: String(input.title || input.filename || "Image").trim(), url, alt: String(input.alt ?? "").trim(), createdAt: now() }));
  }
  async deleteMedia(id) { return this.mutate((data) => { data.media = data.media.filter((item) => item.id !== Number(id)); }); }

  async saveSettings(input) { return this.mutate((data) => { data.settings = { ...data.settings, siteName: String(input.siteName).trim(), tagline: String(input.tagline).trim(), description: String(input.description).trim(), theme: String(input.theme || data.settings.theme || "default"), metaTitle: String(input.metaTitle ?? "").trim(), metaDescription: String(input.metaDescription ?? "").trim(), socialImage: String(input.socialImage ?? "").trim(), indexSite: input.indexSite === "on" }; }); }
  /** Path of the sign-in screen: the custom slug when one is set, otherwise the default. */
  loginPath() { return this.loginSlug ? `/${this.loginSlug}` : DEFAULT_LOGIN_PATH; }
  async adminAppearance() { const data = await this.read(); return resolveAdminAppearance(data.adminAppearance ?? {}); }
  async adminSecurity() { const data = await this.read(); return { loginSlug: "", ...(data.adminSecurity ?? {}) }; }

  async saveAdminAppearance(input) {
    let uploaded = "";
    if (input.logoDataUrl) uploaded = await this.storeImageUpload(input.logoDataUrl, "admin-logo");
    const logoUrl = String(input.logoUrl ?? "").trim();
    if (logoUrl && !SITE_IMAGE.test(logoUrl)) throw new Error("The logo must be a path on this site, such as /public/uploads/logo.png. Upload it or add it to the media library first.");
    const loginLogoUrl = input.loginLogoDataUrl ? await this.storeImageUpload(input.loginLogoDataUrl, "login-logo") : String(input.loginLogoUrl ?? "").trim();
    if (loginLogoUrl && !SITE_IMAGE.test(loginLogoUrl)) throw new Error("The login logo must be a path on this site, such as /public/uploads/logo.png. Upload it or add it to the media library first.");
    const loginBgImage = String(input.loginBgImage ?? "").trim();
    if (loginBgImage && !SITE_IMAGE.test(loginBgImage)) throw new Error("The login background must be a path on this site, such as /public/uploads/background.jpg. Add it to the media library first.");
    return this.mutate((data) => {
      const current = resolveAdminAppearance(data.adminAppearance ?? {});
      // Keep a fresh updatedAt: it versions the stylesheet URL.
      if (input.reset === "1") { data.adminAppearance = { ...ADMIN_APPEARANCE_DEFAULTS, updatedAt: now() }; return data.adminAppearance; }
      const next = { ...current, brandName: String(input.brandName ?? "").trim().slice(0, 60) || ADMIN_APPEARANCE_DEFAULTS.brandName, showBrandName: input.showBrandName === "on" };
      next.logoUrl = input.removeLogo === "on" ? "" : (uploaded || logoUrl);
      // An invalid colour keeps the stored value instead of breaking the stylesheet.
      for (const key of APPEARANCE_COLORS) if (HEX_COLOR.test(String(input[key] ?? ""))) next[key] = String(input[key]).toLowerCase();
      for (const [key, rule] of Object.entries(LOGIN_TEXTS)) {
        if (input[key] === undefined) continue;
        next[key] = String(input[key]).trim().slice(0, rule.max) || (rule.required ? ADMIN_APPEARANCE_DEFAULTS[key] : "");
      }
      if (loginLogoUrl || input.loginLogoUrl !== undefined) next.loginLogoUrl = loginLogoUrl;
      if (input.loginBgImage !== undefined) next.loginBgImage = loginBgImage;
      // An unticked checkbox is not submitted, so only read these from the full form.
      if (input.loginForm === "1") { next.loginShowBrand = input.loginShowBrand === "on"; next.loginShowBack = input.loginShowBack === "on"; }
      for (const [key, allowed] of Object.entries(ADMIN_CHOICES)) if (allowed.includes(String(input[key] ?? ""))) next[key] = String(input[key]);
      next.updatedAt = now();
      data.adminAppearance = next;
      return next;
    });
  }

  async saveLoginSlug(value) {
    const loginSlug = validateLoginSlug(value);
    await this.mutate((data) => { data.adminSecurity = { ...(data.adminSecurity ?? {}), loginSlug }; });
    return loginSlug;
  }

  async customizePro(input) {
    return this.mutate((data) => {
      const page = data.posts.find(p => p.type === "page" && p.status === "published" && String(p.id) === input.homePageId);
      data.settings.homePageId = page?.id ?? "";
      data.settings.proPalette = ["violet", "ocean", "ember"].includes(input.palette) ? input.palette : "violet";
      data.settings.proGrid = input.grid === "two" ? "two" : "three";
    });
  }
  async activateTheme(id) { return this.mutate((data) => { data.settings.theme = String(id); }); }

  async addUser(input) { return this.mutate((data) => { const email = String(input.email).trim().toLowerCase(); if (data.users.some((u) => u.email.toLowerCase() === email)) throw new Error("Email already exists"); data.users.push({ id: Math.max(0, ...data.users.map((u) => u.id)) + 1, name: String(input.name).trim(), email, password: hashPassword(String(input.password)), role: ["Administrator", "Editor", "Author"].includes(input.role) ? input.role : "Author", createdAt: now() }); }); }
  async deleteUser(id, currentUserId) { return this.mutate((data) => { const user = data.users.find((item) => item.id === Number(id)); if (!user || user.id === Number(currentUserId)) return; if (user.role === "Administrator" && data.users.filter((item) => item.role === "Administrator").length === 1) return; data.users = data.users.filter((item) => item.id !== user.id); }); }

  async rolePermissions() { const data = await this.read(); return data.rolePermissions ?? Object.fromEntries(ROLES.map((role) => [role, this.defaultPermissionsFor(role)])); }
  async can(role, permissionId) { const permissions = await this.rolePermissions(); return role === "Administrator" || Boolean(permissions[role]?.[permissionId]); }
  async saveRolePermissions(input) {
    return this.mutate((data) => {
      data.rolePermissions ??= {};
      for (const role of ROLES) {
        data.rolePermissions[role] = Object.fromEntries(PERMISSION_CATALOG.map((permission) => [
          permission.id,
          role === "Administrator" ? true : input[`${role}__${permission.id}`] === "on"
        ]));
      }
    });
  }

  async saveMenu(input) { return this.mutate((data) => { const menu = data.menus.find((m) => m.location === "primary") ?? { id: 1, name: "Primary", location: "primary", items: [] }; if (!data.menus.includes(menu)) data.menus.push(menu); const labels = Array.isArray(input.label) ? input.label : [input.label].filter(Boolean); const urls = Array.isArray(input.url) ? input.url : [input.url].filter(Boolean); menu.items = labels.map((label, index) => ({ id: index + 1, label: String(label).trim(), url: String(urls[index] ?? "/").trim(), order: index + 1 })).filter((item) => item.label); }); }

  async addComment(postId, input) { return this.mutate((data) => data.comments.push({ id: Math.max(0, ...data.comments.map((c) => c.id)) + 1, postId: Number(postId), name: String(input.name).trim(), email: String(input.email).trim().toLowerCase(), content: String(input.content).trim(), status: "pending", createdAt: now() })); }
  async moderateComment(id, status) {
    const next = ["approved", "pending", "spam"].includes(String(status)) ? String(status) : "pending";
    return this.mutate((data) => { const comment = data.comments.find((c) => c.id === Number(id)); if (comment) comment.status = next; });
  }
  async replyToComment(id, input, author = {}) {
    const content = String(input?.content ?? "").trim();
    if (!content) return null;
    return this.mutate((data) => {
      const parent = data.comments.find((c) => c.id === Number(id));
      if (!parent) return;
      data.comments.push({
        id: Math.max(0, ...data.comments.map((c) => c.id)) + 1,
        postId: parent.postId,
        parentId: parent.id,
        name: String(author.name || "Staff").trim(),
        email: String(author.email ?? "").trim().toLowerCase(),
        content,
        status: "approved",
        staff: true,
        createdAt: now()
      });
      if (parent.status === "pending") parent.status = "approved";
    });
  }
  async deleteComment(id) { const rid = Number(id); return this.mutate((data) => { data.comments = data.comments.filter((c) => c.id !== rid && c.parentId !== rid); }); }

  async restoreRevision(id) { return this.mutate((data) => { const revision = data.revisions.find((r) => r.id === Number(id)); const post = revision && data.posts.find((p) => p.id === revision.postId); if (post) Object.assign(post, { title: revision.title, layout: revision.layout ?? "standard", content: revision.content, blocks: revision.blocks ?? [], excerpt: revision.excerpt, status: revision.status, updatedAt: now() }); }); }

  async backups() { return this.vault.list(); }

  // The Integrations screen is driven by this catalogue. Each provider's `id`
  // is also its key in the saved integrations object and in `integrationDefaults`,
  // so the backup destinations (googleDrive / mediacloudhub / webhook) keep the
  // exact shape BackupManager expects. Field `key` is the key inside that object;
  // the form input name is `<providerId>__<fieldKey>`.
  integrationCatalog() {
    return [
      {
        id: "backup", name: "Backup", blurb: "Ship a copy of every backup to off-site storage.",
        providers: [
          { id: "googleDrive", name: "Google Drive", description: "Paste an OAuth access token with the drive.file scope. Backups upload as JSON files.", required: ["accessToken"], fields: [
            { key: "accessToken", label: "Access token", secret: true, env: "GOOGLE_DRIVE_TOKEN" },
            { key: "folderId", label: "Folder ID", env: "GOOGLE_DRIVE_FOLDER_ID" }
          ] },
          { id: "mediacloudhub", name: "MediaCloudHub", description: "API key from mediacloudhub.com. Each backup is sent to the MediaCloudHub backups API.", required: ["apiKey"], fields: [
            { key: "apiKey", label: "API key", secret: true, env: "MEDIACLOUDHUB_API_KEY" },
            { key: "apiUrl", label: "API base URL", placeholder: "https://mediacloudhub.com/api/v1", env: "MEDIACLOUDHUB_API_URL" },
            { key: "bucket", label: "Bucket", env: "MEDIACLOUDHUB_BUCKET" }
          ] },
          { id: "webhook", name: "Custom webhook", description: "Any HTTPS endpoint. Each backup is POSTed as JSON with an optional shared-secret header.", required: ["url"], fields: [
            { key: "url", label: "Webhook URL", placeholder: "https://example.com/hooks/backup", env: "BACKUP_WEBHOOK_URL" },
            { key: "secret", label: "Shared secret", secret: true, env: "BACKUP_WEBHOOK_SECRET" }
          ] }
        ]
      },
      {
        id: "sms", name: "SMS", blurb: "Send transactional text messages and delivery alerts.",
        providers: [
          { id: "twilio", name: "Twilio", description: "Account SID, auth token and a sender number or Messaging Service SID.", required: ["accountSid", "authToken"], fields: [
            { key: "accountSid", label: "Account SID", env: "TWILIO_ACCOUNT_SID" },
            { key: "authToken", label: "Auth token", secret: true, env: "TWILIO_AUTH_TOKEN" },
            { key: "fromNumber", label: "From number", placeholder: "+15551234567", env: "TWILIO_FROM_NUMBER" }
          ] },
          { id: "vonage", name: "Vonage", description: "API key and secret from the Vonage (Nexmo) dashboard.", required: ["apiKey", "apiSecret"], fields: [
            { key: "apiKey", label: "API key", env: "VONAGE_API_KEY" },
            { key: "apiSecret", label: "API secret", secret: true, env: "VONAGE_API_SECRET" },
            { key: "brand", label: "Sender name", placeholder: "Noderyx", env: "VONAGE_BRAND" }
          ] },
          { id: "messagebird", name: "MessageBird", description: "Live access key from MessageBird. Originator is the sender shown to recipients.", required: ["accessKey"], fields: [
            { key: "accessKey", label: "Access key", secret: true, env: "MESSAGEBIRD_ACCESS_KEY" },
            { key: "originator", label: "Originator", placeholder: "Noderyx", env: "MESSAGEBIRD_ORIGINATOR" }
          ] },
          { id: "paid2marketing", name: "Paid2Marketing", description: "SMS service at paid2marketing.com. API key plus the sender ID shown to recipients.", required: ["apiKey"], fields: [
            { key: "apiKey", label: "API key", secret: true, env: "PAID2MARKETING_API_KEY" },
            { key: "senderId", label: "Sender ID", placeholder: "Noderyx", env: "PAID2MARKETING_SENDER_ID" },
            { key: "apiUrl", label: "API base URL", placeholder: "https://paid2marketing.com/api", default: "https://paid2marketing.com/api", env: "PAID2MARKETING_API_URL" }
          ] }
        ]
      },
      {
        id: "marketing", name: "Paid marketing", blurb: "Measure campaigns on your site and store ad platform credentials.",
        providers: [
          { id: "googleAds", name: "Google Ads", description: "Enter the Google tag ID to load the Google Ads tag on every public page. The API credentials are optional.", required: ["tagId"], fields: [
            { key: "tagId", label: "Google tag ID", placeholder: "AW-123456789", env: "GOOGLE_ADS_TAG_ID" },
            { key: "developerToken", label: "Developer token", secret: true, env: "GOOGLE_ADS_DEVELOPER_TOKEN" },
            { key: "customerId", label: "Customer ID", placeholder: "123-456-7890", env: "GOOGLE_ADS_CUSTOMER_ID" },
            { key: "refreshToken", label: "Refresh token", secret: true, env: "GOOGLE_ADS_REFRESH_TOKEN" }
          ] },
          { id: "metaAds", name: "Meta (Facebook) Pixel & Ads", description: "Enter the Pixel ID to load the Meta Pixel on every public page. The access token and ad account are optional.", required: ["pixelId"], fields: [
            { key: "pixelId", label: "Pixel ID", placeholder: "123456789012345", env: "META_ADS_PIXEL_ID" },
            { key: "accessToken", label: "Access token", secret: true, env: "META_ADS_ACCESS_TOKEN" },
            { key: "adAccountId", label: "Ad account ID", placeholder: "act_1234567890", env: "META_ADS_ACCOUNT_ID" }
          ] },
          { id: "linkedinAds", name: "LinkedIn Ads", description: "OAuth access token and the sponsored account ID.", required: ["accessToken", "accountId"], fields: [
            { key: "accessToken", label: "Access token", secret: true, env: "LINKEDIN_ADS_ACCESS_TOKEN" },
            { key: "accountId", label: "Account ID", env: "LINKEDIN_ADS_ACCOUNT_ID" }
          ] }
        ]
      },
      {
        id: "other", name: "Other", blurb: "Analytics, team chat notifications and email marketing.",
        providers: [
          { id: "slack", name: "Slack", description: "Incoming webhook URL. Publish and moderation events post to the channel.", required: ["webhookUrl"], fields: [
            { key: "webhookUrl", label: "Incoming webhook URL", secret: true, env: "SLACK_WEBHOOK_URL" },
            { key: "channel", label: "Channel override", placeholder: "#content", env: "SLACK_CHANNEL" }
          ] },
          { id: "mailchimp", name: "Mailchimp", description: "API key and audience (list) ID for syncing subscribers.", required: ["apiKey", "audienceId"], fields: [
            { key: "apiKey", label: "API key", secret: true, env: "MAILCHIMP_API_KEY" },
            { key: "audienceId", label: "Audience ID", env: "MAILCHIMP_AUDIENCE_ID" }
          ] },
          { id: "googleAnalytics", name: "Google Analytics 4", description: "Enter the Measurement ID to load Google Analytics on every public page. The API secret is optional.", required: ["measurementId"], fields: [
            { key: "measurementId", label: "Measurement ID", placeholder: "G-XXXXXXXXXX", env: "GA4_MEASUREMENT_ID" },
            { key: "apiSecret", label: "API secret", secret: true, env: "GA4_API_SECRET" }
          ] }
        ]
      }
    ];
  }

  integrationProviders() { return this.integrationCatalog().flatMap((category) => category.providers); }

  integrationDefaults() {
    const defaults = {};
    for (const provider of this.integrationProviders()) {
      defaults[provider.id] = {};
      for (const field of provider.fields) defaults[provider.id][field.key] = process.env[field.env] || field.default || "";
    }
    return defaults;
  }

  // Values are managed in the admin panel (Admin settings and Integrations).
  // Environment variables still work as a fallback, so sites that set them
  // before they were dropped from .env.example keep their connections.
  async integrations() {
    const stored = (await this.read()).integrations ?? {};
    const merged = {};
    for (const [group, fields] of Object.entries(this.integrationDefaults())) {
      merged[group] = {};
      for (const [field, fallback] of Object.entries(fields)) merged[group][field] = stored[group]?.[field] || fallback;
    }
    return merged;
  }

  async saveIntegrations(input) {
    const providers = this.integrationProviders();
    return this.mutate((data) => {
      const current = data.integrations ?? {};
      const next = {};
      for (const provider of providers) {
        next[provider.id] = {};
        for (const field of provider.fields) {
          const name = `${provider.id}__${field.key}`;
          const raw = String(input[name] ?? "").trim();
          // A blank secret field keeps whatever is stored unless its "remove" box is ticked; plain fields are replaced.
          const kept = input[`${name}__remove`] ? "" : current[provider.id]?.[field.key];
          next[provider.id][field.key] = field.secret ? (raw || kept || "") : raw;
        }
      }
      data.integrations = next;
    });
  }

  async backupDestinations() { return this.vault.describe(await this.integrations()); }

  async createBackup(destinationId = "local") {
    const contents = JSON.stringify(await this.read(), null, 2);
    const name = this.vault.filename();
    await this.vault.write(name, contents);
    const remote = await this.vault.push(destinationId, { name, contents, config: await this.integrations() });
    return { name, destination: destinationId, remote };
  }

  async readBackup(name) { return this.vault.read(name); }
  async deleteBackup(name) { await this.vault.remove(name); return name; }

  async restoreBackup(name) {
    const snapshot = JSON.parse(await this.vault.read(name));
    if (!snapshot || typeof snapshot !== "object" || !Array.isArray(snapshot.posts) || !Array.isArray(snapshot.users)) {
      throw new Error("That file is not a valid CMS snapshot");
    }
    await this.vault.write(this.vault.filename("cms-pre-restore"), JSON.stringify(await this.read(), null, 2));
    this.normalize(snapshot);
    await this.save(snapshot);
    return name;
  }
}
