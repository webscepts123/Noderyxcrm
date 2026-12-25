# Noderyx CMS

A lightweight WordPress-style CMS built natively on Noderyx Framework.

## Create a CMS project

From this starter repository, create and install a fresh CMS with:

```bash
npm run cms:new -- ../my-cms
```

After running `npm link` once in this starter, the command is available from
any directory:

```bash
nodecms create my-cms
```

The command copies only project files, generates a fresh `APP_KEY`, creates a
new `.env`, excludes existing content and credentials, and runs `npm install`.
Use `--no-install` when dependencies should be installed later.

After the starter is linked or published as a CLI package, the equivalent is:

```bash
nodecms create my-cms
```

Then start the project and open the setup address it prints:

```bash
cd ../my-cms
npm run dev
```

## First-run setup

A site without `storage/cms.json` shows an install form at `/install`. It asks for:

1. **Site**: name, address, and an optional private login address.
2. **Security key**: generate an `APP_KEY`, or keep the one already in `.env`.
3. **Database**: none, MySQL/MariaDB, PostgreSQL, or MongoDB, with a connection
   test. The CMS keeps its own content in `storage/cms.json`; the database is for
   plugins and migrations.
4. **Administrators**: one or more logins, each with a generated or chosen password.

The form needs the one-time setup code. It is part of the address printed in the
server log, and is saved in `storage/.install-code` for hosts without log access.
The application needs write access to `.env` and `storage/`. When setup finishes,
the site starts on the same port and `/install` stops working.

To install without the form, set `CMS_ADMIN_NAME`, `CMS_ADMIN_EMAIL`,
`CMS_ADMIN_PASSWORD`, and `APP_KEY` before the first start.

The CMS login is available at `/nodecms/login` unless you chose another address.

Core CMS modules include content and revisions, categories, comments and
moderation, image uploads and remote media, navigation menus, multiple themes,
users and roles, SEO controls, and JSON backups.

Administrators can install themes and plugins from their management screens.
Theme ZIPs require `theme.json` and `style.css`; plugin ZIPs require a
`package.json`. Uploaded plugin code is loaded after restarting the app.

An active plugin with an `adminUrl` (or `settingsUrl`) on this site gets a link in
the admin menu. Its [Font Awesome](https://fontawesome.com/search?ic=free) icon is
chosen from the plugin's name, keywords, category and description. To choose the
icon yourself, set `icon` in the plugin's `package.json`:

```json
{ "noderyx": { "adminUrl": "/nodecms/shop", "icon": "fa-solid fa-cart-shopping" } }
```

Free solid and brand icons work, for example `"fa-brands fa-stripe"`.

## Run this project

Requires Node.js 26 or newer and Noderyx Framework 1.0.x.

```powershell
npm install
npm run dev
```

Open `http://localhost:3000` for the public site. The CMS is namespaced under
`/nodecms`: use `/nodecms/login` to sign in and `/nodecms` for the dashboard.

The first run opens the install form described above. To add or reset an
administrator later, set `CMS_ADMIN_EMAIL` and `CMS_ADMIN_PASSWORD` in `.env`,
run `npm run seed`, then remove the password from `.env`.

The public site loads the built-in `default` theme through `ThemeManager`. Theme
selection is stored in CMS settings and safely falls back to the default theme.

## Built-in visual builder

Noderyx Visual Builder is an active core CMS plugin; no installation or license key is needed. Open a post or page and choose **Open full builder**, or use **Build** in the content list. The Plugins screen also links directly to a new builder page.

- Add and reorder 12 widgets: hero, heading, text, image, button, two-column text, quote, divider, spacer, card, call to action, and list.
- Select a widget on the canvas or in Navigator to edit its content, colors, spacing, font size, alignment, corners, and responsive visibility. Image widgets can use the CMS media library.
- Use desktop, tablet, and mobile previews. Hidden widgets remain selectable in edit mode; **Preview** applies visibility rules.
- Insert starter layouts, undo/redo changes, duplicate widgets, and import/export layout JSON. **Save layout as template** stores one reusable layout in the current browser; JSON export lets you transfer it elsewhere.
- Choose Standard, Full width, or Blank canvas in the editor's publishing panel. Blank canvas removes the site's header/footer and article heading.
- **Back to editor** keeps changes in the form. **Save content** persists the current post/page with its selected draft/published status. Existing revisions include widget styles and the page layout.

Text from an existing article is imported as a text widget when opening an empty builder. Visual widgets take precedence over fallback text on the published site. The canvas previews content; the site's active theme can affect typography and surrounding layout. This is a native Noderyx builder, not an Elementor installation; it does not yet provide nested widget containers, popups, dynamic database fields, or a site-wide header/footer designer.
