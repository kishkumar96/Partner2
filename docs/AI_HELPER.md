# AI helper: "Ask about these figures" (TC13)

A chat panel (Tools → Ask about these figures) that explains the figures on screen in plain language. It is
built as the scoping note (`docs/AI_CHATBOT_SCOPING.md`) describes, and is **off** until switched on.

## How it stays grounded

1. When a question is asked, the browser sends the figures the person is looking at: the view (forecast or
   post-disaster), event, advisory line and track agency, currency and price year, the totals, one row per
   area, and the sectors (`src/utils/assistantContextBuilder.ts`). Money is already in the currency and prices
   on screen; unavailable figures are left out, never sent as 0.
2. The server (`src/app/api/assistant/route.ts`, `src/lib/assistant.ts`) asks the model once, with fixed
   instructions and that data, for a structured reply: the answer, and every figure it used with its table,
   row, field and value.
3. Each figure is looked up in the data, and every number written in the answer is compared with the data
   (`src/utils/assistantContext.ts`). The panel shows the answer, the figures used (ticked when found), and a
   warning for any figure or number that was not found.

Because the figures come from the person's own screen, the helper can only talk about what they can already
see; roles (TC05) apply to it automatically once they exist.

## Who can use it

Only someone signed in for the country: an Ocean Portal session (`docs/OCEAN_PORTAL_SIGNIN.md`) or the
country's own session, whether or not the country's pages are public. 20 questions per person per 10 minutes.
Not offered in Scenarios yet.

## Settings

| Setting | Effect |
|---|---|
| `ASSISTANT_ENABLED=true` (server) | The route answers; otherwise 404 |
| `NEXT_PUBLIC_ASSISTANT_ENABLED=true` (browser, at build) | The Tools menu offers it |
| `ANTHROPIC_API_KEY` | The Claude API credential (server only, never sent to the browser) |
| `ASSISTANT_MODEL` | Default `claude-opus-5-5` |
| `ASSISTANT_EFFORT` | `low`, `medium` (default) or `high` |

The request uses Anthropic's server-side fallback (`fallbacks: "default"`): a question the model declines is
re-run on the recommended fallback model; if that declines too, the panel says it cannot answer.

Instructions and the view's data are sent as cacheable blocks, so follow-up questions about the same view
cost less.

## Not yet done

- **No real answer has been tested**: the code is tested with the model mocked. A trial needs a Claude API
  key on a staging server and a small budget (see the scoping note's costs).
- The two-week trial with country staff (scoping note §9) to choose the model and judge the answers.
- SPC decisions in the scoping note: hosting, data retention, budget cap, languages.
