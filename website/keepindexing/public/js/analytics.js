// Google Analytics 4 with Consent Mode v2 (mirrors pancode.dev).
// Every storage type starts denied; Accept grants analytics_storage only.
// Pages include this script only when PUBLIC_GA4_MEASUREMENT_ID is set.
(() => {
  const id = document.currentScript?.dataset.ga4;
  if (!id) return;
  const key = "keepindex-analytics-consent";
  window.dataLayer = window.dataLayer || [];
  function gtag() {
    window.dataLayer.push(arguments);
  }

  let choice = null;
  try {
    choice = localStorage.getItem(key);
  } catch {
    /* Storage is optional; the choice then lasts for this page only. */
  }

  gtag("consent", "default", {
    analytics_storage: "denied",
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
  });
  if (choice === "granted") {
    gtag("consent", "update", { analytics_storage: "granted" });
  }
  gtag("set", "ads_data_redaction", true);
  gtag("js", new Date());
  gtag("config", id, {
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
  });

  // Load gtag.js after the page finishes loading so it never competes with first paint.
  const load = () => {
    const script = document.createElement("script");
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
    document.head.append(script);
  };
  if (document.readyState === "complete") load();
  else addEventListener("load", load, { once: true });

  const banner = document.querySelector("[data-consent]");
  const show = () => {
    for (const state of document.querySelectorAll("[data-consent-state]")) {
      state.textContent =
        choice === "granted"
          ? "accepted"
          : choice === "denied"
            ? "declined"
            : "not made yet";
    }
    if (banner) banner.hidden = choice === "granted" || choice === "denied";
  };

  // Expire Google Analytics cookies on every parent domain as well as the current host.
  const forgetCookies = () => {
    const parts = location.hostname.split(".");
    const scopes = [
      "",
      ...parts.map((_, i) => `; domain=${parts.slice(i).join(".")}`),
    ];
    for (const cookie of document.cookie.split(";")) {
      const name = cookie.split("=")[0].trim();
      if (!/^_ga(?:_|$)/.test(name)) continue;
      for (const scope of scopes) {
        document.cookie = `${name}=; Max-Age=0; path=/${scope}`;
      }
    }
  };

  for (const button of document.querySelectorAll("[data-consent-choice]")) {
    button.addEventListener("click", () => {
      choice =
        button.dataset.consentChoice === "granted" ? "granted" : "denied";
      try {
        localStorage.setItem(key, choice);
      } catch {
        /* The choice still applies to this page. */
      }
      gtag("consent", "update", { analytics_storage: choice });
      if (choice === "denied") forgetCookies();
      show();
    });
  }
  show();

  const installCommand =
    /\b(docker\s+compose\s+up|keepidx\s+start|git\s+clone\s+https:\/\/github\.com\/panmorphic\/keepindex)\b/;
  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const copy = target?.closest("[data-copy]");
    const command = copy?.dataset.copy ?? "";
    const match = command.match(installCommand);
    if (match) {
      const method = match[1].startsWith("docker")
        ? "docker"
        : match[1].startsWith("keepidx")
          ? "cli"
          : "git";
      gtag("event", "copy_install", { method });
    }
    const link = target?.closest("a[href]");
    if (link) {
      try {
        const url = new URL(link.href, location.href);
        if (/(?:^|\.)github\.com$/.test(url.hostname)) {
          gtag("event", "outbound_click", {
            link_domain: url.hostname,
            link_url: url.href,
          });
        }
      } catch {
        /* Ignore malformed hrefs. */
      }
    }
  });
})();
