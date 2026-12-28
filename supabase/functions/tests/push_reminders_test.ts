// Reminders in the push function: who gets one, and what the phone receives.
// The real function runs here; only the network (database, Google, FCM) is made up.
//
//   deno test --no-lock --allow-env --allow-read supabase/functions/tests

import { assertEquals } from "jsr:@std/assert@1";

const GROUP = "gang-1";
const future = new Date(Date.now() + 3_600_000).toISOString();
const past = new Date(Date.now() - 3_600_000).toISOString();

const phone = (user_id: string, muted_until: string | null = null) =>
  ({ user_id, token: `phone-${user_id}`, muted_until, unread: 2, unread_total: 5, unread_chats: 3 });
const recipients = [phone("aman"), phone("riya", future), phone("kabir", future), phone("zoya", past), phone("dev")];
const rsvps = [
  { plan_id: "plan-1", user_id: "aman", answer: "in" },
  { plan_id: "plan-1", user_id: "riya", answer: "maybe" },
  { plan_id: "plan-1", user_id: "zoya", answer: "out" },
  { plan_id: "plan-2", user_id: "dev", answer: "in" },
];

// deno-lint-ignore no-explicit-any
type Json = any;
let sent: Json[] = [];
let rsvpsDown = false;
let unreachable: string[] = [];
let group: Json = { name: "Hostel gang", kind: "gang", dm_status: "accepted", requested_by: null };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function fakeFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (url.hostname === "oauth2.googleapis.com") return json({ access_token: "google-token", expires_in: 3600 });
  if (url.hostname === "fcm.googleapis.com") {
    assertEquals(request.headers.get("Authorization"), "Bearer google-token");
    const { message } = await request.json();
    if (unreachable.includes(message.token)) return json({}, 503);
    sent.push(message);
    return json({});
  }
  switch (url.pathname) {
    case "/rest/v1/rpc/push_recipients":
      const { p_group, p_except } = await request.json();
      assertEquals(p_group, GROUP);
      return json(recipients.filter((r) => r.user_id !== p_except));
    case "/rest/v1/groups":
      return json([group]);
    case "/rest/v1/profiles":
      return json([{ display_name: "Aman" }]);
    case "/rest/v1/plan_rsvps": {
      if (rsvpsDown) return json({ message: "down" }, 400);
      // Answers like the database would, so a wrong filter shows up as wrong recipients.
      const plan = url.searchParams.get("plan_id")?.replace(/^eq\./, "");
      const answers = url.searchParams.get("answer")?.replace(/^in\.\(|\)$/g, "").split(",") ?? [];
      return json(rsvps.filter((r) => r.plan_id === plan && answers.includes(r.answer)));
    }
  }
  throw new Error(`unexpected request: ${request.url}`);
}

async function testKey(): Promise<string> {
  const { privateKey } = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", privateKey));
  return `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----`;
}

// The function reads its settings and starts serving as soon as it's imported.
Deno.env.set("SUPABASE_URL", "http://supabase.test");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "service-key");
Deno.env.set("WEBHOOK_SECRET", "s3cret");
Deno.env.delete("RELEASE_SECRET");
Deno.env.set("FIREBASE_SERVICE_ACCOUNT", JSON.stringify({
  project_id: "gng-test", client_email: "push@gng.test", private_key: await testKey(),
}));
globalThis.fetch = fakeFetch;
let handler: (req: Request) => Promise<Response>;
Object.defineProperty(Deno, "serve", { value: (h: typeof handler) => { handler = h; } });
await import("../push/index.ts");

/** Posts what send_due_reminders() posts; returns the FCM messages that went out. */
async function remind(record: Record<string, unknown>, secret = "s3cret", table = "reminders") {
  sent = [];
  const response = await handler(new Request("http://push.test", {
    method: "POST",
    headers: { "x-webhook-secret": secret },
    body: JSON.stringify({ type: "INSERT", table, record, old_record: null }),
  }));
  await response.text();
  return { status: response.status, messages: sent, to: sent.map((m) => m.token).sort() };
}

const plan = {
  kind: "plan", ref_id: "plan-1", group_id: GROUP, type: "lunch",
  title: "Lunch together?", place: "Mic Mac", at: "2026-10-13T07:30:00+00:00",
};
const exam = {
  kind: "exam", ref_id: "exam-1", group_id: GROUP, type: "midterm",
  title: "Data Structures", place: null, at: "2026-10-14",
};

