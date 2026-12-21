# فينا خير

تطبيق ويب (موبايل أولًا، عربي RTL) لمحاضر اجتماعات اللجنة ومتابعة التكليفات ونقط الحضور والتنفيذ.

## Stack

- Frontend: vanilla ES modules, Bootstrap 5.3 RTL, no build step
- Backend: Cloudflare Workers + D1 (SQLite), single JSON `POST` endpoint
- Extras: Web Push (VAPID), optional AI assistant, Vitest on workerd

## Layout

| Path | Content |
| --- | --- |
| `index.html`, `css/`, `js/` | Frontend |
| `worker/src/` | API (start at `routes.js`) |
| `worker/migrations/` | D1 schema |
| `worker/test/` | Tests |

## Run

```bash
cd worker
npm ci
node tools/run-tests.mjs          # tests
npx wrangler d1 create talae3     # put the id in wrangler.toml
npx wrangler d1 migrations apply talae3 --remote
npx wrangler secret put PEPPER
node tools/make-admin.mjs --name "Admin" --phone 01xxxxxxxxx > admin.sql
npx wrangler d1 execute talae3 --remote --file=admin.sql
npx wrangler deploy
```

Then set `WEB_APP_URL` in `js/config.js`, add your site to `ALLOWED_ORIGINS`, and serve the frontend
(`python -m http.server 5273` locally, or Cloudflare Pages after `node copy-assets.mjs`).
