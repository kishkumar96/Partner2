# AI helper: "Ask about these figures" (TC13)

A chat panel (Tools → Ask about these figures) that explains the figures on screen in plain language, using
an open model on a self-hosted [Ollama](https://docs.ollama.com) server. **Off** until switched on; no data
leaves SPC's network.

## How answers stay tied to the figures

1. When a question is asked, the browser sends the figures the person is looking at: the view (forecast or
   post-disaster), event, advisory line and track agency, currency and price year, the totals, one row per
   area and the sectors (`src/utils/assistantContextBuilder.ts`). These are the same hazard-scoped figures the
   summary and tables show (wind, flooding or all hazards). Money is already in the currency and prices on
   screen; unavailable figures are left out, never sent as 0.
2. The server asks the model once (`src/lib/assistant.ts`), for a reply in a fixed JSON form that Ollama
   enforces (`format`) and the server validates. **The model writes no numbers.** Every figure in its answer is a
   placeholder, `[[1]]`, naming where the figure is in the data: one value, a share (a percentage of another
   figure) or a sum over several rows.
3. The server fills each placeholder from the data, working out shares and sums itself
   (`src/utils/assistantContext.ts`, `renderAnswer`). It flags: a placeholder with no figure behind it, an
   area's figure in a sentence that does not name that area, and any number the model typed itself. If
   anything is flagged it asks the model once more, saying what was wrong; if the second answer is still
   flagged, the panel shows it with a warning.

What this proves: the answer matches the figures that were sent. It does **not** prove the figures are
authoritative or that the person may see them, because they come from the browser. Permissions are the
server's job: today the route lets only a signed-in person ask (below); when roles exist (TC05) the route must
also check the person's role against the view they ask about (for example, refuse a post-disaster view to
someone without that permission), not rely on the panel being hidden.

## Who can use it

- Someone signed in for that country, whether or not the country's pages are public: an Ocean Portal session
  for the country, or the country's own session, checked for expiry, revocation and session version like
  every protected route. With `PORTAL_AUTH_REQUIRED=true`, only the portal session counts.
- A deployment locked to one country (`TENANT_COUNTRY`) answers for no other.
- 20 questions per person per 10 minutes. Not offered in Scenarios yet.
- Changing the view (country, mode, event or hazard) cancels a question in flight, and a late reply for an
  earlier view is never shown.

## Settings

Browser (build-time; a Docker build argument in `Dockerfile` and `docker-compose.prod.yml`):

| Setting                              | Effect                                                                  |
| ------------------------------------ | ----------------------------------------------------------------------- |
| `NEXT_PUBLIC_ASSISTANT_ENABLED=true` | The Tools menu offers it. Setting it at runtime has no effect: rebuild. |

Server:

| Setting                    | Default               | Effect                                                                                |
| -------------------------- | --------------------- | ------------------------------------------------------------------------------------- |
| `ASSISTANT_ENABLED`        | off                   | The route answers; otherwise 404                                                      |
| `ASSISTANT_OLLAMA_URL`     | `http://ollama:11434` | Ollama on the private network                                                         |
| `ASSISTANT_MODEL`          | none (required)       | A pinned, tested tag, e.g. `qwen2.5:14b-instruct-q4_K_M`                              |
| `ASSISTANT_NUM_CTX`        | 16384                 | Context size. Ollama's default is 4096; a view that would not fit is refused, not cut |
| `ASSISTANT_NUM_PREDICT`    | 1024                  | Most tokens an answer may have; a reply cut off there is refused                      |
| `ASSISTANT_TIMEOUT_MS`     | 90000                 | One deadline for waiting, answering and the retry                                     |
| `ASSISTANT_MAX_CONCURRENT` | 1                     | Questions sent to Ollama at once. Raise only after measuring memory                   |
| `ASSISTANT_MAX_QUEUE`      | 8                     | Questions that may wait; more get "busy, try again"                                   |
| `ASSISTANT_KEEP_ALIVE`     | `30m`                 | How long Ollama keeps the model loaded                                                |
| `ASSISTANT_OLLAMA_TOKEN`   | none                  | Bearer token, only if Ollama sits behind an authenticating proxy                      |

`/api/health` reports whether Ollama answers and has the model pulled (`services.assistant`), without
marking the dashboard unhealthy.

## Running Ollama

`docker-compose.prod.yml` has an `ollama` service under the `assistant` profile
(`docker compose --profile assistant up -d`). It:

- publishes **no port**: Ollama has no login of its own, so only the dashboard reaches it, on the compose
  network. Never expose it to the internet;
- runs local-only (`OLLAMA_NO_CLOUD=1`: no cloud models, no web search);
- starts with one request at a time (`OLLAMA_NUM_PARALLEL=1`), a queue of 8 and a 16,384-token context.
  Context size and parallel requests both multiply memory use;
- keeps models in the `ollama_models` volume. Pull the model once:
  `docker compose exec ollama ollama pull <tag>`;
- has a GPU block to uncomment on a host with the NVIDIA container toolkit.

