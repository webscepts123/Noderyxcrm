import { readFileSync } from "node:fs";

/** Used when nothing about a plugin suggests a better icon. */
export const DEFAULT_PLUGIN_ICON = "fa-solid fa-puzzle-piece";

/** Topics in the order they are tried, each with the words that suggest it. */
const TOPICS = [
  ["cart-shopping", "shop store ecommerce commerce woocommerce cart checkout storefront"],
  ["credit-card", "payment payments pay billing"],
  ["file-invoice-dollar", "invoice invoices invoicing accounting"],
  ["calendar-check", "booking bookings appointment appointments reservation reservations"],
  ["calendar-days", "calendar event events schedule scheduler"],
  ["chart-line", "analytics statistics stats report reports reporting tracking insights metrics"],
  ["magnifying-glass", "seo search sitemap"],
  ["shield-halved", "security firewall captcha antispam spam protection"],
  ["user-lock", "login auth authentication sso membership memberships 2fa"],
  ["envelope", "email mail mailer smtp newsletter newsletters"],
  ["comments", "chat chatbot messaging livechat forum forums"],
  ["headset", "support helpdesk ticket tickets"],
  ["rectangle-list", "form forms survey surveys poll polls quiz"],
  ["address-book", "crm contact contacts lead leads customer customers"],
  ["images", "gallery galleries slider carousel photo photos lightbox"],
  ["video", "video videos player streaming"],
  ["share-nodes", "social share sharing"],
  ["gauge-high", "performance speed cache caching optimizer optimization"],
  ["database", "database backup backups migration"],
  ["language", "translate translation translations multilingual language languages i18n"],
  ["location-dot", "map maps location locations locator"],
  ["bullhorn", "marketing ads advertising campaign campaigns popup popups"],
  ["star", "review reviews rating ratings testimonial testimonials"],
  ["truck-fast", "shipping delivery logistics"],
  ["boxes-stacked", "inventory stock warehouse"],
  ["graduation-cap", "lms course courses learning education"],
  ["briefcase", "job jobs career careers recruitment portfolio"],
  ["utensils", "restaurant recipe recipes food"],
  ["robot", "ai assistant automation bot"],
  ["cookie-bite", "cookie cookies gdpr consent"],
  ["file-import", "import importer export exporter"],
  ["bell", "notification notifications alerts"],
  ["palette", "design styles colors"],
  ["pen-to-square", "editor blog content"],
  ["code", "developer snippet snippets api webhook webhooks"]
];

const TOPIC_BY_WORD = new Map(TOPICS.flatMap(([icon, words]) => words.split(" ").map((word) => [word, icon])));

/** Real icon names that say nothing useful when they turn up as a word in a plugin name. */
const AMBIGUOUS = new Set([
  "bars", "buffer", "check", "edge", "equals", "fly", "hive", "hips", "ideal", "less", "medium", "meta", "minus", "mix",
  "mixer", "opera", "pix", "plug", "plus", "rev", "stack", "supple", "swift", "threads", "unity", "vine", "won"
]);

/** Icon names in the bundled Font Awesome stylesheet; brand icons follow the brands @font-face. */
function readCatalog() {
  try {
    const css = readFileSync(new URL("../../public/fontawesome/css/all.min.css", import.meta.url), "utf8");
    const names = (part) => new Set([...part.matchAll(/((?:\.fa-[a-z0-9-]+,?)+)\{--fa:/g)].flatMap(([, list]) => list.split(",").map((item) => item.slice(4))));
    const split = css.indexOf('@font-face{font-family:"Font Awesome 7 Brands"');
    return { solid: names(css.slice(0, split)), brands: names(css.slice(split)) };
  } catch {
    return { solid: new Set(), brands: new Set() };
  }
}

const catalog = readCatalog();

function classes(name, preferBrand = true) {
  const solid = catalog.solid.has(name) ? `fa-solid fa-${name}` : "";
  const brand = catalog.brands.has(name) ? `fa-brands fa-${name}` : "";
  return preferBrand ? brand || solid : solid || brand;
}

/**
 * Icon a plugin asks for: "cart-shopping", "fa-cart-shopping", "fa-brands fa-stripe" or "fab fa-stripe".
 * Returns "" for an unknown name, so a typo falls back to the automatic icon instead of an empty box.
 */
function declaredIcon(value) {
  if (typeof value !== "string") return "";
  const tokens = value.trim().toLowerCase().split(/\s+/);
  const wantsBrand = tokens.some((token) => token === "fab" || token === "fa-brands");
  for (const token of tokens) {
    const found = classes(token.replace(/^fa-/, ""), wantsBrand);
    if (found) return found;
  }
  return "";
}

function wordsIn(value) {
  return String(value ?? "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function topicIcon(words) {
  const word = words.find((item) => TOPIC_BY_WORD.has(item));
  return word ? classes(TOPIC_BY_WORD.get(word)) : "";
}

/** A brand ("Stripe Payments"), then a topic ("Shop"), then any icon with the same name ("Umbrella"). */
function iconFromName(words) {
  const usable = words.filter((word) => word.length > 2 && !AMBIGUOUS.has(word));
  const brand = usable.find((word) => catalog.brands.has(word));
  if (brand) return `fa-brands fa-${brand}`;
  const topic = topicIcon(words);
  if (topic) return topic;
  const pairs = words.slice(1).map((word, index) => `${words[index]}-${word}`);
  const singular = usable.filter((word) => word.endsWith("s")).map((word) => word.slice(0, -1));
  const match = [...pairs, ...usable, ...singular].find((name) => catalog.solid.has(name) && !AMBIGUOUS.has(name));
  return match ? `fa-solid fa-${match}` : "";
}

/** Font Awesome classes for a plugin: the icon it declares, else the best match for what it says it does. */
export function pluginIcon({ icon, name, id, keywords, category, description } = {}) {
  const bareId = String(id ?? "").replace(/^@[^/]+\//, "");
  const tags = (Array.isArray(keywords) ? keywords : []).filter((word) => typeof word === "string");
  return declaredIcon(icon)
    || iconFromName(wordsIn(name))
    || iconFromName(wordsIn(bareId))
    || topicIcon(tags.flatMap(wordsIn))
    || topicIcon(wordsIn(category))
    || topicIcon(wordsIn(description))
    || DEFAULT_PLUGIN_ICON;
}

export const topicIcons = TOPICS.map(([icon]) => icon);
export const hasSolidIcon = (name) => catalog.solid.has(name);
