# gng: product & tech plan

> A private hangout app for college friend groups (built for our DTU gang).
> It's like Discord, but it knows where lunch is, who's in class, whose birthday is next, and where the PYQs are.

## 1. What it is

Discord is built for big communities. gng is built for one friend group, or a few (hostel gang, branch friends, project team).
Every screen answers a question we already ask in WhatsApp every day:

| Question we keep asking | gng feature |
|---|---|
| "Where are you?" | **Squad**: everyone's current spot (Library, Mic Mac, hostel…) plus optional live location for an hour |
| "Are you in class?" / "When are you free?" | **Classes**: each person adds their timetable; Squad shows "in DSA till 11am" or "free till 2pm" |
| "Lunch?" | **Plans**: one-tap lunch request with place and time, and RSVPs (in / maybe / out) |
| "When can we *all* go?" | **Lunch window finder**: merges everyone's timetables into the slots when the whole gang is free |
| "What are you eating?" | **Lunch board**: a daily "what I ate" feed |
| "Snacks at 5?" / "Outing Saturday?" | **Plans** for snacks, outings, study sessions, and anything else |
| "Whose birthday is next?" | **Birthdays**: countdown list, plus a confetti banner on the day |
| "When's the midsem?" / "Anyone has notes?" | **Study**: exam radar with a panic meter (🔥🔥🔥), and **the stack** of shared notes/PYQs/links with 🙏 upvotes |
| "Did you see the chat?" | **Hangout**: end-to-end encrypted group chat with replies, tapbacks, photos, files, stickers and iMessage-style read receipts; plans, exams and new notes post themselves into it |
| "Can I just text you?" | **DMs**: 1:1 encrypted chats, listed alongside your gangs |
| "Call?" | **Voice & video calls**: 1:1 in DMs, small group calls (up to ~6) in gangs |

## 2. Decisions

| Area | Choice | Why |
|---|---|---|
| Platform | **Android first, native Kotlin + Jetpack Compose** | Your call. Best Android feel; iOS comes later (see §7) |
| Backend | **Supabase** (Postgres + Auth + Realtime + Storage) | Free tier is plenty for a friend group, realtime chat out of the box, and row-level security keeps each gang's data private |
| Groups | **Multiple groups**, joined by a 6-character invite code | One person can be in "Hostel H4" and "CSE B3" at once |
| Location | **Both modes**: spot-only by default, plus "Live for 1 hour" | Spot mode never uploads coordinates, only the spot name |
| Theme | **Playful light + neon dark, with a toggle** | Settings → Theme (System / Playful / Neon) |
| Name | **gng** | |

## 3. Privacy model (location)

Location is the one feature that can feel creepy, so the rules are strict:

* **Off by default.** Ghost mode (👻) means nothing is stored.
* **Spot only** (default once enabled): the phone works out which pinned spot you're in *on the device* and uploads only the spot ID. Coordinates never leave the phone.
* **Live (1 hour)**: coordinates are uploaded and visible to group-mates **only until the timer ends**. After that the server hides them even if the phone didn't check in again (`group_presence()` masks expired coordinates), and the app drops back to spot-only.
* Other people's `locations` rows can't be read directly. The only way in is `group_presence(group)`, which returns people in *that* group only.
* Going ghost or logging out wipes the stored row.

Spots ("zones") are pinned by the gang itself: stand at the Library, tap **📌 Pin this spot**, name it. A single "DTU campus" zone is seeded so check-ins say *something* before anyone pins finer spots.

## 3b. Privacy model (messages and calls)

* **Everything people write is end-to-end encrypted**: text, photos, files, voice notes, stickers, replies, reactions, polls and votes.
  The server stores ciphertext; it can't read any of it.
* Each phone has an X25519 identity key (Tink HPKE). The private key stays in the phone's keystore-protected storage.
* Each conversation has **key epochs**: a random AES-256-GCM key, wrapped for every member's public key
  (`conversation_keys`). Before sending, a phone checks the newest epoch was wrapped for exactly the current members'
  current keys; if not (someone joined, left or got a new phone) it publishes a new epoch (`publish_epoch()`).
  So people who leave can't read what comes next. Older keys are re-wrapped by other members' phones for people who
  join later or get a new phone: new gang members can read the last 100 messages from before they joined (migration `0008`).
