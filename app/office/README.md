# Pixel office

Sources of the Office dashboard view. This is the pixel office from
[agent-office](https://github.com/Thunderunruly/agent-office) by Thunderunruly
(MIT, see `LICENSE`), originally a DeepSeek Harness plugin.

- `src/` — painters, model and page, unchanged from the original.
- `scripts/build.mjs` — concatenates `src/` into `app/client/public/office/client.js`.
  The client's `dev` and `build` scripts run it; the output is not committed.

The dashboard side lives in `app/client/src/dashboard/themes/office` (loader and
host context) and `app/server/src/services/office-snapshot.ts` (data).
