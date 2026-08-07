# Google Account Lens

**Google Account Lens is a free, open-source Chrome extension that shows you the public
footprint of a Google account — starting from nothing more than an email address, a Gaia ID,
or a link to a Google Doc, Drive file, or Maps profile.**

Give it `someone@gmail.com` and it comes back with that person's display name and profile
photo, their permanent Google account ID, whether the account is a personal one, a paid
Google One subscription, or a managed Workspace account, and everything they have posted
publicly on Google Maps: reviews, star ratings, uploaded photos, and their Local Guide level.
It then reads patterns out of that history on its own — when they tend to post, what kinds of
places they visit, which languages they write in, and where their activity clusters
geographically.

![Project Logo](extension/icon.png)

There are two honest reasons to use it. One is **finding out how much a stranger can learn
about a person from a single email address**. The other is **finding out how much they can
learn about you** — the extension has a one-click switch that hides your own Maps profile
from exactly this kind of lookup.

Everything runs inside your own browser, through your own Google session. There is no server,
no account to create, no API key to buy, and no data is sent anywhere except to Google.

## What you can look someone up with

You paste **one** thing into the search box and it works out the rest:

- An **email address** — Gmail or a custom Workspace domain.
- A **Gaia ID**, the long numeric ID Google uses internally for every account.
- A **Google Maps contributor link**, the page showing someone's reviews.
- A link to a **Google Doc, Sheet, Slide deck, Form, or Drawing** — it finds the file's owner
  and then looks *them* up.
- A link to a **Drive file or folder**, a **Colab notebook**, or a **My Maps** map. Same idea:
  file to owner, owner to profile.

## What it can tell you

- **Who the account belongs to** — display name, profile photo at full original resolution,
  cover photo, and the account's permanent Gaia ID.
