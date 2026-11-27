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
tab open in your browser to use one — a Photos tab, a Meet tab, a Drive tab. You don't have to
arrange them yourself: when a lookup needs one that isn't open, the extension opens it for you
as a small pinned tab in the background and uses it. Maps lookups need no tab and no login
whatsoever.

You can also keep **private notes** on anyone you look up. They stay in your browser and
never leave it.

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
8. [History](#7-history) · [Notes](#7a-notes)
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
| **Helper tabs** (see below) — opened for you when needed | Google's APIs are origin-locked; the extension must call them from inside a matching tab |

### The helper tabs

These are **independent** — each unlocks a different feature. You only need the ones matching what you're doing.

**You don't have to open them yourself.** When a lookup needs one that isn't open, the
extension opens it **in the background**, pinned at the left of your tab strip, waits for it
to load, and carries on — the status line says *"Opening Google Photos in the background…"*.
The next lookup reuses the same tab. If you'd rather have them all ready up front, press
**Open all** in the popup's banner. They're pinned (so Chrome won't unload them to save
memory) and never put in a tab group, because Chrome pauses tabs in a collapsed group.

If a tab the extension opened lands on a Google sign-in or product page instead, you aren't
signed in there. A tab a **lookup** opened is closed and the error tells you to sign in first.
A tab **Open all** opened is left where it is so you can sign in in it; the banner then says
*"opened — sign in there"* with a **Show** button, and neither Open all nor a lookup opens a
second one for that site. Helper tabs always open in a normal (non-Incognito) window.

| Helper tab | Unlocks |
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

### The helper-tab banner

The popup shows a banner above the results whenever a helper tab is missing or needs
attention. Each line names the feature that tab unlocks. Hover a line for a longer
explanation.

| Banner says | What it means | What to do |
|---|---|---|
| **— not open** | No tab for that site yet. | Nothing. It's opened in the background the first time a lookup needs it. Or press **Open all**. |
| **opened — sign in there** | A tab Open all opened went to a sign-in or product page (you're signed out there). | Press **Show** and sign in to Google in that tab, or close it. |
| **asleep** | Chrome unloaded the tab to save memory. | Nothing, or press **Reload**. A lookup reloads it automatically. |
| **paused by Chrome** | Chrome froze the tab, usually because it's in a collapsed tab group. A paused tab can't answer. | Press **Show** to switch to it (this closes the popup), or **Reload**. |
| **not responding** | The tab didn't answer the extension in time. | **Show** or **Reload**. |
| **still loading** | It hasn't finished loading. | Wait a moment. |
| **showing an error page** | Chrome is showing an error in that tab (offline?). | **Reload**. A lookup reloads it automatically. |
| **not signed in** | That tab has no Google sign-in. | Sign in to Google there. |
| **blocked by Site access** | Chrome isn't letting the extension into that site. | `chrome://extensions` → Google Account Lens → Details → **Site access** → *On all sites*. |
| **running an old script** *(stale)* | The tab is still running a script from an older version of the extension. | **Reload** it. |
| **restored after sleeping** *(stale)* | Chrome brought the tab back after unloading it. Its page may be older than it looks. | **Reload** once to be safe. It still works. |
| **loaded before your last change** *(stale, profile only)* | The profile.google.com tab still shows your visibility setting as it was before you changed it here. | **Reload** it. Until then the extension doesn't trust that tab's switch. |
| **loaded long ago** *(stale, profile only)* | The profile.google.com tab was loaded more than about 12 hours ago. | **Reload** it. |
| ℹ **N … tabs open** *(duplicates)* | Several tabs for the same site. Only one is used. The others waste memory and may be signed into different accounts. | Optional: **Close extras** shows a list and asks first. It keeps the tab lookups use and never closes the tab you're on or one playing audio (such as a live Meet call). |

A *stale* tab still works. The warning means its page might be out of date. The duplicate
line is shown in blue because it's just information. The banner updates as you open, close
or reload tabs.

Incognito tabs are never used: they have a separate sign-in.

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

Return to `chrome://extensions` and press the **↻ reload** icon on the extension's card. Then **reload any open Google helper tab** — content scripts only attach on page load. (The extension also reloads its script into an old tab on its own, and the banner marks a tab that is still *running an old script*.)

---

## 3. First run

1. Sign in to Google.
2. Click the extension icon.
3. Type an email address and press **Look up** (or hit <kbd>Enter</kbd>).

The first lookup opens the Photos and Meet tabs it needs, pinned in the background, so it
takes a few seconds longer. Later lookups reuse those tabs. To open them in advance, press
**Open all** in the banner.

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
| **Look up** / **Search** | Runs the lookup. If the box holds text that isn't an email, Gaia ID or link, the button reads **Search** and searches your own History and notes for it instead (see [History](#7-history)). Disabled while the box is empty. |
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
- The switch is **disabled** while a request is in flight and until its result has been
  checked, with an indeterminate **progress bar**, so it can't be double-fired and a second
  change can't have its result overwritten by the first.
- A change is sent **only to the profile.google.com tab the view was read from**, and only if
  that tab is still signed in as the account shown — otherwise nothing is sent and you're
  asked to press 👤 again. It never falls back to another profile.google.com tab (which
  could be a different account).
- On failure it says plainly that **nothing was modified**, with Google's error text — but
  only when that is certain. If the request may have reached Google but no answer came back
  (a timeout or dropped connection), it says the outcome is **unknown** and asks you to check
  profile.google.com before trying again. That message stays on the card while it refreshes
  (Re-check, the page finishing loading); if you leave My Profile while a change is being
  applied, the result is shown the next time you press 👤. Re-opening My Profile after you've
  seen it, or closing the popup, clears it.
- It won't trust a profile.google.com tab that was loaded before your last change. That
  tab still shows the old switch position, so the banner marks it *loaded before your last
  change* until you reload it.
- After every change it **re-reads your profile from Google**. Google's read-back doesn't
  normally expose this setting (see below), so the anonymous check is the confirmation and
  the message says so. If a read-back ever does show the setting and it differs from what
  was requested, it says so instead of claiming success.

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

**Searching from the main box.** Type anything that isn't an identifier — a name, a place,
a word from one of your notes — and press **Search** (or <kbd>Enter</kbd>). History opens
already filtered by that text. Rows that matched through a note show that person's notes
opened up, and a line under the header (*"N notes match — open in Notes search"*) opens Notes
search with the same text, which also finds notes about people whose History entries you
have deleted.

- **Click a row** → re-opens that saved snapshot exactly as it was.
- **⭳** → downloads that entry as JSON.
- **↻** → runs the search again, live.
- **✕** → deletes that entry.
- **Filter** → filters by whatever is in the search box. It matches **any** key field: email, Gaia ID, name, alternate emails, Workspace customer ID, Local Guide level, entity type, apps, reviewed place names, and **your notes** about that person. If any notes match, a line under the header offers to open them in Notes search. Clicking it with an empty box raises a native prompt.
- **📝 N · …** on a row → that person has N notes; click to show them read-only under the row.
- **📝 Notes** (in the History header) → opens [Notes search](#7a-notes).
- If a fresh lookup returns **less** data than a saved one (rate-limiting, a profile going private), the extension says so and offers the richer saved copy — while still keeping the new attempt.

Deleting a history entry **does not** delete your notes about that person.

The popup also remembers which view you were in (result / home / history / profile / notes) and restores it when reopened.

---

## 7a. Notes

You can keep your own private notes about anyone you look up — why you searched, where the
address came from, what you found.

Notes belong to the **person**, not to one search. If you look someone up by email and later
by Gaia ID, you see the same notes either way. Saved snapshots in History and re-runs show
them too.

- **Add** — open a result. The **Notes** section sits just under *Identity*. Type in the box
  and press **Add** (or <kbd>Ctrl</kbd>+<kbd>Enter</kbd>, <kbd>⌘</kbd>+<kbd>Enter</kbd> on a
  Mac). Text you haven't added yet is kept as a draft, even if you close the popup.
- **Edit** — press **Edit** on a note, change the text, then **Save**
  (<kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>Enter</kbd>) or **Cancel** (<kbd>Esc</kbd>). A note
  can't be saved empty. Use Delete to remove it. Edited notes show when they were changed.
- **Delete** — press **Delete**. You'll be asked to confirm, with the note quoted.
- **Long lists** — the newest three are shown; **Show all N notes** expands the rest. Long
  notes are cut short with a **more** link.
- **Search** — **🕘 History → 📝 Notes** opens Notes search: every note about every person,
  newest first. Type to filter by note text, name, email or Gaia ID. You can edit or delete
  right there, or click a person to open their latest saved result. If there isn't one, they
  are looked up again. The **⭳** button exports every note as JSON. History's **Filter** also
  matches note text, and so does typing the text straight into the main search box (the
  button turns into **Search**).

**Notes are stored only in your browser** (`chrome.storage.local`). They are never synced or
uploaded, and nothing is sent to Google. They are kept when you delete History entries. They
are removed when you delete them one by one or uninstall the extension. A lookup's **JSON**
export includes that person's notes, so check before you share an export.

---

## 8. Exports

| Button | Contents |
|---|---|
| **JSON** | Everything: profile, Local Guide, stats, calendar, derived insights, all reviews, photo URLs — and your own notes about the person (`notes`). |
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

The popup orchestrates these. Before using a tab it sends a quick "are you there?" check, so it can tell a healthy tab from an asleep, paused, signed-out or out-of-date one, and it picks the healthiest tab rather than the first one. If no usable tab exists it opens one in the background. It injects a content script on demand if a tab predates the install.

*Why not skip the tabs entirely?* That was investigated and rejected. Google checks these keys against the request's `Origin`, which the browser sets from the page making the call. A call from the extension's background would have to fake that header, and we chose not to do that. Opening the tab for you in the background keeps every request an ordinary one from your own Google page. Cross-origin endpoints that need no origin-locked key (Maps, Calendar) run in the service worker, which has a CORS bypass via `host_permissions`.

The API keys in the source are **Google's own public web keys**, already shipped in Google's front-end JavaScript and origin-restricted — they are not secrets.

---

## 10. Troubleshooting

| Symptom | Fix |
|---|---|
| *"Could not establish connection. Receiving end does not exist."* | The Google tab predates the install. **Reload the tab.** (The popup also auto-injects, so this should be rare.) |
| Red banner won't clear | The tab must be on the exact domain (e.g. `photos.google.com`) and you must be signed in. Each banner line says what's wrong — see [the banner table](#the-helper-tab-banner). |
| *"… redirected to accounts.google.com — you're probably not signed in"* | The background tab landed on a sign-in page (and was closed). Sign in to Google, then retry. |
| *"The Google Meet tab is paused by Chrome"* / *"not responding"* | The tab is in a collapsed tab group or hung. Press **Show** or **Reload** in the banner, then retry. The extension won't open a second tab to work around it. |
| *"Photos answered from signed-in account #N, not that tab's own account"* | You're signed into several Google accounts and the tab's own account was refused, so another of your signed-in accounts answered. Results can differ by account. |
| Lots of pinned Google tabs | Use **Close extras** in the banner. Only one tab per site is ever used. |
| Name shows *(name hidden)* | The Meet lookup didn't return a name. Check the banner for the **Google Meet** line. The People API never returns names. |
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
- **Notes** also live only in `chrome.storage.local`, separately from History. They are never synced or uploaded. Deleting History entries does **not** delete them. Delete notes one by one, or remove the extension. They are included in per-lookup JSON exports and in the Notes export.
- **Helper tabs** the extension opens are ordinary Google tabs in your normal profile, pinned in the background. Close them whenever you like. They are reopened only when a lookup needs them.
- See [SECURITY.md](SECURITY.md).

## Credits

Inspired by [GHunt](https://github.com/mxrch/GHunt) by mxrch. This project reimplements a subset of its ideas in a browser-only, session-based form and is otherwise unaffiliated.

## License

[MIT](LICENSE).
