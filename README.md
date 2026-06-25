# WhatsApp Mobile Skin for SillyTavern

Makes SillyTavern look like the **WhatsApp mobile app**: a green app-bar, chat
bubbles with timestamps and read-ticks, a bottom composer, and a slide-in Chats
list. Built for phones (e.g. SillyTavern on Termux). It also restyles the
"Choices" suggestions and the reasoning ("Thought for X") block to match.

## Install
In SillyTavern: **Extensions → Install extension**, paste this repo's URL, then
**reload the page**. It enables itself.

## Usage
- **Back arrow / phone back gesture** — go to the Chats list; tap a chat to return.
- **Tap the name/photo at the top** — set this character's display name and photo.
- **⋮ (top-right)** — open SillyTavern's real menus; tap ✕ or back to close them.
- **Extensions → WhatsApp Mobile Skin** — toggle the skin, switch to a light
  app-bar, change the status text, or reset the demo contacts.

## Notes
- Don't run this alongside the desktop "WhatsApp Web Skin" — they'd conflict.
- The contacts shown in the Chats list are decorative placeholders.
- Everything is scoped under `body.wam-skin`, so turning it off restores the
  normal interface.
