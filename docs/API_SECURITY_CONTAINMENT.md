# TD-024: API security and access-control (containment, then remediation)

Status: containment procedure prepared for review. **Nothing has been applied, no request was sent to any server, and no SQL was executed.** The routes were read in the source only. Exploitability and data exposure on the production server are unverified.

## What the source shows (RC2 `2ac5f64`, same code in `8006218`)

| Route | Authentication | Country scope | Input to SQL | Caller in `src` |
|---|---|---|---|---|
| `GET /partner2/api/stats` | none | none (sums every country in the tables) | **`group_by` is interpolated into `SELECT ${groupBy}` and `GROUP BY ${groupBy}`** (type `regional`); `type` is a switch | none |
| `GET /partner2/api/regions` | none | none | `region_id` and `min_damage_ratio` are parameterised (`$1`, `$2`) | none |
| `/api/buildings`, `/api/roads`, `/api/regional-summary`, `/api/regional-summary-by-sector` | yes (`ensureCountryApiAccessEnhanced`) and listed in `proxy.ts` `COUNTRY_SCOPED_API_PATHS` | yes | parameterised | `buildings` and `roads` from `realDataLoader` (keep) |

- `/api/stats` caches by `type` and `group_by` (`lib/cache`), so a crafted value is also stored and replayed.
- The pool comes from `DATABASE_URL` only (`lib/databaseUrl.ts`: no default; without it the routes answer 500 and `/api/health` reports "not configured"). Whether the production container has `DATABASE_URL` in its `.env.production` is **not in the repository** and is for the server operator to check (below). The tables these routes read (`national_summary`, `regional_summary`, `regional_summary_geo`, `impact_by_sector`, `damaged_buildings`) come from `scripts/db/*.sql`, which is the dashboard's own optional database, not the Django middleware's. If that database does not exist in production the routes fail harmlessly; that does not make the SQL construction safe, and it is treated as a potential injection until proven otherwise.
- The proxy matcher covers every path, but only the four listed paths are country-gated.

## Immediate containment (server operator; no rebuild, RC2 image unchanged)

1. **Check for external users first.** In the reverse proxy's access log, count requests to the two routes over the retention period:
   `grep -E '/partner2/api/(stats|regions)' access.log* | awk '{print $1, $4, $7, $9}' | sort | uniq -c | sort -rn | head`
   If a client other than your own checks appears, stop and tell the project before blocking.
2. **Look for abuse (read only).** Any `group_by=` containing a space, `;`, `--`, `/*`, `select`, `union`, `pg_`, `%20`, `%3B`, a quote, or a parenthesis:
   `grep -iE '/api/stats[^ ]*group_by=[^ &]*(%20|%27|%3B|;|--|select|union|pg_|\()' access.log*`
   Also note high-volume or odd-user-agent sources. A hit is a reason to treat this as an incident (rotate the database credential, check database logs), not only a configuration change.
3. **Block at the proxy.** Place these in the server block that serves `/partner2/`, so they win over the broader proxy location. They use `^~`, which stops regex locations from overriding and also covers a trailing slash and any sub-path. (The reviewer's four-block version is equivalent; this is shorter.) Adjust to the existing config and reload only after `nginx -t`:

   ```
   location ^~ /partner2/api/stats   { return 404; }
   location ^~ /partner2/api/regions { return 404; }
   ```

   If the proxy is not nginx, or the app is also published on another prefix, give the equivalent rule there. Next.js routes are case-sensitive and live only under the base path `/partner2`, so a differently-cased path reaches no route.
4. **Verify (public URL and any other exposure).** Each of these must return 404 (not 200, 400, 401, 500):
   - `/partner2/api/stats`, `/partner2/api/stats/`, `/partner2/api/stats?type=sector`, `/partner2/api/stats?type=regional&group_by=region_name`, `/partner2/api/stats/x`
   - `/partner2/api/regions`, `/partner2/api/regions/`, `/partner2/api/regions?region_id=x`
   - `//partner2/api/stats`, `/partner2/api/./stats`, `/partner2/api/%73tats` (nginx decodes and normalises these before matching, so the same rule should apply; confirm)
   Do not send SQL metacharacters to verify. A 404 on the plain paths above is the test.
   Then confirm the app still works: `/partner2/` loads, `/partner2/api/health` answers, and the dashboard's data load (buildings and roads) is unaffected.
5. **Check the bypass.** The container listens on port 3112. Confirm the port is bound to localhost or firewalled so the proxy cannot be bypassed (`ss -ltnp | grep 3112`; from outside the host, `curl -m 5 http://<host>:3112/partner2/api/stats` must not connect). If it is reachable, the proxy rule alone does not contain the risk.
6. **Find out whether a database is behind it (names and counts only; do not print secrets).** `docker exec <container> sh -c 'test -n "$DATABASE_URL" && echo set || echo unset'`, and the output of `/partner2/api/health` (it reports `not configured`, `unhealthy` or `healthy`). If `healthy`, record the database role's privileges (`\du`, and grants on the tables above); a login with write or superuser rights raises the severity.

Record in `WORKING.md`: the date and time, the rule applied, the verification results, the log findings. Do not describe the route as "not deployed".

## Permanent remediation (TD-024, after RC2; a code change, so a later release)

Preferred: **remove both routes** (and their cache keys) after step 1 shows no external user. If one is needed:
- authenticate and authorise like `buildings` (`ensureCountryApiAccessEnhanced`) and add it to `COUNTRY_SCOPED_API_PATHS`;
- scope every query by country (the tables have a country column or need one); never sum across countries;
- allowlist `group_by` against a fixed set of column names (reject anything else with 400); no identifier from the request in SQL text;
- keep data values parameterised;
- use a least-privilege read-only database role limited to the needed tables and, where possible, row-level or view-level country limits;
- add route tests: unauthenticated 401/403, wrong country 403, `group_by` outside the allowlist 400, SQL metacharacters rejected;
- search the history of the database and proxy logs for the period the routes were exposed.

Not a control: hiding the routes from the frontend.

## Release condition (project decision)

Containment (steps 3 to 5) before RC2 is deployed; the remediation after. The route code is unchanged in RC2, so RC2 itself does not need to be rebuilt for containment.
