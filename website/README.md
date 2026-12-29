# React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `oxlint-tsgolint` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.

### Survival scores

The Leaderboard's **Survival Scores** tab displays the top 50 personal bests from
completed signed-in Survival Online runs. The same-origin
`GET /api/survival-scores` route uses the existing
`server/sql/037_survival_runs.sql` high-score view on the authoritative server.
It sends only public profile names/IDs, score, and wave; no raw run history or
service-role credentials go to the website. Signed-in players can also see
their own best via the existing RLS-protected view, even outside the top 50.
Difficulty is not stored in the existing schema, so scores are combined across
difficulties. Vite proxies the read-only route to the local authoritative
server using `CHAIN_REVIVAL_DEV_API_PORT` (default 3000).