Pin `OLLAMA_IMAGE` to a tested Ollama version and `ASSISTANT_MODEL` to a tested model tag; upgrade both only
after re-running the trial below.

Rough sizes (quantized models): about 8B parameters needs ~6 GB of GPU memory, ~14B ~10 GB, ~32B ~20 GB, plus
the context. On CPU only, expect tens of seconds per answer.

## Data policy to agree before use

Self-hosting keeps data in SPC's network, but these still need a decision and a setting:

- **Logs:** the dashboard logs failures and their reasons, not questions or answers. Ollama's own logs (and any
  proxy in front of it) must not record request bodies; check the log level in the chosen version.
- **Caches:** Ollama keeps the loaded model and its recent context in memory until `ASSISTANT_KEEP_ALIVE`
  passes; nothing is written to disk by the dashboard.
- **Retention:** whether to keep questions and answers for review, for how long, and who can read them. Today
  nothing is kept.

## Choosing the model (trial)

Before use with country staff, run the same questions through two or three candidate models and compare.

1. **Collect real cases.** On a country page with `?assistantLab=1`, set up a view staff use (a forecast, a
   post-disaster assessment, a scenario) and press "Save the figures on screen". Each file holds that view's
   figures and ten starter questions; edit the questions to the ones staff really ask. Put the files in
   `scripts/assistant-trial/cases/` (`example.json` is made-up data, only to check the trial runs).
2. **Run the trial** from a machine that can reach the Ollama server, with the models pulled:
   ```
   ASSISTANT_OLLAMA_URL=http://<ollama-host>:11434 \
     npm run assistant:trial -- --models qwen2.5:14b-instruct,llama3.1:8b-instruct-q4_K_M
   ```
   It uses the dashboard's own prompt, answer schema, figure check and retry, so the trial judges exactly what
   users would get. It prints a summary per model: questions answered, passed the figure check, flagged,
   errors, median and 90th-percentile time.
3. **Score the wording.** `assistant-trial-results/answers.csv` has one row per answer, with empty columns for
   people to score plain wording (1 to 5) and correctness (yes/no). Country staff are the right scorers.
4. **Choose:** the model with the most answers passing the figure check and scored correct, at a time staff
   will wait for. Check its licence for SPC's use. Local languages will be weak in most open models: English
   first.

## Not yet done

- No real model has answered yet: the code is tested with Ollama mocked.
- The hardware (server, GPU or not) and the model are not chosen.
- Roles (TC05) are not built; see the permissions note above.

## Running the model on the user's own GPU: the device test

Whether the helper can run in the browser, on a laptop's own GPU (WebGPU, via WebLLM), instead of on the SPC
Ollama server, depends on the staff's actual laptops. The device test measures that.

**How to run it:** open a country page with `?assistantLab=1` (for example `/partner2/vanuatu?assistantLab=1`)
in Chrome or Edge, over HTTPS. Leave the map and hazard layers as staff normally have them. In the panel at
the bottom left, choose a model and press "Run the 10 questions", then "Download results" and send the file.

| Model        | GPU memory | Download (first run only, then cached by the browser) |
| ------------ | ---------- | ----------------------------------------------------- |
| Qwen2.5 0.5B | ~1 GB      | ~0.3 GB                                               |
| Qwen2.5 1.5B | ~1.6 GB    | ~1 GB                                                 |
| Llama 3.2 3B | ~2.3 GB    | ~1.8 GB                                               |
| Qwen2.5 3B   | ~2.5 GB    | ~2 GB                                                 |

Download sizes are rough; GPU memory is WebLLM's own figure. GPUs without 16-bit shaders get the `f32` build,
which needs a little more memory.

**What it records** (no personal data): the GPU's vendor and family, whether it has 16-bit shaders, its
largest buffer, the browser; how long the model took to load and whether it was already cached; for each of
the 10 questions the time to answer, the time to the first word, words per second, whether the reply was in the
required form and whether the figure check flagged it, the map's frame rate before and while answering, and
the start of any reply that was not in the right form.

**How it works:** the same instructions, answer schema and figure check as the server
(`src/utils/assistantPrompt.ts`, `renderAnswer`), so a device answer is judged exactly like a server one. The
model runs in a Web Worker (`src/workers/assistantLlm.worker.ts`); WebLLM is loaded only when the panel is
open, so the dashboard's own pages do not carry its 6 MB.

**For a real "run on this device" mode later:** serve the model files from SPC's own server rather than
Hugging Face (WebLLM's default for this test), add any content security policy the production proxy sets for
those addresses, check each model's licence, and keep the SPC server as the fallback for devices that fail.

**Found so far (December 2026, this server, no real GPU):** with a software GPU (SwiftShader) the smallest model
loads in about 20 s once cached (60 s the first time), but after about 18 minutes on the first question the
browser lost the GPU and no answer came back: a laptop without a usable GPU cannot run the helper itself. The
panel now stops and says so when the GPU is lost. Real GPUs are not measured yet; that is the point of
running it on staff laptops.
