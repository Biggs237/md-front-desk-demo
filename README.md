# md-front-desk-demo

Internal Digital Front Desk demo (Mahoney Digital), built on Nuance Labs. Static page plus one serverless function.

- `public/` static page. `src/app.js` is bundled into `public/` by `npm run build`.
- `api/session.js` checks the demo access code, rate limits, then mints a Nuance session token.
- Env vars (Vercel, never in the repo): `NUANCE_API_KEY`, `DEMO_CODE`.
- Preview deploys only. Keep Deployment Protection on. No production deploy without approval.
