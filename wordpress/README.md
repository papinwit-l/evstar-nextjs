# EVSTAR — WordPress CMS

Headless WordPress for the Next.js site. Everything custom lives in the
`evstar-core` plugin in this folder; the rest is free WordPress.org plugins.

## 1. Plugins (all free)

Install from **Plugins → Add New** in wp-admin:

| Plugin | Notes |
|---|---|
| Secure Custom Fields | Fields, repeaters, options page |
| WPGraphQL | `/graphql` endpoint |
| WPGraphQL for ACF | Exposes the fields in GraphQL (works with SCF) |
| EVSTAR Core | This folder. Upload `evstar-core.zip` via **Plugins → Add New → Upload Plugin**, or copy the `evstar-core` folder to `wp-content/plugins/` over FTP |

Activate the three free plugins first, then EVSTAR Core. Activation:

- creates the 7 site pages (หน้าแรก, สินค้า, บริการ, ผลงาน, เกี่ยวกับเรา,
  ขอใบเสนอราคา, นโยบายความเป็นส่วนตัว) and sets หน้าแรก as the front page;
  WordPress's default "Privacy Policy" draft is adopted and published, so
  replace its sample text
- creates the terms `dc-fast` / `ac` / `accessories` and
  `house` / `condo` / `office` / `factory` / `station`

### Starting content (EVSTAR Seed)

`evstar-seed.zip` imports the current site content — 13 products with photos,
categories, every page's fields, the privacy policy (as editable blocks) and
the site settings. Upload and activate it, open **Tools → EVSTAR Import**,
click **Run import**, check the site, then deactivate and delete it.

- Running it again only fills what is empty; tick *Overwrite* to replace.
- Portfolio cases are not imported (the mock ones are placeholders).
- Regenerate after changing the mocks: `npx tsx scripts/export-wp-seed.ts`,
  then zip `wordpress/evstar-seed`.

Don't install an SEO plugin, a page builder or a theme framework. Any default
theme is fine — nobody sees it.

## 2. WordPress settings

- **Settings → Permalinks → Post name.** Required for `/graphql`.
- **GraphQL → Settings:** leave *Public introspection* off in production
  (turn it on locally if you want the GraphiQL IDE to autocomplete).
- **Users:** give the client the **Editor** role, not Administrator.
  Editors can edit pages, products, portfolio, media and ตั้งค่าเว็บไซต์.

## 3. wp-config.php (over FTP)

On Cloudways the file is at `applications/<app>/public_html/wp-config.php`.
Add above `/* That's all, stop editing! */`:

```php
define( 'EVSTAR_NEXT_URL', 'https://www.<domain>' );          // no trailing slash
define( 'EVSTAR_REVALIDATE_SECRET', '<long random string>' );  // same as REVALIDATE_SECRET in Next.js
define( 'EVSTAR_LEAD_SECRET', '<another long random string>' ); // same as LEAD_SECRET in Next.js (quote form)
define( 'EVSTAR_GOOGLE_SA_EMAIL', '<name>@<project>.iam.gserviceaccount.com' ); // shown on the quote settings page
define( 'DISALLOW_FILE_EDIT', true );
```

With `EVSTAR_NEXT_URL` set:

- the WordPress front end 301-redirects to the Next.js site (`/about/` → `/about`)
- saving anything POSTs the affected cache tags to `{EVSTAR_NEXT_URL}/api/revalidate`
- the admin bar gets **รีเฟรชหน้าเว็บ** (refresh everything) and **ดูเว็บไซต์**

Without it, wp-admin shows a warning and nothing is redirected or revalidated.

## 4. Cloudways caching

GraphQL responses must not be cached by the server, or revalidation fetches
stale data.

- **Varnish:** Application → Application Settings → Varnish → add an exclusion
  for URL `/graphql`. (Or disable Varnish for this app entirely — it only
  serves API requests.)
- **Breeze** (if installed): Settings → Advanced → *Never cache these URLs* → `/graphql`.
- The Next.js side sends queries as **POST**, which neither layer caches anyway;
  the exclusions are a safety net.

## 5. Next.js environment (Vercel)

| Variable | Value |
|---|---|
| `WORDPRESS_GRAPHQL_URL` | `https://cms.<domain>/graphql` — unset = mock data |
| `REVALIDATE_SECRET` | same as `EVSTAR_REVALIDATE_SECRET` |
| `WP_REVALIDATE_SECONDS` | optional, default `3600` |
| `LEAD_SECRET` | same as `EVSTAR_LEAD_SECRET` |
| `GOOGLE_SERVICE_ACCOUNT_KEY` | service account JSON key (or base64 of it) — section 6 |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | notification email — section 6 |
| `TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | optional spam check, set both or neither |

Every WordPress query is cached in the Next.js data cache with
`revalidate: WP_REVALIDATE_SECONDS` and a tag. Edits refresh their tags
immediately through `/api/revalidate`, so the time-based revalidate is only a
safety net and can be raised (e.g. `86400`) to cut cache writes further.

## 6. Quote requests (leads)

Leads are stored in **Google Sheets**, not in WordPress. WordPress only hands
out the reference number and holds the (admin-only) settings.

```
Browser → Next.js server action (honeypot, Turnstile, validation)
        → POST /wp-json/evstar/v1/quote-ticket   (x-evstar-lead-secret)
          ← reference EVS-YYMMDD-NNN + Google Sheet + notification emails
        → append a row to the sheet's "Leads" tab (Google service account)
        → notification email via Gmail (App Password), Reply-To = customer
