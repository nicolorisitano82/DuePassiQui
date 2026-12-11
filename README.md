# DuePassiQui

**English** · [Italiano](README.it.md)

**Meet people a few steps away: anonymous, serverless and end-to-end encrypted.**

DuePassiQui ("two steps from here") is a Progressive Web App for meeting people nearby, right now. Choose a range (1, 2, 5, 10 or 20 km), introduce yourself with a nickname and a couple of lines, and see who is available around you. There is no sign-up, no profile photo and no phone number. Your exact location never leaves your phone, and there is no backend: everything runs in the browser on top of public [Nostr](https://nostr.com/) relays.

🌐 **Live:** <https://duepassiqui.altervista.org/> · 📖 [How it works](https://duepassiqui.altervista.org/how-it-works.html)

## Features

- **Nearby, privately.** Others only see your ~1 km area, never your position or the distance between you. Visibility is mutual: two people only see each other within the smaller of their two ranges.
- **Temporary identity.** A fresh Nostr key is created on activation. "Deactivate" destroys it along with your chats.
- **End-to-end encrypted chats** (NIP-17 gift wraps, NIP-44, plus a hybrid post-quantum layer with ML-KEM-768), with delivery receipts, retries, reactions and a typing indicator.
- **Photos, videos, GIFs and voice messages**, AES-256-GCM encrypted and sent through Blossom servers. They can be **timed**: open once, then they self-destruct. GPS metadata is stripped from photos and videos.
- **Group chats** of up to 8 people with no group server and no shared key, plus **open zone groups** that nearby people can join.
- **Voice and video calls straight from phone to phone** (WebRTC), direct first, optional STUN, **never TURN**. Video adapts to your connection. You can pick your microphone, camera and speaker.
- **Group calls** as a full mesh: audio for up to 8 people, video for up to 4.
- **Meeting tools:**
  - "Available for…" (coffee, drinks, a walk…);
  - "Let's meet here" proposals;
  - live approach, which shows only an approximate distance;
  - in-person verification with a 4-digit code.
- **Zone board**: short public posts that expire after a few hours.
- **Traces in places**: messages left at an exact spot, readable only by people who pass by.
- **Beacon**: both screens flash the same colours so you can spot each other in a crowd.
- **Silent disco**: one person in a group is the DJ and streams music, in sync, straight to everyone's headphones.
- **Light wave**: all phones in a group light up together, pulsing or in a wave, like a stadium.
- **Your constellation**: the people you met become stars in your own 3D sky, joined in the order you met them.
- **Safe walk home**: a trusted contact follows you home; arrival is detected on its own, a long stop asks if you are OK, and silence or a dead phone raises the alarm on their side.
- **Safe date**: a trusted contact gets your location and an alarm if you do not check in on time.
- **5-minute roulette**: a random chat with someone nearby who is looking too; it continues only if you both want.
- **Trust without fingerprinting:**
  - proof-of-work entry tickets;
  - optional identity with reputation;
  - signed in-person vouches (NIP-32);
  - "New" badges and filters;
  - local block memory;
  - nearby reports (NIP-56).
- **Room here, travel mode and time capsules** tied to a place.
- **Growth tools**: personal invite QR, events with a printable QR poster, "I'll be there" plans.
- **Local notifications**, installable PWA, Italian and English UI.

## Getting started

```bash
npm install
npm run dev       # http://localhost:5173
npm run build     # static site in dist/ (any static host or IPFS)
npm run release   # build + zip for upload; .htaccess is shipped as `htaccess` (no dot): rename it after copying
```

Geolocation needs HTTPS (or `localhost`). To test from a phone on your LAN, use an HTTPS tunnel. In development the session is exposed in the console as `window.duepassiqui`.

Site options live in [`public/config.json`](public/config.json): ad banner, Iubenda consent, GIPHY key, calls and STUN servers. Protocol parameters and relay lists live in [`src/lib/config.ts`](src/lib/config.ts).

## How it works

| Area | Mechanism |
|---|---|
| Identity | A Nostr key pair is generated on each activation and destroyed on deactivation. A nickname (2–24 chars) is required. If someone nearby already uses the same nickname, the holder of the "larger" key adds a random 5-char suffix for that session. |
| Relay check | At startup each relay is tested. Presence relays must echo an ephemeral event; inbox relays must store and return a gift wrap. |
| Presence relays | Chosen by rendezvous hashing on the area (4-char geohash, about 40 km): the first 3 healthy ones. Everyone in the same city picks the same relays without coordinating. |
| Inbox relays | Chosen by rendezvous hashing on the recipient's key, from a pool **disjoint** from the presence pool, so whoever sees your area does not see who you talk to. Each person also declares where they listen. |
| Presence | Ephemeral event of kind `20777`, published every 20 s with 12-bit proof of work. `g` tags carry 6/5/4-char geohashes (~1 km / ~5 km / ~20–40 km). Content: nickname, description, interests, chosen range, optional availability, entry ticket. No distance is ever shown, to prevent trilateration. |
| Crowded areas | The nearby list updates immediately in memory but re-renders at most once per second (0.3 s under 30 people): with 500 people and 25 announcements per second, 5–7 renders in 3 s instead of 75. The first 30 people are shown, then "Show more". Vouches are fetched only for visible cards (or for everyone when the Trust filter is on), queued and batched up to 50 keys per request to the whole relay pool: one request instead of one per person. |
| Range | 1, 2, 5, 10 or 20 km. Clients listen to ~1 km cells up to 2 km, ~5 km cells up to 10 km and geohash-4 cells at 20 km. The exact cell distance is filtered on the phone. |
| Chat | NIP-17: kind 14 inside a NIP-59 seal and gift wrap, NIP-44 encryption. Content is accepted only after "Accept". Each message has a `mid`; the receiver `ack`s it, and the sender retries after 15 s, up to 3 times. |
| Post-quantum | Against "harvest now, decrypt later" ([`pq.ts`](src/lib/pq.ts)). Inside the NIP-17 envelope, content is encrypted again (`{t:'pq'}`, NIP-44 v2 primitives) with a key from ML-KEM-768 (FIPS 203) encapsulated to the recipient: reading it needs both secp256k1 and ML-KEM broken. ML-KEM public keys travel in a `pqk` field until the other side shows it has them; the profile key's ML-KEM pair comes from the vault seed, others from a per-device secret, never from the secp256k1 key. Only the very first request to someone new is ECDH-only. Contact cards carry the ML-KEM key. Secret chats use ML-KEM-768 + P-256. The saved profile is encrypted with a symmetric key from the seed, not ECDH. File transfers encrypt every chunk (and the file list) with AES-256-GCM under a key sent in `ft-req`; calls encrypt every frame with per-sender AES-256-GCM keys sent in the offer/answer ([`e2ee.ts`](src/lib/e2ee.ts), `RTCRtpScriptTransform`, video pinned to VP8), on top of DTLS. Bots (SDK) never publish an ML-KEM key, so they stay on plain NIP-17. |
| Media | Encrypted with a random AES-256-GCM key and uploaded to Blossom. URL, hash, key, IV and MIME type travel inside the private message. The receiver downloads only from known servers, verifies hash and size, decrypts and checks the real file type. The sender deletes the file once it has been downloaded (after 10 min at the latest). Photos are resized to 2048 px with EXIF removed; MP4/MOV metadata boxes are neutralised; voice messages are Opus/WebM or AAC/MP4, up to 60 s. |
| Timed media | 10/20/30 s, opened once in full screen and then released from memory. All shared photos and videos block the save menu, long-press callout, dragging, download, picture-in-picture and printing, and are blurred while the app is in the background. Screenshots cannot be prevented, and the UI says so. |
| Calls | Direct WebRTC (DTLS-SRTP). Offer and answer (full SDP, no trickle) travel through the encrypted chat. Tiered: 1) no ICE servers at all; 2) if that fails within 20 s, it switches **automatically** to 2 random public STUN servers, which only see your IP (the caller re-offers referencing the failed call with `re`, and the callee accepts it with no tap); 3) never TURN. **Screen sharing** (desktop browsers, `getDisplayMedia`) replaces the camera via `replaceTrack`, also in voice calls, which negotiate an empty video channel up front; signalled with `call-scr` and shown uncropped. The other person sees your IP, and the UI says so before calling or answering. |
| Adaptive video | Each phone only adjusts what it sends ([`adapt.ts`](src/lib/adapt.ts)). Every 2 s it reads the WebRTC stats and picks a step from 720p at 2.5 Mbit/s down to 180p at 100 kbit/s via `RTCRtpSender.setParameters`. It steps down fast and back up slowly, and audio gets high priority. |
| Groups | No group server and no shared key: every message is a NIP-17 envelope sent to each member, with per-member acks. The creator keeps a versioned member list (`g-mem`). If they leave, the first remaining member in join order takes over, computed the same way by everyone. |
| Group calls | Full mesh: one direct connection per pair; the lower key makes the offer. Presence is announced with `gc-in`. A pair that cannot connect directly switches to STUN on its own. **Screen sharing** for everyone (`gc-cam` with `scr`), shown large instead of the grid. Video uses transceivers negotiated up front, so the camera toggles via `replaceTrack` without renegotiating. Design notes: [`docs/CHIAMATE-DI-GRUPPO.md`](docs/CHIAMATE-DI-GRUPPO.md) (Italian). |
| Zone board & open groups | Public events (kind `7720`) with 16-bit PoW, zone `g` tags and NIP-40 expiration. They are shown only within mutual range, and authors can delete their own posts with NIP-09. |
| Personal invite | QR or link `./#invite=<key>.<code>.<nickname>`: opening it sends a request with the code (`inv`) and the chat opens immediately, even out of range. Valid while the key exists. |
| I'll be there | Public zone announcement (board event, type `plan`): activity, time (today or tomorrow) and optional place; expires two hours after, at most 3 a day. Nearby people see slots grouped by activity and half-hour with a head count, can join the slot or message the author even if they are not around now. |
| Events with QR | A group open with an end time (2–24 h) and a link `./#event=<group>.<admin>.<name>` shown as a QR, shareable or printable as a poster. Scanning it joins without being nearby (`g-join` to the organiser, up to 50 people; group calls stay up to 8). |
| Reports | NIP-56 (kind `1984`) events with zone tags, 16-bit PoW and 24 h expiry. Each client counts distinct reporters itself; from 2 upward a warning is shown. Nobody is hidden. |
| Traces in places | Messages (up to 280 chars, 1/3/7 days) left at an exact spot: a geohash-8 cell (~38 × 19 m). The event (kind `7721`, 16-bit PoW, NIP-40 expiry) carries no position: only an `x` tag = hash of the cell, and the text AES-GCM-encrypted with a key derived from the cell ([`spots.ts`](src/lib/spots.ts)). Readable from your own cell and the 8 around it (~100 m). Traces can hold text, a photo or both: the photo is resized (no EXIF or GPS), encrypted with a random key and uploaded to Blossom, and its key travels inside the trace, encrypted with the place key; it stays on the server for as long as the server keeps it. Found traces are kept in a collection on the device. Not truly secret: someone who knows the scheme can try every cell in an area. |
| Travel mode | "I'll be in Rome from the 12th to the 15th": a public board event (type `trip`) tagged with the destination city's cells, published on that area's relays, expiring at the end of the stay (up to 31 days, at most 6 months ahead). Locals within 25 km see it and can message beforehand. |
| Room here | Public chat for people within ~200 m: kind `7722` events tagged with a hash of the geohash-7 cell, text encrypted with a cell-derived key; own cell and the 8 around it. Messages last 3 hours, 12-bit PoW, one every 4 s. |
| Time capsule | A trace that opens only from a chosen date (up to a year): text and photo are time-lock encrypted with **tlock** on the public **drand** network, so nobody can read them before that moment, not even the author. At the right time the app fetches the round key from drand and opens it. `tlock-js` (Apache-2.0/MIT) is loaded on demand. Relays or Blossom servers may drop data before far-away dates. |
| Beacon | Full-screen symbol plus two fixed colours for the pair, and a background that changes colour once per second (below the photosensitive-epilepsy risk threshold), identical on both phones. Everything derives from the NIP-44 conversation key, which both sides compute on their own; only an on/off `faro` notice travels over the network. Screen kept awake with the Wake Lock API. |
| Silent disco | In a group, one person becomes the DJ: they pick audio files on their phone, which play locally and are captured with Web Audio (`createMediaElementSource` → `MediaStreamDestination`), or, on desktop, use **the device's own audio** (a tab such as Spotify Web or YouTube, or system audio, via `getDisplayMedia`; the video is dropped). Each listener who taps "Listen" gets one **send-only** WebRTC connection from the DJ (star topology, up to 15 listeners), with Opus forced to stereo at 128 kbit/s via SDP. Announce, join, offer and answer (`gd-*`) travel as encrypted group messages; STUN is used from the start. No server ever sees the audio ([`disco.ts`](src/lib/disco.ts)). |
| Light wave | Every screen in a group lights up together for 30/60/120 s: pulse (same colour for all), wave (colour runs through the group in join order) or sparkle. A single `g-lw` message carries start time (5 s ahead), duration, effect, palette and seed; each phone computes its own colour from the system clock ([`lightwave.ts`](src/lib/lightwave.ts)). One change every 600 ms, below the photosensitive-epilepsy risk threshold; screen kept awake. |
| Your constellation | Every person you met in person (verified code) or chatted with at length (5+ messages each way) becomes a star in a three.js sky. A star's position and colour derive only from a hash of their key; lines join them in the order you met. Stored only on the device (`localStorage`); the shareable image has no names. |
| 5-minute roulette | "Surprise me" adds `rl` to your presence for 3 minutes. Every 20 s (a "round") each seeker sorts all seekers' keys by hash(key + round) and pairs with its neighbour in that order ([`roulette.ts`](src/lib/roulette.ts)): no arbiter. The chat opens only if the pairing is mutual (`rl` sent both ways, with the profile). It lasts 5 minutes; then both choose Continue or Close (`rl-k`), and without two yeses it closes. |
| Safe date | From the chat with the person you are meeting: pick a trusted contact (another active chat) and a check-in time (1/2/3 h). The contact receives `safe` (start, time, the other person's nickname) and your precise location, encrypted, every 5 minutes (`safe-u`). **The deadline is enforced on the contact's phone**: if no "I'm OK" arrives in time, the alarm fires there, even if your phone is off or stolen. A reminder comes 10 minutes before; "+30 min" extends; "Help" sends an immediate alarm with your location (`safe-sos`). The contact gets a full-screen alarm with map, Call and Message, plus an urgent notification even if regular notifications are off (when the browser allows). The person you meet receives nothing. Limitation: the contact is alerted only while their app is open or in the background; if the system suspended it, they see the alarm when they reopen it. |
| Safe walk home | A variant of Safe date for getting home (`safe` with `m: 'home'`): location to the trusted contact (chat or link) every 30 s. Arrival is detected on its own near a home location saved **only on the device** (never sent), or confirmed with "I'm home" (`arr`). After a 4-minute stop the phone asks "Are you OK?"; with no answer in 60 s it sends the help alarm by itself. On the contact's phone the alarm also fires if no location arrives for 8 minutes (phone off, flat, stolen) or the expected time passes; it clears when the signal comes back. Optionally, a help alarm also reaches people you **verified in person** who are nearby right now (`help`, with your location), and an "all clear" when you are fine. The screen is kept awake during the walk so the phone keeps sending. |
| Trusted contact via link | Instead of a chat: "With a link" creates a random secret key and a link `./#guard=<key>.<nickname>` to send (WhatsApp, SMS…) to someone without the app. The key sits after the `#`, so the browser never sends it to the server. The same `safe`, `safe-u` and `safe-sos` messages go out as NIP-17 envelopes addressed to the link's key; the contact's page ([`GuardPage.tsx`](src/ui/GuardPage.tsx), no activation, location or ads) reads them from relays, rebuilds the state even when opened late, and fires the alarm at the deadline, with optional notifications. Limitations: whoever has the link sees the location during the date; the alarm fires only while the page is open. |
| Trust | No device fingerprinting. Instead: 1) an **entry ticket** per identity, an 18-bit proof of work on the key computed in a Web Worker ([`ticket.ts`](src/lib/ticket.ts)); 2) an optional **identity with reputation** that survives "Deactivate"; 3) **in-person vouches**, NIP-32 labels (kind `1985`, namespace `duepassiqui`, 16-bit PoW) published after a code check and counted per distinct author, with vouches from people *you* met counted separately; 4) "New" badge and filters; 5) **local block memory** (180 days, never leaves the device) with a similar-profile warning ([`identity.ts`](src/lib/identity.ts)). |
| Age and rules | First activation requires ticking "I am 18 or over and accept the terms of use" (remembered on the device, versioned in [`terms.ts`](src/lib/terms.ts)); the session enforces it too. Short rules on the start screen, full ones in `public/regole.html` / `public/rules.html`. |
| Persistence | With "Remember chats" on, the key, chats and pending items are kept in `localStorage`, so you can close the browser and resume later. Media and timed content are never stored. |
| Page security | Altervista ignores `.htaccess` headers, so a **Content-Security-Policy** meta tag is added at build time (`vite.config.ts`): scripts only from the site and Iubenda, no inline scripts, no plugins. HTTPS redirect and **clickjacking** protection live in `public/boot.js`, the first script loaded. **Flood brake**: at most 40 NIP-17 envelopes are opened per second, the rest queue up (max 2,000). No received HTML is ever inserted into the page. |
| Verifiable build | The build is reproducible: same commit, same Node version (`.nvmrc`) and same dependencies (`package-lock.json`) give byte-identical files on macOS and Linux (the sitemap date is the last commit's). `npm run release` writes `release/checksums.txt` with a SHA-256 per file plus a total. GitHub Actions ([`build.yml`](.github/workflows/build.yml)) rebuilds on every push; a `v*` tag publishes a release with the zip and checksums. `npm run verify -- <site> <checksums.txt or URL>` downloads every file from the live site and compares it (skipping `config.json` and `.htaccess`, which the site owner edits on the server). |
| Notifications | Local only, with no push server. They work only while the system keeps the app alive. |
| Ads & consent | Altervista banner inside a sandboxed iframe with no `allow-same-origin`, so it cannot reach the app's storage or DOM. Iubenda consent; ads load only after a choice. |
| SEO | Static crawlable content in `index.html` that the app replaces on start, plus schema.org data, it/en guide pages, `robots.txt` and `sitemap.xml`. |
| City & university pages | [`scripts/cities.mjs`](scripts/cities.mjs) generates `public/citta/` (15 Italian cities) and `public/universita/` (20 universities, with a non-affiliation note), indexes, structured data and the sitemap on every release. One freely licensed Wikimedia Commons photo per city, fetched and resized by `scripts/city-photos.mjs`, credited in the caption. |

Code map:
- [`src/lib/session.ts`](src/lib/session.ts): core logic.
- [`src/lib/protocol.ts`](src/lib/protocol.ts): payloads and validation.
- [`src/lib/relays.ts`](src/lib/relays.ts): relay selection.
- [`src/lib/blossom.ts`](src/lib/blossom.ts): encrypted media.
- [`src/lib/calls.ts`](src/lib/calls.ts) and [`src/lib/groupCalls.ts`](src/lib/groupCalls.ts): calls.
- [`src/ui/`](src/ui): React UI.
- [`src/three/`](src/three): three.js scenes.

## Who sees what

| Who | Sees | Does not see |
|---|---|---|
| Presence relays | IP, ~1 km area, nickname, description | Who you talk to |
| Inbox relays | IP, recipient's temporary key, encrypted packets | Area, sender, content |
| Blossom servers | Uploader and downloader IPs, encrypted data | Media content |
| The other person | What you write or share; your IP only during a call | Your IP outside calls |
| Someone using your device | With "Remember chats" on: saved chats and the temporary key | Photos, videos, timed content |
| Ad network | IP, site, device; with consent, ad profiling | Chats, key, location, nickname |

## Known limitations

- Relays see your IP address; a browser cannot hide it. Use a VPN or Tor.
- The presence relay knows your ~1 km area: that is the price of being findable.
- `PRESENCE_POOL` / `INBOX_POOL` must be identical for everyone. Changing them is a protocol change.
- You are visible only while the app is open; there is no push when it is closed.
- Identities are free. Proof of work slows down throwaway identities, fake vouches and fake reports, but does not prevent them. Vouches from people you know count more.
- No Bluetooth mesh, since the web platform does not offer it.
- You trust the code being served. Publishing the static build on IPFS with a verifiable hash helps.

## Contributing

Issues and pull requests are welcome. Please keep the core requirement: **everything decentralized**, with no app servers, no media servers and no TURN. Run `npx tsc -b` and `npm run lint` before submitting.

## License

[GPL-3.0-or-later](LICENSE) © DuePassiQui contributors.

Production dependencies use GPL-compatible licenses: MIT (React, three.js, @noble, @scure, ngeohash) and Unlicense (nostr-tools). The Workbox runtime in the service worker is MIT. External services are loaded separately and are not part of this code: Iubenda, the Altervista banner, the GIPHY API, Nostr relays, Blossom and STUN servers.
