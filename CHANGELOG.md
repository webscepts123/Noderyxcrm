# Changelog

## Unreleased

- Updated Noderyx Framework from 0.9.0 to 1.0.0 and required 1.x for new installs. A `public/logo.png` now supplies the browser icon and shared-link image on pages that do not set their own, and `npm run qa` also checks routes, controllers and security settings.
- Fixed `&` being escaped twice in links and form fields, which broke the "Open builder" link on the Plugins screen.
- Active plugins with an admin page now appear in the admin menu, under Installed plugins, with a Font Awesome icon chosen from what the plugin does. Plugins can set their own with `noderyx.icon` in `package.json`. The Plugins screen shows the same icons. Font Awesome Free 7.3.1 is bundled, so nothing loads from a CDN.
- Dashboard: site analytics now come first, above the welcome panel and the site monitor.
- Dashboard: added a Site monitor that updates every 15 seconds, with 12 widgets: needs attention, live visitors, server health, response time, requests and errors, publishing activity, sign-in security, content health, comments, editorial tasks, backups, and recent activity. Each can be hidden under Screen options, and people only see widgets their role has access to; server, request and sign-in widgets are for administrators.
- Dashboard: added a "Best times of the week" heatmap to the site analytics, and fixed long page titles running out of their card.
- Sign-in attempts are logged in `storage/monitor` for 30 days, with the time and, for successful ones, the person's name. Request and server figures are kept in memory, cover one server process, and start again after a restart.
- New sites open an install form on first start: site details, a generated application key, an optional MySQL, PostgreSQL or MongoDB connection with a test button, and one or more administrator logins with generated passwords. A one-time code printed in the server log protects it. Sites that already have `storage/cms.json` are not affected.
- New sites no longer get the `admin@example.com` / `changeme123` login. Setting `CMS_ADMIN_PASSWORD` before the first start still creates the administrator without the form; `npm run seed` now requires it.
- Admin settings: choose the main, heading and menu fonts, the text sizes, and the menu text weight.
- Admin settings: login form designer with a live preview — a separate login logo and brand name, wording, button shape, size, width and hover colour, form position, card width, corners and shadow, a gradient, solid or image background, and colours for the title, fields and borders. The email field is no longer pre-filled with `admin@example.com`.
- Admin settings: 19 more colours, covering menu headings, hover and active items, button text, links, page background, text, panels, borders, tables, form fields, and the login button.
- Fixed the active menu item, buttons and links ignoring the colours chosen in Admin settings. Sites on the default palette will see their buttons change from near-black to the green shown in the settings.
- Admin settings: added the integration settings (backup, SMS, paid marketing, Slack, Mailchimp, Google Analytics), and saved secrets can now be removed. Apart from Google Drive and MediaCloudHub, their variables are no longer in `.env.example`; variables already set on a site keep working until a value is saved in the admin panel.

## 1.2.0 — 2026-12-24

- Added site analytics to the dashboard: visitors, page views, sessions, bounce rate, time on site, pages per session, busiest hours, top pages, channels, sources, devices and browsers, for the last 7, 30 or 90 days. Counting is first-party and cookieless; data is kept in `storage/analytics` for 400 days. IP addresses are not stored.
- Google Analytics 4, Google Ads and the Meta (Facebook) Pixel now load on public pages when their ID is set under Integrations.
- Behind a proxy, set `TRUST_PROXY=true` so visitors are counted separately.

## 1.1.2 — 2026-11-19

- Added admin settings for custom workspace branding and a configurable login URL.
- Updated the npm publishing workflow to npm 12.2.3.

## 1.1.1 — 2026-11-05

- Updated Noderyx Framework from 0.7.2 to 0.9.0 and required 0.9.x for new installs.
- Raised the minimum Node.js version to 26 and aligned Docker, publishing, and deployment settings.
- Updated adm-zip to 0.6.1 to include its security fixes.
- Visual Builder: animated drag and drop with a floating drag preview, a labeled drop indicator, exact-position drops from the widget library, canvas, and navigator, smooth reorder (FLIP) animations, drop-in and removal effects, edge auto-scroll, and Esc to cancel.
- Visual Builder: hover toolbar on canvas widgets (drag, duplicate, delete), drag-to-reorder navigator, and keyboard shortcuts (Delete, Ctrl+D, Ctrl+C/V, Alt+↑/↓, Ctrl+Y, Esc).
- Visual Builder: advanced widget options — scroll-triggered entrance animations with duration and delay, hover effects, border, box shadow, max width, CSS ID anchors, custom CSS classes, and copy/paste style. Style controls now use live sliders and color pickers.
- Visual Builder: new Video, Gallery, Icon List, Star Rating, and Countdown widgets, plus a "Product launch" template. Published pages load `builder-runtime.js` for animations, counter count-up, progress fills, live countdowns, and video players; without it, content stays fully visible.

## 1.1.0 — 2026-09-07

- Redesigned the admin workspace around a responsive, green CMS navigation system with a fixed brand and scrollable menus.
- Added searchable content tables, status filters, sorting, pagination, and saved screen preferences.
- Added shared editorial tasks with priorities and due dates, plus persistent team notes.
- Included Noderyx Visual Builder as an active core plugin for posts and pages, with direct full-screen entry from the editor, content list, and Plugins screen.
- Added 12 widgets, drag handles, media selection, styling, responsive previews and visibility, layer navigation, starter templates, local reusable layouts, JSON import/export, undo/redo, and revision support.
- Added standard, full-width, and blank-canvas page layouts.
- Applied validated builder styles through external stylesheets compatible with the CMS content security policy.
- Added validation, persistence, rendering, and revision tests; added release checks before publishing.

### Updating an existing project

The npm package is a project generator. Installing a newer generator does not overwrite the application files in an existing CMS.

For an existing checkout of this repository, back up its data and commit or stash local customizations, then pull the release, install dependencies with `npm ci`, run `npm run build`, and restart the application. For cPanel installations using the included deployment script, use `bash deployment/deploy.sh`; its preservation rules retain `.env`, `storage/`, and uploaded media.

Existing posts and pages remain readable. Legacy visual blocks receive default styling when opened. Tasks and notes are created on first use; no database migration is required.

## 1.0.2

- Previous package version with GitHub Actions publishing and deployment support.
