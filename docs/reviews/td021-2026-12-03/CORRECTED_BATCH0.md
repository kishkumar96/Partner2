# Corrected TD-021 Batch 0 review for approval

Prepared 2026-12-03. Scope: the audit and behaviour-neutral extraction through `4a2852c`, plus documentation corrections. The original verification evidence remains immutable in `evidence/`.

## Review result

The extraction passes the independent local review. No application-code regression was identified. Approval of Batch 0 and the corrected [A–H implementation plan](IMPLEMENTATION_PLAN.md) is requested before behavioural work begins. No user approval, integration merge or deployment is inferred from this document.

| Evidence                                           | Result and limit                                                                                                                                                  |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Complete Jest/coverage run on `4a2852c`            | 1,892 passed, eight skipped; 169 suites passed, one skipped                                                                                                       |
| Coverage statements / branches / functions / lines | 47.19 / 45.61 / 50.70 / 47.14 percent; floors unchanged at 44 / 42 / 48 / 44                                                                                      |
| Type-check, lint, formatting                       | Passed; lint had zero errors and 482 warnings                                                                                                                     |
| Independent before/after HTML comparison           | 35 identical renders; retained harness and hashes; chart mocks and four stubbed children limit this to DOM output                                                 |
| Chromium damaged-layer expression check            | Missing roads resemble known zero; missing buildings paint black with a type warning; this checks copied paint expressions, not full-dashboard browser acceptance |
| Source and release boundary                        | Application changes remain the existing extraction only; no new behaviour, security code, build or deployment                                                     |

These checks establish the extraction's tested behaviour. They do not validate the underlying loss methodology or provide complete hosted CI/build evidence. The corrected documents do not require a repeat of the application suite because application source and test configuration are unchanged.

## Corrections included

- **R1, audit assessment:** remove the claim that the current data cannot yield incorrect output merely because sampled loss cells are populated. State the actual Vanuatu-only evidence and the existing partial-sector-map problem. Keep source consistency distinct from scientific validity. Identify L-20 as unreachable code for removal under H.
- **R2, implementation plan:** explicitly assign L-8 source-total reconstruction to C and L-24 hazard terminology/methodology treatment to E, include separate damaged/exposed metrics under C, and require each newly nullable path to update its existing display/export consumers in the same integration checkpoint. H removes the confirmed dead regional table; no new functionality is added there.
- **R4, evidence:** correct the Batch 0 count to 26 helper/converter tests plus one reachability test. Preserve the independently reproduced 35-render comparison and the existing coverage evidence, with their limits stated.
- **Current work order:** TD-024 stays open. Security remediation, SSH troubleshooting and server configuration are deferred to the final pre-deployment stage. This deferral is not acceptance of the vulnerability or permission to deploy RC2.

The original `REVIEW.md` identifies findings against `4a2852c`; this document and the corrected audit/plan record their application-review disposition. R3 remains part of deferred TD-024 rather than a requirement to continue application development.

## Work after approval

1. A — explicit loss states and current-consumer support.
2. B — remove unsupported population estimates.
3. C — source totals, source precedence, coverage, spatial eligibility, ratios and separate asset metrics.
4. D — Unknown/unrecognised sectors and comparable-scope reconciliation.
5. E — consistent maps, legends, tables, summaries and comparisons; source-supported hazard labels.
6. F — CSV/PDF and applicable PNG context preserve the same states, source and coverage.
7. G — integrated fixtures, Vanuatu reconciliation, browser checks and unchanged quality gates; document unavailable country data.
8. H — remove confirmed unused normaliser and unreachable regional table/details code in a separate commit.
9. Final application and cartographic review, followed by consolidated TD-024 remediation and production readiness before an authorised final build/deployment.

Throughout A–H, source-reported totals and known zeros remain authoritative; no sum-versus-maximum method is invented. Unknown currency, valuation year and geographic attribution remain unknown. The six author questions remain unsent. RC2 and its immutable artifacts stay unchanged, and the integration merge remains on hold pending approval.
