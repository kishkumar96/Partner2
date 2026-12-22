# Decisions needed: five tasks waiting on a choice

December 2026. Five tasks from the cyclone app task sheet cannot be built until someone decides how they
should work. For each: what was asked, where things stand, the options, a recommendation, and the questions
to answer. Effort is engineering time after the decision.

| Task | The decision | Recommendation | Effort after |
|---|---|---|---|
| TC02 | Where forecast (REF) modelling runs | SPC's own server, after a licence check and a comparison period | 1–2 weeks |
| TC04 | Who may open the app, and how they sign in | Ocean Portal sign-in required for every page and data request | 2–3 days |
| TC05 | How the separate post-disaster permission is given | A role in the Ocean Portal's sign-in token | 3–4 days |
| TC10 | How the Vanuatu app receives new forecasts | A signed webhook, or a feed it reads, depending on the app | 1–2 days |
| TC17 | How CIS-Pac5 applications get the results | They read this app's API, with their own access tokens | 2–3 days, plus their side |

---

## TC02 · Run RiskScape locally instead of on the hosted platform

**Asked:** run the RiskScape modelling for both the forecast (REF) and the post-disaster assessment (PDIE) on
local servers, not the hosted RiskScape platform.

**Where things stand:**
- The **post-disaster chain already runs locally**: QuickSurge, then the wind hazard model, then RiskScape,
  on SPC's on-site server, through the pipeline's "local" runner (`middleware/runners/tc_runner.py`).
- **Forecast runs use the hosted platform** (riskscape.nz). The same runner can already run a local
  command instead, so switching is mostly installation, data and testing, not new code.

**Options:**

| | A. Keep REF on the platform | B. REF on an SPC server | C. On each country's servers |
|---|---|---|---|
| Work | None | Install the RiskScape engine, copy the REF model and its input data, switch the runner, compare results | B four times, plus keeping four sets of data and software in step |
| Depends on | The hosted platform and its accounts | SPC's server staying up during a cyclone | Each country's IT |
| Data ownership | Inputs and results pass through the platform | Stays at SPC | Stays in each country |
| Risk | Platform outage or account change stops forecasts | One server to keep running; needs a fallback | Uneven upkeep; four places to fix |

**Recommendation: B.** Run REF on the server that already runs the post-disaster chain. Keep the platform as
a fallback until a season of local runs has matched it.

**To answer:** Does the RiskScape licence allow running the engine on SPC servers (ask NIWA / Earth Sciences
New Zealand)? Is the main reason cost, data ownership, reliability or offline use? That decides how strict
the fallback must be. Who looks after the server during a cyclone?

---

## TC04 · Require login for the whole app

**Asked:** put the whole app behind a login, decide who gets accounts and how they are approved, and whether
any public view remains.

**Where things stand:**
- **Ocean Portal sign-in is built and switched off** (`docs/OCEAN_PORTAL_SIGNIN.md`). The dashboard will sit
  on the portal's host and can accept the portal's session cookie. With it required, every country page and
  country data request needs a portal session for that country.
- Today each country can instead have a shared password, and countries are public unless set otherwise.
- Not yet covered by any login: the general data proxy and other endpoints that are not tied to one country.

**Options:**

| | A. Portal sign-in for everything | B. Portal sign-in, public landing page | C. Keep per-country passwords |
|---|---|---|---|
| Accounts | Named users, managed by the portal | Same | One shared password per country |
| Public view | None | Country list and "latest event" cards only, no figures | Whatever is not set to protected |
| Approval | The portal's process | Same | Whoever knows the password |
| Can be audited, revoked per person | Yes | Yes | No |

**Recommendation: A**, or B if countries want the landing cards public. Shared passwords cannot be revoked
for one person and do not show who looked at what.

**To answer:** Who approves new users in each country (the portal team, or each country's focal point)?
Should the landing page stay public? Then: gate the remaining data endpoints (2–3 days with testing).

---

## TC05 · A separate permission for Post-disaster Assessment

**Asked:** on top of the login, damage and loss figures need their own role. Without it, a user cannot see the
Post-disaster Assessment mode, its downloads or its data.

**Where things stand:** no roles exist. The portal's sign-in token holds a user and a country, but no role.

**Options:**

| | A. Role in the portal's token | B. Roles kept in this app | C. A second password for post-disaster |
|---|---|---|---|
| Where roles live | The portal, with the account | A table here, keyed by the portal user | A setting per country |
| Who grants them | Whoever manages portal accounts | An admin page here | Whoever knows the password |
| Same role in other SPC apps | Yes | No | No |
| Work here | Read the role; hide and block | Read the role; hide and block; plus an admin page | Small, but weak |

Whichever is chosen, the work here is the same: hide the mode and its exports, and refuse the post-disaster
data on the server (the data proxy and the AI helper too), not only in the screen.

**Recommendation: A.** One place for accounts and roles across SPC's portals. Use B only if the portal team
cannot add roles.

**To answer:** Can the portal add roles (e.g. forecast viewer, post-disaster viewer, admin) to its token?
Who in each country grants the post-disaster role? Confirm that "PDIE" here means the Post-disaster
Assessment mode.

---

## TC10 · Send forecast (REF) alerts to the Vanuatu app

**Asked:** new Rapid Exposure Forecasts for Vanuatu show as notifications in Vanuatu's own app.

**Where things stand:** forecasts run and publish automatically. Email notification of new tracks exists. No
link to any outside app yet.

**Options:**

| | A. Webhook (we call them) | B. Feed (they read us) | C. Email to the app |
|---|---|---|---|
| How | On each new forecast, the pipeline sends a short signed message (storm, advisory time, people exposed, link) to the app's address | The app checks a list of new forecasts every few minutes | The existing email notice, to an address the app reads |
| Speed | Seconds | Minutes | Minutes |
| Needs from their side | An address that accepts our messages, and checks the signature | A scheduled check | An inbox the app reads |
| Failure handling | We retry; we see failures | They retry | Mail delivery |

**Recommendation: A** if the app has a server that can receive messages, otherwise **B**. Both take about the
same effort here.

**To answer:** Which app is it, who maintains it, and how can it receive notifications? Which forecasts:
every advisory, or only when people are exposed?

---

## TC17 · Feed results into the CIS-Pac5 applications

**Asked:** the cyclone hazard and impact results (forecast and post-disaster) also appear in the CIS-Pac5
applications, updating automatically, following the same access rules.

**Where things stand:** the results already sit behind an API (the Partner API: impact tables as JSON and
GeoJSON). Hazard layers are moving to Zarr stores that other apps can read directly (TC16).

**Options:**

| | A. They read our API | B. We push to them | C. They embed our pages |
|---|---|---|---|
| How | Each app requests the latest results with its own access token | After each run, we send results to each app | The app shows dashboard pages inside its own |
| Access rules | Enforced by our API, per token | Enforced by us when deciding what to send | Enforced by the portal sign-in |
| Work here | Document the API, issue tokens, a "latest results" endpoint | A sender per app, retries, their formats | Allow embedding; little else |
| Work there | Read the API | Accept our pushes | Little |

**Recommendation: A.** One documented interface for every app, with access rules in one place. C is a quick
stopgap where an app only needs to show results, not use the figures.

**To answer:** Which CIS-Pac5 applications, and who maintains them now that the project's end date
(September 2026) has passed? Can they take in outside data? Which of the four countries does each need?
