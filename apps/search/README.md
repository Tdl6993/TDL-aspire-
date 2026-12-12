# @tdl/brain-search

Private **TDL Brain** search web app: Cloudflare Worker serves an HTML UI and `/api/search`.

Demo mode searches **bundled fixture pages** (`fixtures/pages.json`). An R2 binding placeholder (`BRAIN_PAGES`) is documented in `wrangler.toml` for a future live store.

## Access

**Private / team only.** Do not make this Worker public without auth (Cloudflare Access, Zero Trust, or equivalent). Do not rely on obscurity.

## Develop

```bash
cd apps/search
npm install
npx wrangler dev
```

Open the local URL, search for `rain` or `COI`.

## Deploy

Only after access controls are in place:

```bash
npx wrangler deploy
```

Keep `workers_dev` off (or protect it) until auth is configured.

## Brand

UI brand is **TDL Brain** — forest accent on warm paper, not a purple gradient theme.
