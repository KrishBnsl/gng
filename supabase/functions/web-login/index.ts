// gng web-login: lets a phone log a browser in by scanning its QR code (migration 0021).
//
// The phone calls this as whoever is logged in on it, and gets a token that logs in to that same account once.
// It passes the token on encrypted for the browser it scanned, so nobody else can use it. No email is sent.
//
// Deploy with --no-verify-jwt: who's calling is checked here.
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.

import { createClient } from "npm:@supabase/supabase-js@2";

const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

Deno.serve(async (req) => {
  const jwt = /^Bearer (.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1];
  const user = jwt && (await supabase.auth.getUser(jwt)).data.user;
  if (!user || !user.email) return Response.json({ error: "Log in first" }, { status: 401 });

  const { data, error } = await supabase.auth.admin.generateLink({ type: "magiclink", email: user.email });
  if (error || data.user.id !== user.id) {
    console.error("no login token", error?.message);
    return Response.json({ error: "Couldn't log the browser in. Try again." }, { status: 500 });
  }
  return Response.json({ token: data.properties.hashed_token }, { headers: { "cache-control": "no-store" } });
});
