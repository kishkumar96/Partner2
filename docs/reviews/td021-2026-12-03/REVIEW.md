# TD-021 and TD-024 review package

Reviewed by Codex on 2026-12-03 (Pacific/Fiji). This package reviews the existing work and proposes the next implementation sequence. It does not authorise a merge or deployment.

## Decision

The Batch 0 extraction preserves the calculations inspected, and its local quality gates pass independently. No application-code regression was found in the extraction. The documentation corrections for R1/R2/R4 and the corrected implementation plan are applied in the isolated TD-021 worktree; see [the corrected Batch 0 approval review](CORRECTED_BATCH0.md). User approval remains pending. Under the latest work order, TD-024/R3, SSH and production configuration are deferred to the final pre-deployment stage. They do not block preparation of the application work, but TD-024 remains open and unresolved security risk blocks deployment.

RC2 remains `2ac5f64`, build `jGKMKa9KCGvKzwarvJEEU`. Both source and image archives still match `SHA256SUMS-2ac5f64`. No image was built, loaded, retagged or deployed during this review. Neither reviewed branch was merged. TD-021A–H have not been implemented.

## Commits and affected files

The common integration base is `6b63007`. Both branch tips descend from it.

| Work             | Commits                                    | Scope                                                                                                                                                                                                                  |
| ---------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TD-021 audit     | `0fba1f7`, `d283561`                       | Audit document, characterization tests for loss data paths and scenario banner, Vanuatu sample checks, working notes                                                                                                   |
| TD-021 Batch 0   | `4a2852c978b578e371367e0cfd02fb05cecbdbe1` | Extract `lossFigures.ts`; use it in `SummaryPanel`, `BottomTabs`, `ExportButtons`; export two existing `realDataLoader` converters; characterization and reachability tests; author questions; audit and working notes |
| TD-024 procedure | `dae65a75e3c037a6bde30f22f1acf32739d88e80` | `docs/API_SECURITY_CONTAINMENT.md` and `WORKING.md`; no application or production configuration change                                                                                                                 |

The complete TD-021 branch changes 13 files, with 1,322 insertions and 194 deletions. The TD-024 branch changes two files, with 60 insertions. No package, lockfile, coverage configuration, middleware or release-artifact change is present in these ranges.

Exact diffs are retained in `evidence/td021.diff` and `evidence/td024.diff`. Exact review commands, from the repository:

```bash
git log --oneline 6b63007..4a2852c
git diff --stat 6b63007 4a2852c
git diff 6b63007 4a2852c -- src
git diff 6b63007 4a2852c -- docs WORKING.md
git diff 6b63007 dae65a7
git show 4a2852c:docs/LOSS_MODEL_AUTHOR_QUESTIONS.md
```

Both branches add entries at the same place in `WORKING.md`. Preserve both histories and the latest review status when resolving that file during an eventual merge. Do not copy older release-risk wording over the current conditions.

## Review findings

Current disposition: R1/R2/R4 are addressed by the documentation corrections and retained evidence. Their descriptions below refer to the original `4a2852c` review target. R3 remains open under deferred TD-024; it does not hold up approval of the application-only plan. The merge and deployment remain on hold, and A–H await approval of the corrected review/plan.

### R1 — Correct the release-risk assessment before merge

`docs/LOSS_DAMAGE_AUDIT.md:154–155` at `4a2852c` still calls L-20 the most exposed denominator defect despite its confirmed unreachable UI. It also asserts that nobody sees wrong figures from the present data because some fields have no blanks, and presents accepting the API risk as a release option. Earlier `WORKING.md` audit entries retain similar historical wording.

The evidence supports narrower conclusions: the missing-loss cases were not found in the sampled Vanuatu files; L-20 is dead code; the partial sector map is present in those files; known-zero fallbacks and other semantics need their own assessment. Reconciliation does not establish scientific validity or validate other countries. The user's release decision requires API containment and explicit owner acceptance of the remaining loss limitations. Mark earlier assessment text as superseded, and make the active assessment consistent throughout.

### R2 — Close the implementation-plan gaps before behavioural work

The implementation table at `4a2852c` omits an explicit owner for L-8 (`withTotalLossFromParts`), and does not explicitly schedule L-24 (hazard aggregation assumptions and flood-as-indirect terminology). L-25 is placed under C without naming the damaged-versus-exposed split. The prose requires consumers to change with nullable ingestion, but E and F are later batches; that needs an explicit integration gate so intermediate commits cannot ship missing-as-zero results.

The revised [implementation plan](IMPLEMENTATION_PLAN.md) assigns all 30 findings, includes the dead regional table under H, and requires every changed data path to retain its semantics through its current consumers. It is a proposal for review, not permission to begin broad changes.

### R3 — Tighten the containment verification procedure

The TD-024 procedure correctly identifies unauthenticated SQL identifier interpolation in `stats`, unauthenticated `regions`, the proxy bypass risk and the need to inspect database privileges. Its two prefix blocks cover the intended endpoints. They are broader than the original exact-route plus slash-subpath rules, though this review found no affected legitimate route. The four-block form below scopes the intended restriction precisely.

