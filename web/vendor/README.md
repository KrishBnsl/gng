Copies of the libraries the web app uses, served from here so the page never runs code from anyone else's server. The scripts are unmodified.

| File | From | License |
|---|---|---|
| `supabase.js` | `@supabase/supabase-js` 2.120.0, `dist/umd/supabase.js` | MIT |
| `qrcode.mjs` | `qrcode-generator` 2.0.4, `dist/qrcode.mjs` | MIT |
| `plus_jakarta_sans.woff2`, `plus_jakarta_sans_ext.woff2` | the app's font (`app/src/main/res/font`), split by letter and compressed | SIL OFL 1.1 |
| `bricolage_grotesque.woff2` | Bricolage Grotesque v10 from Google Fonts, Latin letters, weight 800 | SIL OFL 1.1 |

To update one: `npm pack <name>@<version>`, copy the file over, and change the version here.

The fonts are made from the app's `.ttf` with `pyftsubset` (`pip install fonttools brotli`), once per `unicode-range` in `css/app.css`:
`pyftsubset plus_jakarta_sans.ttf --unicodes="<range>" --flavor=woff2 --layout-features='kern,liga,calt,ccmp,locl,mark,mkmk,tnum,lnum,case' --output-file=<name>.woff2`