```

### One-time setup

1. **Google Cloud Console** (TYN Google account): create a project → enable
   **Google Sheets API** → IAM & Admin → **Service accounts** → create one
   (no roles needed) → Keys → **Add key → JSON**. Keep the file private.
2. **Gmail** (same or another TYN account): Google Account → Security →
   turn on **2-Step Verification** → **App passwords** → create one.
3. **Google Sheet:** create a sheet, **Share** it with the service account's
   email (`…@….iam.gserviceaccount.com`) as **Editor**.
4. **wp-config.php:** `EVSTAR_LEAD_SECRET` and `EVSTAR_GOOGLE_SA_EMAIL`
   (see section 3).
5. **wp-admin → ตั้งค่าเว็บไซต์ → ฟอร์มขอใบเสนอราคา** (administrators only):
   paste the sheet URL and the notification emails, then **บันทึก**.
6. **Vercel / .env.local:** `LEAD_SECRET`, `GOOGLE_SERVICE_ACCOUNT_KEY`
   (the JSON, or `base64 -w0 key.json`), `GMAIL_USER`, `GMAIL_APP_PASSWORD`.
7. Set **Settings → General → Timezone** to Bangkok.

### How it behaves

- **Reference numbers** `EVS-261209-001` restart at 001 every day (Bangkok
  time). The counter is one row per day in `wp_options`, incremented
  atomically in MySQL, so numbers never repeat. Counters older than 30 days
  are deleted automatically. The settings page shows the last 30 days, can
  clear previous days (e.g. test counters) and, after typing `RESET`, today.
  Resetting today when real leads already exist **creates duplicate numbers**.
- **The sheet:** on the first lead the site creates the `Leads` tab, the
  header row and a status dropdown (ใหม่ / ติดต่อแล้ว / เสนอราคาแล้ว /
  ปิดการขาย / ไม่สนใจ). The site only appends rows; staff can sort, filter,
  colour, add notes and add columns on the right. Don't rename the tab or
  reorder the first 14 columns. Values are written as plain text: phone
  numbers keep their leading 0 and nothing typed by a visitor runs as a
  formula.
- **Changing the sheet:** paste the new URL on the settings page and share the
  new sheet with the service account. Changes are logged on that page.
- **Failures:** WordPress unreachable → temporary reference
  (`EVS-261209-1840K7`) and a warning in the email; sheet not shared or wrong
  URL → the email says the lead exists only in that email; both sheet and
  email failing → the visitor sees an error and is asked to call or LINE.
- **Rate limit:** 5 requests per visitor per 10 minutes.
- **PDPA:** to delete a customer's data, delete their row in the sheet (and
  the notification email). There is no automatic retention in Sheets.
- These settings are not in GraphQL and Editors can't change them, so CMS
  access alone cannot redirect customer data.
- On Cloudways, check that bot protection / the firewall does not block
  `POST /wp-json/evstar/v1/quote-ticket` from Vercel.

Plugin v0.3.0 removes the earlier WordPress lead storage (post type
`quote_request`, role ฝ่ายขาย, CSV export) on the first admin page load after
updating, including any leads saved there.

## 7. Domain and SSL

Point `cms.<domain>` at the Cloudways server, add it under Domain Management,
and enable the free Let's Encrypt certificate. Then add the host to
`images.remotePatterns` in `next.config.ts`.

## GraphQL reference

```graphql
query Home {
  evstarPage(key: HOME) {           # HOME PRODUCTS SERVICES PORTFOLIO ABOUT QUOTE PRIVACY_POLICY
    homePage { hero { title primary { label href } } ... }
    pageSeo { seoTitle seoDescription }
  }
}

query Products {
  products(first: 100, where: { orderby: { field: MENU_ORDER, order: ASC } }) {
    nodes {
      title slug menuOrder
      featuredImage { node { sourceUrl altText mediaDetails { width height } } }
      productCategories { nodes { slug } }
      productFields { brand kicker tagline ctaType features { text } specs { label value } audience }
    }
  }
  productCategories { nodes { slug name productCategoryFields { navLabel title lead order } } }
}

query Portfolio {
  portfolioCases(first: 100) {
    nodes {
      title featuredImage { node { sourceUrl altText mediaDetails { width height } } }
      siteTypes { nodes { slug name } }
      portfolioFields { location featuredOnHome review { quote author context }
        model { nodes { ... on Product { title slug } } } }
    }
  }
}

query Settings {
  siteSettings { siteSettingsFields { nameTh nameEn phone email lineUrl address openingHours mapUrl
    meterSizes { value label } responseTime } }
}
```

Shapes to handle in the mappers:

- **Product pickers** (`featuredProduct.product`, `gridProducts[].product`,
  `portfolioFields.model`) return a connection: `product.nodes[0]`.
- **Selects** (`ctaType`, `services[].icon`) return a list: `ctaType[0]`.
- **Text lists** (`features`, `bullets`, `paragraphs`) return `[{ text }]`.
- **Images** return `{ node { sourceUrl altText mediaDetails { width height } } }`.
- Textareas keep raw `\n` — pass straight to `<Phrases>`.

## Field structure

Field groups are registered in PHP (`inc/fields.php`), not in the SCF UI, so
they are versioned in git and identical on every environment. To change a
field, edit the PHP and redeploy the plugin; **don't** create or edit field
groups under ACF/SCF → Field Groups.

Field keys are `field_evstar_<group>_<path>` (e.g. `field_evstar_home_hero_title`).
Several pages share field names (`hero`, `cta`, `title`), so any script that
writes content with `update_field()` must use **keys**, not names.

Site pages are protected: they can't be deleted, unpublished or re-slugged,
because Next.js asks for them by key.