Before operational use, add raw-path preservation to HTTP checks (`curl --path-as-is`), distinguish redirects from successful blocks, and verify that intended 404s come from the containment rule rather than an existing missing route. Include retained compressed logs and all actual listeners/virtual hosts, not only the documented hostname and port. An example request-pattern search is triage, not an exhaustive incident review; suspicious matches alone do not prove exploitation.

The repository's `docker-compose.prod.yml:14` publishes `3112:3112` without a loopback address. That is a source configuration risk requiring comparison with the running container and firewall; it does not prove the production port is reachable. Do not restart the frozen dashboard merely to change a Compose file.

### R4 — Keep the evidence and its limits explicit

The submitted 35-render comparison was described as temporary and uncommitted. This review recreated a 35-case comparison and retains its harness and hashes under `evidence/`. It compares rendered HTML with chart mocks from the existing test environment and four stubbed heavy children; it does not establish pixel equivalence or exercise PDF generation. Existing component/export tests passed in the full suite.

The independent Chromium run checks the layers' copied default paint expressions in MapLibre, not mounted React layers in the complete production dashboard. It confirms the reported colour behaviour; it is not a full browser acceptance test of RC2.

The new helper/converter test file contains 26 cases, plus one separate reachability test: 27 added tests in Batch 0, consistent with 1,865 rising to 1,892. Correct the historical wording that says 27 plus one. This is a reporting correction, not a failing gate.

## Independent local verification

The quality gate ran against a clean `git archive 4a2852c` in `/tmp/partner2-td021-review-4a2852c`, using the installed repository dependencies (Node 20.19.6, npm 10.8.2). No fresh `npm ci` or build was performed. The temporary render harness was added only after this gate completed.

| Check                                               | Independent result                                                                                                                                |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run type-check`                                | Pass, including generated configuration check                                                                                                     |
| `npm run lint`                                      | Pass, zero errors and 482 warnings                                                                                                                |
| `npm run format:check`                              | Pass                                                                                                                                              |
| `npm run test:coverage -- --runInBand`              | Pass: 1,892 tests, eight skipped; 169 suites passed, one skipped                                                                                  |
| Coverage: statements / branches / functions / lines | 47.19 / 45.61 / 50.70 / 47.14 percent                                                                                                             |
| Unchanged coverage floors, same order               | 44 / 42 / 48 / 44 percent                                                                                                                         |
| Independent HTML comparison, `6b63007` vs `4a2852c` | 35 identical, zero different                                                                                                                      |
| Damaged-layer expression harness in Chromium        | Missing/null roads and known-zero roads `#fbbf24`; missing/null buildings `#000000`, known-zero buildings `#84cc16`; null-type warning reproduced |
| `git diff --check` for both review ranges           | Pass                                                                                                                                              |
| RC2 source/image archive SHA-256 verification       | Both pass                                                                                                                                         |

The comparison covers national Vanuatu sample inputs, selected Malampa, scenario nulls, scenario zeros, one scenario value, empty inputs, and missing population/loss. Each case checks `SummaryPanel` plus impact, exposure, sector and asset views of `BottomTabs`. Scenario summary cases use planning mode. Original region, sector and regional-sector CSV fixtures are used. The temporary harness does not open the unreachable damage table.

To reproduce the HTML comparison, create separate source archives of the two commits, install or link the same dependencies, copy `evidence/render-comparison.tsx.txt` to `src/components/__tests__/ReviewRenderComparison.test.tsx` in each archive, then run in each archive:

```bash
REVIEW_RENDER_OUTPUT=/tmp/renders-COMMIT.json npm test -- --runInBand --runTestsByPath src/components/__tests__/ReviewRenderComparison.test.tsx
```

Compare the two JSON files. Do not add the temporary harness to the application suite. Full logs for this session are `/tmp/partner2-td021-review-{jest,typecheck,lint,format}.log`; browser files and output are in `/tmp/partner2-td021-browser-review/`. The sandboxed Next.js loader initially received empty TypeScript subprocess output; the unchanged Jest command passed when rerun outside that sandbox. No test configuration was changed.

Build and hosted CI were not run. Backend tests were not rerun because no backend files changed. This is evidence for local extraction review, not a claim that the complete hosted CI gate is green.

## Production observations made during this review

Read-only requests used normal HTTPS certificate verification and no SQL probes, no credentials and no collected response datasets. Exact results are retained in `evidence/public-checks.json`. All HTTPS requests returned certificate verification result zero.

| Public path                                              | HTTP status                                                |
| -------------------------------------------------------- | ---------------------------------------------------------- |
| `/partner2/`                                             | 308                                                        |
| `/partner2/api/health`                                   | 503; selected JSON field reports database `not configured` |
| `/partner2/api/stats`                                    | 500                                                        |
| `/partner2/api/stats?type=regional&group_by=region_name` | 500                                                        |
| `/partner2/api/regions`                                  | 500                                                        |
| Both API routes with a trailing slash                    | 308                                                        |
| `//partner2/api/stats`                                   | 308                                                        |
| `/partner2/api/./stats`                                  | 500                                                        |
| `/partner2/api/%73tats`                                  | 404                                                        |
| Unprefixed `/api/stats` and `/api/regions`               | 502                                                        |

