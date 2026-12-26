Copies of the libraries the web app uses, unmodified, served from here so the page never runs code from anyone else's server.

| File | From | License |
|---|---|---|
| `supabase.js` | `@supabase/supabase-js` 2.120.0, `dist/umd/supabase.js` | MIT |
| `qrcode.mjs` | `qrcode-generator` 2.0.4, `dist/qrcode.mjs` | MIT |
| `plus_jakarta_sans.ttf` | the app's font (`app/src/main/res/font`) | SIL OFL 1.1 |

To update one: `npm pack <name>@<version>`, copy the file over, and change the version here.
