# gng together

A browser extension for Chrome, Edge, Brave and other Chromium browsers (116 or newer). With it, people in a gng chat browse any site
together: the same page, the same second of the video, each other's pointers, and the chat beside it.

Everyone opens the real site in their own browser, with their own login. Nothing is streamed, so it's as sharp as the site itself.
For Netflix and the like, everyone needs an account of their own.

## Install

It isn't in the Chrome Web Store yet. Everyone who joins has to do this once:

1. Download this repository (**Code › Download ZIP**) and unpack it.
2. Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and pick this `extension` folder. Keep the folder.
3. Pin the gng button next to the address bar.

## Use

1. Open a chat on the gng website and choose **Browse together** (the computer icon). The others see a **Join** button in that chat.
2. **Open a page** there, or click the gng button on any page you have open and choose **Share this page**.
3. Click links, play, pause and skip as usual: everyone else's tab does the same. In the side panel you can chat, follow
   someone's scrolling, or go off on your own for a while.

Keep the gng tab open: the room lives in it. A room is over when the last person leaves.

## What is and isn't shared

- Shared, encrypted with the chat's key: the addresses of pages opened in the room, play, pause and position, pointers, and how far you've scrolled.
- **Not** shared: what you type, what's on your screen, your logins, and any other tab. A page can look different for each of you.
  To write something together, share a page that does that itself, like a Google Doc or Excalidraw.
- Login and checkout pages, and addresses with a token or password in them, stay with you. This goes by the look of the address, so it can miss one:
  don't click through anything private in a shared tab.
- Opening a page in the room makes everyone's browser visit it, like clicking a link they sent.

The extension asks for access to all sites because any site can be shared. It only runs in tabs that are in the room
(`background.js` puts `agent.js` there), and it never sees your encryption keys.

## Work on it

```
node --test extension/test/*.test.mjs   # the real extension in headless Chrome, with made-up sites. Needs openssl.
```

The gng website's address is in `manifest.json` under `content_scripts`. Change it if you fork.