These results fail the proposed containment acceptance. A health report of `not configured` is useful current evidence, but it is not a server environment/privilege audit or a substitute for containment. A lone encoded-path 404 proves nothing about the plain path. Requesting port 3112 from this machine produced a connection reset and no HTTP response; this does not establish the firewall policy or cover other networks, addresses or listeners.

The documented SSH account `divesha@opmthredds.gem.spc.int` rejected the available key (`Permission denied (publickey,password)`). Subsequent local diagnostics found the Windows SSH configuration and agent, but both its configured Ed25519 and RSA public keys were rejected too. SSH troubleshooting is now deferred by the user; no further access work is scheduled during A–H. No server configuration, logs, firewall, live image or database grants could be inspected. Containment has not been applied by this review. Server `CHECK_ONLY` has not run. This HTTPS check does not replace normal-TLS browser acceptance of CARTO, hazard data or the eventual RC2 deployment.

## Containment configuration and operator verification

Pending inspection of the actual Nginx configuration, the intended blocks are:

```nginx
location = /partner2/api/stats { return 404; }
location ^~ /partner2/api/stats/ { return 404; }
location = /partner2/api/regions { return 404; }
location ^~ /partner2/api/regions/ { return 404; }
```

This is a reviewable template, not an assertion that the production server uses this layout. The exact target file, rewrite stage and reload command must follow inspection. Handle every actual public prefix/virtual host, and inspect existing exact/regex locations before installation. Keep the approved snippet and a timestamped backup of the affected configuration for rollback; do not remove containment as routine rollback while exposure remains.

1. Inspect the active reverse proxy locally on the host, keeping secrets out of shared evidence. Establish all upstream paths, rewrite rules, listeners, published container ports, IPv4/IPv6 exposure and alternate virtual hosts. Review external clients and retained access logs (including compressed archives) before blocking; escalate any identified dependency promptly.
2. Apply the reviewed restriction in the correct server context, validate with `nginx -t`, and reload only after success. Verify service health immediately. If direct dashboard access bypasses Nginx, contain it using the host's actual firewall/network controls with a tested rollback. Avoid assuming host firewall rules cover Docker-published ports.
3. From an independent external client, use normal TLS, `--path-as-is`, `--globoff`, timeouts and no automatic redirect following initially. Check exact paths, query strings, trailing slash/subpaths, double slash, dot segment and encoded characters for both endpoints. Every protected public request must reach the blocking response; investigate 308/other responses and verify the safe redirect target separately. Never send SQL injection payloads.
4. Correlate those requests with proxy access/upstream evidence to establish that denial occurred before the app. Confirm `/partner2` and the country dashboards still work and legitimate data requests retain their expected authentication behaviour. Do not require an unauthenticated protected data route to return 200. The optional database health endpoint currently returns 503; distinguish that baseline from a containment regression.
5. Check every direct published port/address from outside, plus host/container bindings and the effective firewall rules. A reset/timeout from one client is supporting evidence, not sole proof. Record the intended network boundary and how it prevents proxy bypass.
6. Establish database configuration without printing `DATABASE_URL` or secrets. If configured, use authorised read-only inspection of the connected role, role memberships, table/schema grants and any cross-country access. Do not issue destructive or intrusive SQL. Preserve relevant logs and investigate suspicious access; do not equate lack of matching log strings with no exploitation.
7. Record who applied the control, the Fiji/UTC time, configuration diff, validation/reload result, external request results, bypass evidence, legitimate-route checks and remaining unknowns. Track containment acceptance separately from permanent removal/security remediation. TD-024 stays open until its defined remediation and verification are complete.

## Release and merge gates

Before merge approval: present the corrected R1/R2/R4 documentation and dependency plan for user approval, retain the independent evidence, review the resulting documentation diff, and run applicable checks on any later authorised merge result. R3 is tracked under deferred TD-024 and is not a prerequisite for approving Batch 0 or continuing authorised application improvements. Do not lower coverage requirements. No merge is performed by this package.

Before an RC2 deployment: establish and independently verify containment; complete server-side `CHECK_ONLY` against the identified immutable RC2 image; verify normal TLS and applicable browser checks; obtain the responsible owner's explicit acceptance of the specific loss limitations; follow the approved deployment/rollback procedure and complete post-deployment acceptance. An owner acceptance must identify the owner, date, accepted limitations and any operational restrictions. This review cannot supply that acceptance.

The author question pack remains unsent. Source total methodology remains unresolved. Future TD-021 corrections stay separate from frozen RC2. Complete A–H and the final application/cartographic review before returning to consolidated security, readiness checks, and a final authorised build/deployment. Do not prepare another release candidate during application improvements.
