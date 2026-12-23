# Scoping note: an AI helper for the cyclone dashboard (TC13)

Status: **draft for agreement**, 18 December 2026. Updated 20 December 2026: the model will be an open model on
a self-hosted Ollama server, not a hosted service, so sections 3 to 5 below (Claude models, prices, provider
retention) no longer apply. A first version is built and switched off: `docs/AI_HELPER.md`.

## 1. What it is for

Countries asked for a chatbot. The useful version is a helper that **explains what the dashboard already
shows, in plain language**, not a general assistant. Examples:

| Question | What it answers from |
|---|---|
| "How many people in Shefa could be affected?" | The forecast exposure table for the advisory on screen |
| "Is this the latest advisory? When was it issued?" | The advisory list and its issue times |
| "Which provinces have the highest estimated damage from TC Lola?" | The post-disaster loss tables |
| "What does 'exposed' mean? Why is this area Amber?" | The glossary and the response-priority rules (TC18) |
| "Summarise this forecast for a radio bulletin." | The same figures, rewritten; flagged as a draft to check |

Out of scope: forecasting, advice on whether to evacuate, anything not in the dashboard's data, and answering
for an area or event the user's role cannot see.

## 2. How it stays honest

The main risk is a model inventing a figure. The design removes the model's need to remember numbers:

- **It answers only through tools** that call the dashboard's own data: `get_forecast_exposure(area, advisory)`,
  `list_advisories(storm)`, `get_assessment_losses(event, area)`, `get_priority(area)`, `glossary(term)`.
  These are thin wrappers over the existing partner-API reads, run on the server.
- **Every figure in an answer carries its source** (table, advisory issue time) and is checked after the
  answer is written: a number not returned by a tool in that conversation is removed and the answer says the
  figure is unavailable.
- **"I don't know" is a valid answer.** The instructions say to say so when no tool gives the answer.
- **Roles (TC04, TC05) are enforced by the tools, not by the instructions to the model**: a tool called by a
  user without Post-disaster permission returns "not permitted", whatever the question says.
- The answer shows the same caveats as the screen: exposure is not damage, an old advisory is old, figures are
  model estimates.

## 3. Model and hosting

A tool-using model from Anthropic's Claude family fits this (the same design works with other providers).
Prices are per million tokens, Anthropic API, November 2026:

| Model | Input | Output | Fit |
|---|---|---|---|
| Claude Haiku 5.5 | $0.10 | $0.50 | Cheapest; good for short look-ups; test it on the hard questions first |
| Claude Sonnet 5.5 | $2.00 | $10.00 | Suggested starting point: reliable tool use and plain writing |
| Claude Opus 5.5 | $4.00 | $20.00 | Most capable of these; worth it only if tests show Sonnet falls short |

Hosting options to choose between (each needs checking against SPC rules):

- **Anthropic API directly**: simplest, every feature available.
- **Through a cloud provider SPC already uses**: Amazon Bedrock, Google Cloud Vertex AI or Microsoft Foundry.
  Billing goes through that account, and the provider's regions and data terms apply. Partner prices on Bedrock
  and Vertex differ from the table.

The model runs as a short request–tool–answer loop on the dashboard's server (Next.js API route); no separate
agent platform is needed.

## 4. Cost

A typical question: about 8,000 tokens in (instructions, tool definitions, the tool results) and 600 out.
Instructions and tool definitions are the same on every call and can be cached, which cuts their cost by about
90% after the first call. Without counting that saving:

| Model | Per question | 1,000 questions a month | 10,000 a month |
|---|---|---|---|
| Claude Haiku 5.5 | about $0.001 | about $1 | about $11 |
| Claude Sonnet 5.5 | about $0.02 | about $22 | about $220 |
| Claude Opus 5.5 | about $0.04 | about $44 | about $440 |

The use is bursty: little between storms, heavy during one. A monthly spending cap on the API account
bounds the worst case. Development and testing: about two to three weeks of work, after TC04/TC05.

## 5. Data and privacy

- What is sent to the model: the user's question and the dashboard figures the tools return. Exposure and loss
  figures are aggregated by area; no personal data is involved unless a user types it into a question.
- Retention: the provider keeps API requests for a limited period by default. Zero data retention is available
  from Anthropic by agreement for eligible models; the cloud providers have their own terms. **SPC to decide
  which it requires.**
- The dashboard logs questions and answers (without user names) so answers can be reviewed; how long to keep
  them is for SPC to set.
- No training on the data: API data is not used to train models by default on these services (confirm in the
  chosen contract).

## 6. Languages

The models answer reliably in English and French. Bislama, Samoan, Tongan and Cook Islands Māori have not
been tested here and are likely to be less reliable. Two options:

1. Answer in English and French only at first; add other languages after native speakers test them.
2. Answer in any language, labelled "machine translation, check before use", with figures always shown as
   numbers from the tools.

This should follow the decisions in TC11 (translations): who checks the text, and which languages per country.

## 7. One helper for this app and the Sea Level Rise portal?

Possible: the model, the server code and the honesty checks are shared; each portal brings its own tools and
glossary. Doing the cyclone dashboard first, then adding the portal's tools, keeps the first build small.

## 8. Decisions needed

1. Is an AI service allowed under SPC rules, and on which hosting (Anthropic API or an SPC cloud account)?
2. Data retention requirement (default, or zero retention).
3. Budget: a monthly cap, e.g. US$50 to start.
4. Languages for the first version (section 6).
5. Who can use it: every logged-in user, or only some roles (depends on TC04/TC05).
6. One helper for both portals, or this one first (section 7).

## 9. Suggested first step after agreement

A two-week trial with 20 real questions per country, written by country staff, answered by Sonnet 5.5 and
Haiku 5.5 through the tools, scored by those staff for correct figures and plain wording. The scores decide
the model, and whether to go ahead.
