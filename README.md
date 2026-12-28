# gng

A private hangout app for our DTU friend group. It's like Discord, but it knows where lunch is.

**[Get it for Android](https://github.com/KrishBnsl/gng/releases/latest)** (8.0 or newer) · **[Open it in a browser](https://krishbnsl.github.io/gng/)** · **[Try the demo](https://krishbnsl.github.io/gng/?demo)**, no account needed

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/hero-dark.png">
  <img src="docs/screenshots/hero-light.png" alt="gng in a browser and on two phones: a gang's chat with a poll and a voice note, and the home screen, where every chat is a coloured card">
</picture>

## What it does

**Talk**
- **Gangs, channels and DMs.** Topic channels inside a gang, plus announcements where only admins post. Message anyone on gng; if you don't share a gang, they get a request first.
- **Everything you'd send.** Photos, videos, files, voice notes, polls, GIFs, and your WhatsApp stickers. View-once photos, and a camera of its own.
- **Everything around it.** Replies, reactions, edits, forwarding, pins, search, @mentions and read receipts.
- **Calls.** Voice and video, one to one or with the whole gang.

**Hang out**
- **Plans.** Lunch, snacks, outings and study sessions with one tap, and when everyone is free, worked out from your timetables.
- **Map.** Who's at the library or Mic Mac. Share just the spot, go live for an hour, or go ghost.
- **Money.** Split expenses and see who owes whom.
- **I'm bored.** Tells everyone who isn't in class.

**Survive college**
- **Classes.** Your timetable, and how many classes you can still skip.
- **Exams and notes.** What's coming up, with a shared stack of notes, PYQs and links.
- **Today.** Your next class and who's free, in the app and as a home screen widget.

**Keep it yours**
- **End-to-end encrypted.** Messages, photos, votes and reactions can only be read by the people in the chat. Plans, notes, classes, expenses and profiles aren't encrypted this way.
- **Hidden chats.** They open with your fingerprint or a code.
- **Remove and block.** Admins can remove people from a gang, and anyone can block someone in DMs.
- **Chat backup.** A recovery code opens your chats on a new phone.

<table>
  <tr>
    <td width="20%"><img src="docs/screenshots/tools-light.png" alt="A gang's tools: plans, money, map, free time, notes and photos"></td>
    <td width="20%"><img src="docs/screenshots/plans-light.png" alt="Plans: start a lunch, see when everyone is free, and say whether you're in"></td>
    <td width="20%"><img src="docs/screenshots/squad-light.png" alt="Everyone: birthdays, when you're all free, and where people are"></td>
    <td width="20%"><img src="docs/screenshots/study-light.png" alt="Notes: upcoming exams and a shared stack of notes"></td>
    <td width="20%"><img src="docs/screenshots/dm-dark.png" alt="A direct message in dark mode"></td>
  </tr>
  <tr align="center">
    <td>Tools in every chat</td>
    <td>Plans</td>
    <td>Everyone</td>
    <td>Exams and notes</td>
    <td>DMs</td>
  </tr>
</table>

Every chat has its own colour, in light and dark. The chats in these pictures are made up.

## How it's built

An Android app (Kotlin and Jetpack Compose) and a website (plain JavaScript, no build step), on a Supabase backend.

```
app/        Android app
core/       Shared logic with unit tests: timetables, attendance, expenses, search
web/        gng in the browser, and the invite page (on GitHub Pages)
extension/  Browser extension for browsing any site together from a chat (see its README)
supabase/   Database, security rules (0001 to 0024), push and web-login functions
tools/      Icon and palette generators
```

- **Set it up:** [docs/SETUP.md](docs/SETUP.md)
- **Design system:** [docs/DESIGN.md](docs/DESIGN.md)
- **Plan and roadmap:** [docs/PLAN.md](docs/PLAN.md)
