# Post-disaster assessment (PDIE) automation (TC01)

## The flow, and what is automatic

1. **A best track arrives**: a CycloneTrack whose type is "Post-event Best Track" is posted to
   `partner_api/v1/cyclone_track/` (or added in the admin). *Automatic only if whoever has the final track
   posts it; see "Decisions" below.*
2. **The run is queued**: the trigger made by `manage.py setup_tc_pipelines` queues the post-disaster chain for
   it: QuickSurge (storm surge) → Wind Hazard (TCRM) → RiskScape `Cyclone-PDIE`, on the on-prem server
   (`--server-name lotgemdev01`). A best track also supersedes forecast runs of the same storm still waiting.
   *Automatic.*
3. **The runner runs it**: `manage.py run_model_queue --backend local --server-name lotgemdev01` on the
   on-prem server claims the run, runs each step, uploads the outputs. Leases, retries (3 claims) and logs
   are the same as for the forecast runs. *Automatic, once that runner is running as a service.*
4. **The results are published** to the storm's Event when the run completes (`finish_run` →
   `publish_run_to_event`); a best track outranks any forecast. *Automatic.*
5. **The team is told when something goes wrong** *(added for TC01)*:
   - a failed run emails `RUNNER_ALERT_EMAILS` at once, with the error;
   - the `queue-monitor` service in `docker-compose.prod.yml` emails every 30 minutes while a runner has not
     checked in for 5 minutes or a run has waited over 30 minutes.

## To switch it on in production

1. `python manage.py setup_tc_pipelines` (creates or updates the models, chain and triggers).
2. Run the on-prem runner as a service on lotgemdev01 (one worker per server; see
   `middleware/runners/STAGING.md`).
3. Set `RUNNER_ALERT_EMAILS` (comma-separated) and the email settings in the middleware's `.env`, and start
   the `queue-monitor` service.
4. Post one past storm's best track and check the run completes, the Event shows its damage and loss, and a
   deliberately broken run sends an email.

## Decisions (from the task)

1. **What triggers a run**: the RSMC's final (best) track is what the pipeline is built for. A run on the last
   advisory, or on new hazard data, would need its own trigger. Who posts the best track, and how soon after
   the event?
2. **Review before publishing** (with TC05): today a completed run is published at once. If someone must
   check it first, the run needs an "awaiting review" step before `publish_run_to_event`; not built.
3. **The agreed time** from trigger to publication, which sets the monitor's thresholds.

## After publication

`publish_run_to_event` puts the best-track run on the same Event as the storm's forecasts (one Event per storm
and country). The Event then reads as a post-disaster assessment (`is_forecast` false), and the forecast
advisories stay listed under `forecast_runs`. The dashboard shows both: the storm under Post-disaster
Assessment, and its advisories under Forecast. (Before this was handled, the advisories disappeared from the
Forecast view once the assessment was published.) Check it on the first real run.