- **What kind of account it is** — personal, paid Google One, Google Workspace (with the
  organisation's customer ID), family group member, or an old Google+ account.
- **Where they show up on Google** — which Google products the account is reachable on, their
  Google Chat presence, whether they have a public calendar, and links to check Blogger, Play
  Store reviews, and legacy Picasa.
- **Their entire public Google Maps history** — every review with its full text, star rating,
  date, place, and address, plus every photo they have uploaded and their Local Guide level
  and points.
- **Patterns worked out from that history**, calculated on your own machine with no extra
  requests: how long they have been active, their average rating and whether they are a harsh
  or generous reviewer, the busiest hours and weekday they post, the categories of place they
  visit most, the languages they write in, and the geographic centre of everywhere they have
  reviewed. *(That centre is a centre of gravity for their activity, not a home address, and
  the tool labels it that way.)*
- **Exports** of all of it as JSON, a flattened reviews file, or KML you can open as a map in
  Google Earth.

## Where the information comes from

Every one of these is a public or first-party Google source. The extension reads what Google
already shows; it never guesses, invents, or fills in a blank with something plausible.

- **Google Maps public contributions** — reviews, ratings, photos, and Local Guide status.
  This one needs no login at all, so the extension deliberately asks for it *without* your
  cookies: you see exactly what an anonymous stranger sees.
- **Google's People API** (through a Photos tab) — Gaia ID, account type, cover photo, and
  which Google products the account uses.
- **Google Meet's contact autocomplete** — the display name and photo. Google deliberately
  blanks out names in the People API, so this is what recovers them.
- **Google Drive** — turns a shared file link into its owner.
- **Google Calendar** — checks whether a public calendar exists and lists upcoming events.

Because Google locks these APIs to specific websites, the extension needs the matching Google
tab open in your browser to use one — a Photos tab, a Meet tab, a Drive tab. The popup tells
you exactly which one is missing and gives you a link to open it. Maps lookups need no tab and
no login whatsoever.

It is a browser-based reimplementation of ideas from [GHunt](https://github.com/mxrch/GHunt).
Where GHunt uses Android master-token authentication from Python, this runs small scripts
inside Google tabs you already have open and calls the same first-party endpoints Google's own
website uses.

**Not affiliated with, endorsed, or approved by Google LLC.** MIT licensed.

> ⚠️ **This is an OSINT / security-research tool.** It resolves email addresses to real names, photos, and locations (from public Maps reviews). Read **[Legal & ethical use](#legal--ethical-use)** before installing. You are responsible for how you use it.

---

## Table of contents

1. [Legal & ethical use](#legal--ethical-use)
2. [Prerequisites](#1-prerequisites)
3. [Installing in Chrome](#2-installing-in-chrome-step-by-step)
4. [First run](#3-first-run)
5. [What you can search with](#4-what-you-can-search-with)
6. [Reading the results](#5-reading-the-results--what-every-field-means)
7. [Buttons & controls](#6-buttons--controls) · [My Profile & hiding yourself](#6a-my-profile--and-hiding-yourself)
8. [History](#7-history)
9. [Exports](#8-exports)
10. [How it works](#9-how-it-works)
11. [Troubleshooting](#10-troubleshooting)
12. [Limitations & non-goals](#11-limitations--non-goals)
13. [Privacy & data handling](#12-privacy--data-handling)

---

## Legal & ethical use

- Only look up accounts you are **authorized** to investigate — your own, or targets within the scope of an engagement, consent, or applicable law.
- The tool reads **only what Google already exposes publicly** (public Maps contributions, public calendars, Drive files you can access, names via Google's own contact autocomplete). It performs **no** password attacks, no MFA bypass, and does not access private content.
- Every request is made **as you**, from your logged-in session, and is attributable to your account. Respect Google's Terms of Service and the laws of your jurisdiction (GDPR, CFAA, local privacy law, etc.).
- Do not use it for stalking, harassment, doxxing, or any purpose that harms an individual.
- **Not affiliated with, endorsed, sponsored, or approved by Google LLC.** "Google", "Gmail", "Google Maps", "Google Drive", "Google Meet" and "Google Photos" are trademarks of Google LLC, used here for identification purposes only.

---

## 1. Prerequisites

| Requirement | Why |
|---|---|
| **Chrome / Chromium / Edge / Brave**, reasonably current | Needs Manifest V3 support |
| **A Google account, signed in** | Every lookup runs as *you*, on your own cookies |
| **One or more helper tabs open** (see below) | Google's APIs are origin-locked; the extension must call them from inside a matching tab |

### The helper tabs

These are **independent** — each unlocks a different feature. You only need the ones matching what you're doing.

| Tab to keep open | Unlocks |
|---|---|
| <https://photos.google.com> | Looking up an **email address** (profile, gaia ID, apps, cover photo) |
| <https://meet.google.com> | Resolving the **display name** (the People API deliberately blanks it) |
| <https://drive.google.com> | **Drive / Docs / Sheets / My Maps** link pivots (file → owner) |
| <https://profile.google.com> | The **My Profile** tab (your own profile + visibility toggle) |

A **Gaia ID** or a **Maps contributor link** needs **no tabs at all** — and no cookies
either. Maps contribution data is served anonymously, so the extension fetches it with
credentials deliberately omitted: you get exactly what a stranger sees, and the request isn't
attributable to your Google account. (Your own contributions in **My Profile** are the one
exception — those are fetched as you, so they still show while your profile is hidden.)

The popup shows a red banner listing exactly which of these are missing, with clickable links to open them.

---

## 2. Installing in Chrome (step by step)

1. **Get the code.** Clone or download this repository to a permanent location (not a temp folder):
   ```
   git clone https://github.com/FR46M3N7-P4R71CL3/Account-Lens.git ~/google-account-lens
   ```
2. Open Chrome and go to **`chrome://extensions`** (type it in the address bar).
3. Turn on **Developer mode** — the toggle is in the **top-right** corner.
4. Click **Load unpacked** (top-left).
5. In the file picker, select the **`extension/`** folder inside the project — **not** the project root. The folder you pick must be the one containing `manifest.json`.
6. The card **"Google Account Lens"** appears in the list. Note the version number.
7. *(Optional)* Click the **puzzle-piece icon** in the Chrome toolbar and **pin** the extension so its icon is always visible.
8. Chrome will ask to approve permissions for Google domains — accept them (see [How it works](#9-how-it-works) for what each is for).

### Updating after code changes

Return to `chrome://extensions` and press the **↻ reload** icon on the extension's card. Then **reload any open Google helper tab** — content scripts only attach on page load.

---

## 3. First run

1. Sign in to Google.
2. Open a **<https://photos.google.com>** tab (and a **Meet** tab if you want names).
3. Click the extension icon.
4. Type an email address and press **Look up** (or hit <kbd>Enter</kbd>).

---

## 4. What you can search with

| Input | Example | What happens |
|---|---|---|
| **Google account email** (Gmail or custom Workspace domain) | `someone@gmail.com` | Full profile lookup |
| **Gaia ID** (long numeric account ID) | `100000000000000000001` | Pivots straight to the Maps footprint — no tabs needed |
| **Maps contributor link** | `.../maps/contrib/1044…` | Same as a Gaia ID |
| **Docs / Sheets / Slides / Forms / Drawings** | `docs.google.com/spreadsheets/d/…` | Resolves the file **owner**, then looks them up |
| **Drive file or folder** | `drive.google.com/file/d/…` | Same |
| **Colab / Jamboard** | `colab.research.google.com/drive/…` | Same |
| **My Maps** | `google.com/maps/d/?mid=…` | Resolves the map's owner |

Ordinary Maps links (a place, a route, a search) identify no person and are rejected.

---

## 5. Reading the results — what every field means

### Profile card

The cover photo, avatar, display name, email, and account badges (`GOOGLE_USER`, `Enterprise`, entity type, chat presence).

### Identity

| Field | Meaning |
|---|---|
| **Name** | Display name. Comes from Meet/PeopleStack — the People API blanks it, so this is empty without a Meet tab. |
| **Email** | The address on the account. The **↗** opens your mail client (`mailto:`). |
| **Gaia ID** | Google's permanent internal account ID. The join key across all Google products — copy it to pivot. |
| **Account type** | Decoded from Google's `ownerUserType` flags — see below. |
| **Customer ID** | Google Workspace organisation ID. Only present for managed/corporate accounts. |

**Account type flags** (also shown as badges on the profile card; hover any badge for the raw value and meaning):

| Flag | Shown as | Meaning |
|---|---|---|
| `GOOGLE_USER` | Consumer | Standard personal Google account |
| `GOOGLE_ONE_USER` | Google One *(highlighted)* | **Paid** Google One subscriber — extra storage; the AI Pro/Premium plans are sold under Google One |
| `GOOGLE_APPS_USER` | Workspace | Google Workspace account on a managed domain |
| `GOOGLE_FAMILY_USER` | Family group | Member of a Google family group (shared subscriptions and payments) |
| `GPLUS_USER` | Legacy G+ | Account once had a Google+ profile |

Note that **Google One ≠ Workspace** — Google One is the consumer paid tier, `GOOGLE_APPS_USER` is the managed-domain one.

### Activity

| Field | Meaning |
|---|---|
| **Last active** | When the profile was last modified, plus a **live ticking counter** since then. |
| **Local Guide** | The account's Google Maps Local Guide level. |
| **Points** | Local Guide points and how many remain to the next level. |

### Services

| Field | Meaning |
|---|---|
| **Reachable on** | Google products the account is reachable on. **Maps** links to the real contributor profile; **YouTube** is a *name search* (no public Gaia→channel mapping exists). |
| **Maps profile** | Direct links to the person's public reviews and uploaded photos. |
| **Public calendar** | Whether a public calendar exists (via a keyless `.ics` probe), with an event count. Most accounts show *None public*. |
| **Chat presence** | Google Chat availability / DND, when exposed. |
| **Probe links** | Deterministic Gaia-keyed URLs: **Blogger**, **Play reviews**, **Photos (legacy)**. These 404 if the person never used that product — that's expected, not an error. |

### Contributions

The Maps contribution counters — Reviews, Ratings, Photos, Videos, Captions, Answers, Edits, Places added, Roads added, Q&A, Facts checked, Reported incorrect. Reviews / Ratings / Photos link to Maps.

### Insights *(derived — computed locally, no extra requests)*

| Field | Meaning |
|---|---|
| **Active span** | First → last contribution, and the total period. A proxy for account age / longevity. |
| **Avg rating** | Mean star rating, with the full per-star breakdown (`1★:0 \| 2★:0 …`). Reveals rating behaviour — e.g. a polarised 1★/5★ reviewer. |
| **Activity centre** | Geographic centroid of all reviewed places, with the median distance from it (`±N km`) and sample size. Links to Maps. **This is a centre of gravity, not a home address.** |
| **Most active** | The busiest 3-hour posting window and the most common weekday, **in your own local time**. |
| **Top place types** | Most-reviewed categories (restaurant, lodging, movie…). |
| **Review languages** | Language codes detected on the reviews. |

### Ratings & Reviews / Photos tabs

Each review shows the place (linked to Maps by place ID), star rating, date, address, and full text. Photos are a preview grid; click one for the full-size image.

- **Filter box** — narrows the fetched reviews by keyword as you type, matching place name, review text, address, place type and star count. Purely local; no refetch.
- **Load more ↓** — appears when the account has more contributions than were fetched. Google's response carries **no continuation token**, so this re-requests a larger page (50 → 100 → 200 → 400) and merges anything new, de-duplicated. Each press is a full request and can trip the IP rate limit, so it's deliberately manual rather than automatic.

---

## 6. Buttons & controls

| Control | What it does |
|---|---|
| **Look up** | Runs the search. Disabled while the box is empty. |
| **⌂ Home** | Clears the view. Hidden while already on Home (the search box widens into that space). |
| **👤 My Profile** | Your own profile, contributions, and the **Hide my profile** switch — see [below](#6a-my-profile--and-hiding-yourself). |
| **🕘 History** | Opens the search log. |
| **⧉** (next to Name / Email / Gaia ID) | Copies that value to the clipboard. |
| **↗** (next to Email) | Opens a `mailto:` compose window. |
| **Avatar click** | Downloads the photo at full original resolution. |
| **Avatar ⭳ overlay** (on hover) | Opens a size picker — Original (default, with the true dimensions shown) plus 2048 / 1024 / 512 / 256. |

---

## 6a. My Profile — and hiding yourself

The **👤** button opens a view of **your own** account: name, profile photo (with the same
download/size picker), email, Gaia ID, and your 10 most recent contributions — including
while your profile is hidden, because it reads through your own session.

### Turning off public visibility

Its main purpose is the **Hide my profile** switch. This is the same control as
[Google's own setting](https://support.google.com/maps/answer/9514690) reached via
<https://profile.google.com>: when enabled, your Maps profile and contributions stop being
publicly browsable — so a tool like this one can no longer go from your email address to
your review history. **Using it on yourself is the direct defence against everything else
this extension does.**

This is the **only** part of the extension that writes anything, and it can only ever act on
the account you are signed in as. Safeguards, all verified:

- A **confirmation dialog** naming the exact direction ("This will change your own Google
  account setting to HIDE your profile"). Cancelling makes **zero** write requests.
- The switch is **disabled** while a request is in flight, with an indeterminate **progress
  bar**, so it can't be double-fired.
- On failure it says plainly that **nothing was modified**, with Google's error text.
- After every change it **re-reads the setting from Google** and shows the confirmed value,
  including the **raw `0`/`1`** — so you are never relying on our label. If the confirmed
  value differs from what was requested, it says so instead of claiming success.

**How it knows the current state.** Google exposes no readable flag for this setting — it
appears nowhere in its settings or profile responses. So instead of reading the setting, the
extension **checks the result**: it fetches your public contributions endpoint with your
credentials deliberately omitted — literally the view a stranger gets. If your identity and
contributions come back, you're public; if nothing does, you're hidden.

That's ground truth for the only thing that actually matters, and it needs no cooperation
from Google's settings API. The panel states plainly what it found — *"Checked anonymously:
your public profile is not reachable"* — with a **Re-check** button, since changes take a
moment to propagate.

After each change it re-checks and reports the confirmed outside view. If the write is
accepted but the public view hasn't caught up, it says so rather than claiming success.

---

## 7. History

Every successful lookup is logged, newest first, with **no limit**.

- **Click a row** → re-opens that saved snapshot exactly as it was.
- **⭳** → downloads that entry as JSON.
- **↻** → runs the search again, live.
- **✕** → deletes that entry.
- **Filter** → filters by whatever is in the search box. It matches **any** key field: email, Gaia ID, name, alternate emails, Workspace customer ID, Local Guide level, entity type, apps, and reviewed place names. Clicking it with an empty box raises a native prompt.
- If a fresh lookup returns **less** data than a saved one (rate-limiting, a profile going private), the extension says so and offers the richer saved copy — while still keeping the new attempt.

The popup also remembers which view you were in (result / home / history) and restores it when reopened.

---

## 8. Exports

| Button | Contents |
|---|---|
| **JSON** | Everything: profile, Local Guide, stats, calendar, derived insights, all reviews, photo URLs. |
| **Reviews** | Ratings & reviews only, in a flatter shape — each entry with place, place ID, address, rating, date, text, types, language, coordinates and a ready-made Maps URL. Includes a `counts` block (`fetched`, `reportedTotal`, `complete`) so you can tell whether the set is partial. |
| **KML** | Reviews as geographic placemarks — open in Google Earth or any GIS tool to see the person's activity map. |

Exports only ever contain what has already been fetched — they make no new requests.

---

## 9. How it works

Google's internal web APIs are locked to specific **origins** (an origin-restricted API key) and some also require a **SAPISIDHASH** signed with your cookies. An extension can satisfy both only by running from a tab of the right origin — hence the helper tabs.

| Source | Runs in | Endpoint | Provides |
|---|---|---|---|
| `lookup.js` | `photos.google.com` | People API (`people-pa`) | Gaia ID, extended profile |
| `peoplestack.js` | `meet.google.com` | PeopleStack `Lookup` | Display name, photo, gaia (also a fallback resolver) |
| `drive.js` | `drive.google.com` | Drive `v2internal` | File owner (name, email, gaia) |
| `background.js` | service worker | Maps `mas`, Calendar `.ics` | Reviews, photos, stats, Local Guide level, calendar |

The popup orchestrates these and injects a content script on demand if a tab predates the install. Cross-origin endpoints that need no origin-locked key (Maps, Calendar) run in the service worker, which has a CORS bypass via `host_permissions`.

The API keys in the source are **Google's own public web keys**, already shipped in Google's front-end JavaScript and origin-restricted — they are not secrets.

---

## 10. Troubleshooting

| Symptom | Fix |
|---|---|
| *"Could not establish connection. Receiving end does not exist."* | The Google tab predates the install. **Reload the tab.** (The popup also auto-injects, so this should be rare.) |
| Red banner won't clear | The tab must be on the exact domain (e.g. `photos.google.com`) and you must be signed in. |
| Name shows *(name hidden)* | Open a **Meet** tab — the People API never returns names. |
| Reviews list empty but stats show a count | The contributions are private, or Google rate-limited you. Wait and retry. |
| *"IP rate-limited by Google"* | The Maps endpoint throttles by IP. Wait a few minutes. |
| Drive link fails | Open a **Drive** tab, and make sure you can actually open that file (public or shared with you). |
| Probe links 404 | Normal — that person never used Blogger / Play / Picasa. |
| Nothing works after editing code | Reload the extension at `chrome://extensions`, **then** reload the Google tabs. |

---

## 11. Limitations & non-goals

- **Names** require a Meet tab.
- **Play Games** is not supported: GHunt's Play Games modules need Android OAuth (`games.firstparty`), which a web-cookie extension cannot mint.
- **YouTube** has no public Gaia→channel mapping, so it links to a name search, not a channel.
- **Multi-site email checks** (holehe / Epieos style) are out of scope — that fires requests at many third parties and is a different capability.
- The Drive `v2internal` host is **inferred**, not captured; `drive.js` tries two hosts.
- Deep index paths into Google's protobuf-as-JSON responses are inherently brittle and are guarded to degrade to blank fields rather than crash. A Google front-end change can break a field until the paths are re-mapped.

---

## 12. Privacy & data handling

- **Everything stays local.** No backend, no analytics, no telemetry. The extension talks only to Google, as you, and writes nothing off-device.
- **History** lives in `chrome.storage.local` (unbounded — hence the `unlimitedStorage` permission). It can contain other people's personal data; treat it accordingly. Removing the extension or deleting entries clears it.
- See [SECURITY.md](SECURITY.md).

## Credits

Inspired by [GHunt](https://github.com/mxrch/GHunt) by mxrch. This project reimplements a subset of its ideas in a browser-only, session-based form and is otherwise unaffiliated.

## License

[MIT](LICENSE).
