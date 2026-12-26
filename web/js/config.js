// Which Supabase project the web app talks to. Left empty in git: the "Web app" workflow fills it in
// from the repository secrets when it publishes the site. Both values are public by design (they're in
// the Android app too); row-level security is what protects the data.
export const SUPABASE_URL = "";
export const SUPABASE_ANON_KEY = "";
// From developers.giphy.com, for searching GIFs and stickers. Without it you can still send your own.
export const GIPHY_KEY = "";
