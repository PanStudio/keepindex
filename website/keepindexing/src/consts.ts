/** Site name. Appended to every page title and used as `og:site_name`. */
export const SITE_NAME = "KeepIndex";
/** Canonical promise and tagline. */
export const SITE_TAGLINE = "Search your world. Keep it yours.";
/** Fallback meta description for pages that don't set their own. */
export const SITE_DESCRIPTION =
  "Private search on your computer. Your choice of AI. Search selected folders, vaults, browser history, and the web with KeepIndex. Install locally; keep your own index.";
/** Commands that install and start the app. */
export const INSTALL_COMMAND = `git clone https://github.com/panmorphic/keepindex
cd keepindex
docker compose up -d --build`;
/** Canonical origin. Resolves canonical URLs, social images, and the sitemap. */
export const SITE_URL = "https://keepindex.ing";

const rawGa4Id = (import.meta.env.PUBLIC_GA4_MEASUREMENT_ID ?? "").trim();
if (!/^(?:G-[A-Z0-9]+)?$/.test(rawGa4Id)) {
  throw new Error(
    "PUBLIC_GA4_MEASUREMENT_ID must be empty or a GA4 measurement id (G-...).",
  );
}
/** Optional Google Analytics 4 measurement id (G-...), set via PUBLIC_GA4_MEASUREMENT_ID. */
export const GA4_MEASUREMENT_ID = rawGa4Id;
/** BCP 47 locale tag used to format dates and numbers. */
export const SITE_LOCALE = "en-US";
/**
 * Routes kept out of search results. Each is excluded from the sitemap and
 * served with a `robots: noindex, nofollow` tag, so the two can't disagree.
 *
 * Surrounding slashes are optional: `"/thanks"`, `"thanks"` and `"/thanks/"`
 * all match the same route.
 */
export const NOINDEX_ROUTES: string[] = ["/404"];