// supabase-js keeps timers of its own.
const test = (name: string, fn: () => Promise<void>) => Deno.test({ name, fn, sanitizeOps: false, sanitizeResources: false });

test("a plan reminds whoever said in or maybe, even if they muted the chat", async () => {
  const { status, to } = await remind(plan);
  assertEquals(status, 200);
  assertEquals(to, ["phone-aman", "phone-riya"]);
});

test("an exam reminds everyone who hasn't muted the chat", async () => {
  const { to } = await remind(exam);
  assertEquals(to, ["phone-aman", "phone-dev", "phone-zoya"]); // Zoya's mute is over
});

test("a plan's reminder has everything the phone needs", async () => {
  const { messages } = await remind(plan);
  assertEquals(messages.find((m) => m.token === "phone-aman"), {
    token: "phone-aman",
    data: {
      type: "reminder", reminder: "plan", ref_id: "plan-1", group_id: GROUP, event_type: "lunch",
      title: "Lunch together?", place: "Mic Mac", at: "2026-10-13T07:30:00+00:00",
      group_name: "Hostel gang", group_kind: "gang",
      unread: "2", unread_total: "5", unread_chats: "3",
    },
    // Useless once the plan has started.
    android: { priority: "HIGH", ttl: "1800s" },
  });
});

test("an exam's reminder has no place and lasts the night", async () => {
  const { messages } = await remind(exam);
  assertEquals("place" in messages[0].data, false);
  assertEquals(messages[0].data.reminder, "exam");
  assertEquals(messages[0].data.event_type, "midterm");
  assertEquals(messages[0].android.ttl, "43200s");
});

test("if the answers can't be looked up, nobody is bothered", async () => {
  rsvpsDown = true;
  try {
    assertEquals((await remind(plan)).to, []);
  } finally {
    rsvpsDown = false;
  }
});

test("a reminder that reached nobody says so, to be tried again; one that reached somebody doesn't", async () => {
  try {
    unreachable = ["phone-aman", "phone-riya"];
    assertEquals((await remind(plan)).status, 503);
    unreachable = ["phone-aman"];
    const { status, to } = await remind(plan);
    assertEquals([status, to], [200, ["phone-riya"]]);
  } finally {
    unreachable = [];
  }
  assertEquals((await remind({ ...plan, ref_id: "plan-without-answers" })).status, 200);
});

test("a wrong secret is refused", async () => {
  const { status, to } = await remind(plan, "wrong");
  assertEquals(status, 403);
  assertEquals(to, []);
});

test("a channel's notification says whose it is", async () => {
  const before = group;
  try {
    group = { name: "lunch", kind: "channel", dm_status: "accepted", requested_by: null, announcements: false, parent: { name: "Hostel gang" } };
    assertEquals((await remind(plan)).messages[0].data.group_name, "Hostel gang · #lunch");
    group = { ...group, name: "Announcements", announcements: true };
    assertEquals((await remind(plan)).messages[0].data.group_name, "Hostel gang · Announcements");
  } finally {
    group = before;
  }
});

test("the Sunday reminder only goes to the person who owes", async () => {
  const owes = { kind: "settle", ref_id: GROUP, group_id: GROUP, title: "₹340", at: "2026-12-27T12:30:00+00:00" };
  const { to, messages } = await remind({ ...owes, user_id: "aman" });
  assertEquals(to, ["phone-aman"]);
  assertEquals([messages[0].data.type, messages[0].data.amount, messages[0].android.priority], ["settle", "₹340", "NORMAL"]);
  assertEquals((await remind({ ...owes, user_id: "riya" })).to, []); // muted
});

test("I'm bored goes to whoever is free, except those who muted the gang", async () => {
  const record = { group_id: GROUP, user_id: "aman", free_until: "2026-12-26T10:00:00+00:00", to: ["riya", "dev"] };
  const { to, messages } = await remind(record, "s3cret", "bored");
  assertEquals(to, ["phone-dev"]);
  assertEquals([messages[0].data.type, messages[0].data.sender_name, messages[0].data.free_until], ["bored", "Aman", record.free_until]);
  assertEquals(messages[0].android.ttl, "1800s");
  assertEquals((await remind({ ...record, to: [] }, "s3cret", "bored")).to, []);
});