* **Browsers** use the phone's identity key. The browser shows a QR code with a throwaway public key; the phone wraps its
  own key for it (HPKE) and passes it through `web_links`. A browser that isn't logged in shows a `gng://login` code instead: the
  phone adds a one-time login token for its account (the `web-login` function) and passes both, sealed, through `web_logins`. A browser never publishes a key for an account that already has
  one, because that would lock the phone out. It stores the key as a non-extractable `CryptoKey`; decrypted messages stay
  in memory only. Someone who has never used the app gets a key made in the browser. Linked browsers can't be removed one
  by one from the phone: logging out there removes the key, and a new key (reinstalling the app) cuts them all off.
* Attachments get their own random key, are encrypted before upload to the private `chat-media` bucket,
  and the key travels inside the encrypted message. The phone checks a SHA-256 before showing a download.
* **What the server does see** (metadata): who is in which conversation, who sent a message and when, its size,
  that a reaction changed, who voted in a poll (not for what), which messages are pinned, delivered/read cursors, and call start/end times. Plans, exams, the notes stack, lunch board,
  timetables and locations are *not* end-to-end encrypted (they're protected by row-level security, as before).
* **Verify encryption** (DM ⋮ menu) shows a 60-digit safety code. If it matches on both phones, nobody swapped a key.
* **Calls** are WebRTC: audio/video is encrypted phone-to-phone (DTLS-SRTP), even through a TURN relay.
  Supabase only carries the connection handshake, over a private Realtime channel that only the conversation's members can use.
* **Push** carries only ids. The phone fetches and decrypts the message and writes the notification itself,
  so Google never sees message content either.

## 4. Architecture

```
┌────────────── Android app (Kotlin, Compose) ──────────────┐
│ ui/        screens + ViewModels (one per tab)             │
│ data/      repositories over supabase-kt                  │
│ location/  CheckIn + 15-min WorkManager job               │
│ crypto/    identity keys, key epochs, AES-GCM (Tink)      │
│ call/      WebRTC mesh calls, call screen, call service   │
│ notify/    notifications, FCM push, inline reply          │
│ data/ChatCache  SQLite cache of decrypted messages        │
│ core/      pure Kotlin: zones, timetable math, birthdays, │
│            exam countdowns (unit-tested, no Android deps) │
└──────────────┬────────────────────────────────────────────┘
               │ HTTPS (PostgREST) + WebSocket (Realtime)
┌──────────────▼──────────── Supabase ──────────────────────┐
│ Auth (email + password)                                   │
│ Postgres + row-level security (is_member / shares_group)  │
│ RPCs: create_group, join_group, group_presence, open_dm,  │
│       publish_epoch, mark_seen, my_conversations,         │
│       start_call, end_call                                │
│ Triggers: plans/exams/materials → chat messages; auto-RSVP│
│ Realtime: messages, reactions, receipts, keys, calls, …   │
│ Storage: private `materials` + `chat-media` buckets       │
│ Edge Function `push` → FCM (ids only)                     │
└───────────────────────────────────────────────────────────┘
```

* **Schema**: `supabase/migrations/0001_init.sql` (tables, policies, RPCs, triggers, bucket, realtime) and
  `0005_chat.sql` (encrypted DMs, encryption keys, receipts, reactions, push tokens, calls, chat media).
* **Caching**: decrypted messages and reactions live in an on-device SQLite cache (`ChatCache`), so chats open
  instantly and work offline; only newer messages are fetched. Sends are optimistic ("Sending…" → "Sent").
* **Modules**: `:core` is plain Kotlin/JVM so the fiddly logic (zone matching, common free windows, leap-day birthdays) is unit-tested without an emulator. `:app` is the Android app.
* **No DI framework**: `AppContainer` wires the repositories by hand. That's plenty at this size.

### Data model

| Table | Purpose |
|---|---|
| `profiles` | name, emoji avatar, branch, year, birthday, status |
| `groups`, `group_members` | gangs and who's in them (admin/member) |
| `groups.kind` | `gang` or `dm` (a DM is a two-person group with a unique `dm_key`) |
| `messages`, `reactions` | chat; user text is ciphertext; non-text kinds (plan/exam/call…) are posted by the server |
| `message_pins`, `poll_votes` | up to 3 pinned messages per chat; one encrypted vote per person per poll |
| `reminders_sent` | which plan and exam reminders have gone out |
| `user_keys`, `conversation_keys` | public identity keys; per-epoch conversation keys wrapped per member |
| `read_states` | delivered/read cursor per person per conversation (powers Sent → Delivered → Read) |
| `device_tokens` | FCM tokens for push |
| `calls` | call start/end; signaling goes over Realtime |
| `plans`, `plan_rsvps` | lunch / snacks / outing / study / other, with in-maybe-out |
| `lunch_logs` | one "what I ate" per person per day |
| `timetable_slots` | weekly classes (ISO weekday, start, end, subject, room) |
| `zones`, `locations` | pinned spots; each user's current sharing state |
| `exams`, `materials`, `material_votes` | exam radar and the notes stack |

## 5. MVP scope (this commit)

- [x] Sign up / log in (email + password)
- [x] Profile: emoji avatar, name, branch, year, birthday, status
- [x] Create a gang / join with a code / share invite / leave
- [x] **Hangout**: realtime chat, long-press reactions, auto-posted plan/exam/notes events
- [x] **Plans**: lunch, snacks, outing, study, and other plans; RSVP; lunch window finder; lunch board
- [x] **Squad**: ghost / spot / live-1h sharing, check in, pin a spot, everyone's spot and class status, live distance + "Find" in Maps, birthdays + confetti
- [x] **Study**: exam radar with countdown & panic meter, notes stack (links or file uploads ≤ 25 MB), 🙏 upvotes, filter by exam
- [x] **My classes**: weekly timetable editor (Mon–Sat)
- [x] Settings: light/dark/system theme, edit profile, log out
- [x] CI: GitHub Actions runs core tests and builds a debug APK you can sideload

## 5b. Design refresh

The MVP's emoji-driven look was replaced with a proper **Material You (Material 3)** design. See [DESIGN.md](DESIGN.md).

- Dynamic colour from the wallpaper on Android 12+, with a pink-and-teal brand palette as the fallback
- Plus Jakarta Sans typography, rounder shapes, Material Symbols Rounded icons instead of emoji
- Profile photos (initials as the fallback), icon pickers for gangs, spots and meals
- Reworked Chat, Plans, Squad, Study, onboarding and settings, with bottom sheets for create flows
- Debug-only screen gallery with sample data for design review

## 5c. Map and group settings

- **Map tab.** Everyone in the gang as an avatar on an OpenStreetMap map of campus, Snap Map style. People in **Live** mode appear at their exact position (with a pulsing ring); people in **Spot** mode appear on their pinned spot, never their real position; **Ghost** people don't appear. Check-ins older than 6 hours drop off, and ones older than 45 minutes are drawn faded. Avatars on the same spot fan out so none hides another. Tap an avatar for a details card with "Open in Maps".
- **Group settings** (tap the gang's name, or menu, Group settings). Anyone allowed to edit can change the gang's **photo**, name and icon. **Admins** choose who can edit the gang (members or admins only) and who can send messages (everyone or admins only), and can make or remove admins. If the last admin leaves, the longest-standing member is promoted.
- All of this is enforced **in the database** (migration `0003`), not just hidden in the app: members can't change permissions, a locked chat rejects messages from non-admins, and group photos can only be uploaded to the gang's own folder.

## 5d. Direct messages

One-to-one chats between people who share a gang, reusing the gang chat's look.

- **Who:** anyone in at least one of your gangs. Open a chat from the **Messages** icon on the home screen (with an unread badge), or tap **Message** on someone in the Squad list, on their map card, or in group settings.
- **What:** realtime text, reactions, an inbox ordered by recent activity with previews and unread counts.
- **Privacy:** only the two people can read a conversation (database row-level security). Conversations are created through a function that checks you share a gang. **If you stop sharing any gang with someone, neither of you can send new messages**, but you both keep the history. Leaving a shared gang is the way to cut contact.
- Gang-level "who can send messages" settings don't apply to DMs.
- *Replaced in 5f*: DMs are now end-to-end encrypted conversations that sit in the home list next to gangs. The `0004` tables are left in place (nothing is deleted) but the app no longer uses them.

## 5e. In-app updates

Friends get gng from GitHub Releases, so the app updates itself from there (see [SETUP.md](SETUP.md#updates)): it finds the latest release through GitHub's public API, downloads the APK, verifies it, and hands it to Android's installer. Verification checks the package name, that the version is newer, and that the signing certificate matches the installed app. Android still shows its own "Update" confirmation; silent installs aren't possible outside the Play Store. Only `https://github.com/...` download links are trusted. Version comparison, and turning GitHub's generated release notes into bullets, are unit-tested in `core`.

## 5f. Chat overhaul: encryption, DMs, receipts, media, push, calls

- [x] End-to-end encryption for all chat content (see §3b)
- [x] DMs in the main list, alongside gangs; unread badges and previews
- [x] iMessage-style status under your latest message: Sending… → Sent → Delivered → Read 10:42 / Read by Aman, Riya; per-person Info sheet
- [x] Tapback reactions (one per person, like iMessage); double-tap for ❤️
- [x] Telegram-style replies: swipe right on a message, tap the quote to jump to the original
- [x] Photos, from the gallery or taken with the camera button in the message box (compressed, blurred preview while loading, zoomable viewer, save to gallery) and files up to 25 MB
- [x] Stickers: import from WhatsApp's stickers folder, `.wastickers` packs, images, or "share to gng"; save stickers others send
- [x] Local message cache, optimistic sending, infinite scroll, catch-up after reconnecting
- [x] Push notifications with inline reply and mark-as-read; global switch, per-chat mute, preview toggle, read-receipt toggle
- [x] Voice and video calls: 1:1 and small group (mesh), incoming-call screen over the lock screen
- [x] Voice notes: hold or tap to record, waveform, 1x / 1.5x / 2x
- [x] Polls with one or several answers; votes are encrypted
- [x] Pinned messages (up to 3 per chat) and search inside a chat (on the phone, since the server can't read messages)
- [x] Channels: a channel is a conversation with a `parent_id`, whose members and roles are always the gang's (0017)
- [x] gng in the browser (`web/`): chats, DMs, camera, voice notes, polls, pins, search, plans and exams, calls, the map,
  classes, shared notes by exam, stickers (synced with the phone), GIFs from GIPHY and contacts, gang settings and admins,
  people's cards, today's lunch, the squad with birthdays, chat filters and pins, theme colours and reminders, attendance,
  shared expenses, "I'm bored", videos, view once, forwarding, and opening your chats with a recovery code
- Only in the app: ringing, notifications and check-ins while gng is closed, updates, the home screen widget, scanning a browser's
  link code, making a recovery code, looking up link previews, sharing into gng from other apps, swiping to reply,
  cutting the background out of a sticker photo, following WhatsApp's sticker folder, and Material You colours
- [x] Browsing together (website + `extension/`): a chat's room keeps everyone's own browser on the same page and second of the video.
  Encrypted with the chat's key over private Realtime channels, stored nowhere (0025)
- [x] Reminders 30 minutes before plans and the evening before exams (`pg_cron`)

## 6. Roadmap

**Phase 2: make it sticky**
- More push types: someone RSVP'd to your plan, birthday morning
- Daily birthday post in chat (pg_cron)
- Lunch board photos
- Optional: Play Store distribution (internal testing track) for fully automatic background updates
- Block someone in DMs

**Phase 3: more fun**
- Streaks ("ate lunch together 5 days in a row 🔥")
- Hangout leaderboard / badges (most plans made, most notes stacked)
- Import timetable from a photo / DTU timetable PDF
- Google sign-in

**Phase 4: iOS**
- Option A: rewrite the UI in SwiftUI against the same Supabase backend (supabase-swift). All server logic is in SQL, so only the client is new.
- Option B: move to **Compose Multiplatform**. `:core` is already pure Kotlin, and supabase-kt is multiplatform, so the data layer can be shared as-is.
- Option B is likely less work given the codebase is Kotlin end to end.

## 7. Known limitations

- On the map, people whose spots are close together can overlap when you zoom far out. Zoom in and they separate.
- The seeded "DTU campus" spot has its centre in the middle of campus, so anyone in spot mode who isn't at a more specific pinned spot is drawn there.
- Map tiles use OpenStreetMap's free public servers (fair use, no key).

- Android limits background checks to about every 15 minutes, and only with "Allow all the time" location permission. Without it, check-ins happen when you open the app or tap **Check in**. In **Live** mode your position also follows you while the app is open (every 30 seconds, if you've moved 25 m), but not with the screen off.
- Realtime can't filter DELETE events, so un-reacting and un-RSVPing by *other* people show up on the next refresh rather than instantly.
- A zone pinned in one gang can appear by name to another gang you're in, if you're standing in it.
- Lunch board is per-person per-day and visible to all your gangs.
- **One phone per account** for encryption. Logging in on a new phone (or reinstalling) creates a new key, unless you restore a chat backup: chats continue,
  and older messages show as 🔒 until another member's phone has shared the old keys, which it does in the background.
- Versions from before polls and voice notes show a poll as text (without voting) and a voice note as an audio file.
- In a gang, any member holds the conversation key, so a malicious *member* could forge a message that looks like it's
  from someone else. (Sender signatures would fix this; Signal-style sender keys are the long-term option.)
- Safety codes are only offered in DMs. In gangs you'd verify each person via your DM with them.
- Group calls are a mesh: each phone sends its video to everyone else, so beyond ~5–6 people quality drops.
- Without a TURN server, calls may fail on networks that block peer-to-peer traffic.
- Read times are exact only for the latest message (receipts are per-person cursors, not per message).
- People on the old app version can't send messages after `0005_chat.sql` until they update.
