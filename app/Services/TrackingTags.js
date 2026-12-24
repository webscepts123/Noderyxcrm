/**
 * Google and Meta tags for the public site.
 *
 * Ids come from the Integrations screen (or .env) and are only used when they
 * match the format each platform issues, so a mistyped value never reaches a
 * page.
 */
const TAGS = [
  { key: "ga", name: "Google Analytics 4", provider: "googleAnalytics", field: "measurementId", pattern: /^G-[A-Z0-9]{4,20}$/, expected: "G-XXXXXXXXXX" },
  { key: "ads", name: "Google Ads", provider: "googleAds", field: "tagId", pattern: /^AW-\d{6,20}$/, expected: "AW-123456789" },
  { key: "pixel", name: "Meta (Facebook) Pixel", provider: "metaAds", field: "pixelId", pattern: /^\d{8,20}$/, expected: "digits only" }
];

const GOOGLE = {
  "script-src": ["https://*.googletagmanager.com"],
  "img-src": ["https://*.google-analytics.com", "https://*.googletagmanager.com"],
  "connect-src": ["https://*.google-analytics.com", "https://*.analytics.google.com", "https://*.googletagmanager.com", "https://www.google.com"]
};
const GOOGLE_ADS = {
  "script-src": ["https://www.googleadservices.com", "https://www.google.com", "https://googleads.g.doubleclick.net"],
  "img-src": ["https://www.google.com", "https://googleads.g.doubleclick.net", "https://www.googleadservices.com", "https://pagead2.googlesyndication.com"],
  "connect-src": ["https://www.google.com", "https://google.com", "https://googleads.g.doubleclick.net", "https://ad.doubleclick.net", "https://www.googleadservices.com", "https://pagead2.googlesyndication.com"],
  "frame-src": ["https://td.doubleclick.net", "https://www.googletagmanager.com"]
};
const META = {
  "script-src": ["https://connect.facebook.net"],
  "img-src": ["https://www.facebook.com"],
  "connect-src": ["https://www.facebook.com", "https://connect.facebook.net"]
};

const clean = (tag, integrations) => {
  const value = String(integrations?.[tag.provider]?.[tag.field] ?? "").trim();
  return tag.key === "pixel" ? value : value.toUpperCase();
};

/** The validated ids: `{ ga, ads, pixel }`, empty when missing or malformed. */
export function trackingTags(integrations) {
  return Object.fromEntries(TAGS.map((tag) => {
    const value = clean(tag, integrations);
    return [tag.key, tag.pattern.test(value) ? value : ""];
  }));
}

/** What the dashboard shows for each platform. */
export function trackingStatus(integrations) {
  return TAGS.map((tag) => {
    const value = clean(tag, integrations);
    const state = !value ? "off" : tag.pattern.test(value) ? "on" : "invalid";
    const label = { on: `On · ${value}`, off: "Not connected", invalid: `ID not valid (expected ${tag.expected})` }[state];
    return { name: tag.name, state, label };
  });
}

/** Allow only the hosts the configured tags need, on top of the existing policy. */
export function allowTrackingHosts(policy, tags) {
  const sets = [];
  if (tags.ga || tags.ads) sets.push(GOOGLE);
  if (tags.ads) sets.push(GOOGLE_ADS);
  if (tags.pixel) sets.push(META);
  if (!policy || !sets.length) return policy;
  const directives = new Map(policy.split(";").map((part) => part.trim()).filter(Boolean).map((part) => {
    const [name, ...sources] = part.split(/\s+/);
    return [name, sources];
  }));
  for (const set of sets) {
    for (const [name, hosts] of Object.entries(set)) {
      const sources = directives.get(name) ?? ["'self'"];
      directives.set(name, [...new Set([...sources, ...hosts])]);
    }
  }
  return [...directives].map(([name, sources]) => [name, ...sources].join(" ")).join("; ");
}
