// Loaded on public pages: counts the visit for the CMS dashboard and starts the
// Google and Meta tags configured under Integrations.
(() => {
  const config = document.currentScript?.dataset ?? {};

  // ---- CMS dashboard: no cookies, nothing stored in the browser ----
  if (config.collect) {
    const send = (payload) => {
      const body = new Blob([JSON.stringify(payload)], { type: "application/json" });
      if (!navigator.sendBeacon?.(config.collect, body)) {
        fetch(config.collect, { method: "POST", body, keepalive: true, credentials: "same-origin" }).catch(() => {});
      }
    };
    let id = "";
    let engaged = 0;
    let visibleSince = 0;

    const view = (referrer) => {
      id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, "0")).join("");
      engaged = 0;
      visibleSince = document.visibilityState === "visible" ? performance.now() : 0;
      const query = new URLSearchParams(location.search);
      const campaign = [query.get("utm_source"), query.get("utm_medium"), query.get("utm_campaign")].filter(Boolean).join(" / ");
      send({ type: "view", id, path: location.pathname, referrer, campaign });
    };
    const pause = () => {
      if (!visibleSince) return;
      engaged += performance.now() - visibleSince;
      visibleSince = 0;
      send({ type: "engage", id, ms: Math.round(engaged) });
    };

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") pause();
      else if (!visibleSince) visibleSince = performance.now();
    });
    addEventListener("pagehide", pause);
    // Back/forward restores the page without running this script again.
    addEventListener("pageshow", (event) => { if (event.persisted) view(""); });

    if (document.prerendering) document.addEventListener("prerenderingchange", () => view(document.referrer), { once: true });
    else view(document.referrer);
  }

  const load = (src) => {
    const script = document.createElement("script");
    script.async = true;
    script.src = src;
    document.head.appendChild(script);
  };

  // ---- Google Analytics 4 and Google Ads share one tag ----
  const google = [config.ga, config.ads].filter(Boolean);
  if (google.length) {
    window.dataLayer = window.dataLayer || [];
    window.gtag = window.gtag || function gtag() { window.dataLayer.push(arguments); };
    window.gtag("js", new Date());
    for (const tag of google) window.gtag("config", tag);
    load(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(google[0])}`);
  }

  // ---- Meta (Facebook) Pixel ----
  if (config.pixel && !window.fbq) {
    const fbq = function () { fbq.callMethod ? fbq.callMethod.apply(fbq, arguments) : fbq.queue.push(arguments); };
    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = "2.0";
    fbq.queue = [];
    window.fbq = fbq;
    window._fbq = window._fbq || fbq;
    fbq("init", config.pixel);
    fbq("track", "PageView");
    load("https://connect.facebook.net/en_US/fbevents.js");
  }
})();
