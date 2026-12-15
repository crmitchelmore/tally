# Web production promotion

## Live main and the draft

Live `main` at `5e0c63e5` starts **Deploy Production** on every push, including documentation merges. The docs-only #264 merge triggered Convex and Vercel publication. GitHub reported `build` as the required status check for non-admins. Playwright runs separately. Draft #266 proposes a protected dispatch-only path. Activation remains held. [Live workflow](https://github.com/crmitchelmore/tally/blob/5e0c63e512ce4bbd9a4d3471694ad1fc38d51326/.github/workflows/deploy-production.yml) · [Production run](https://github.com/crmitchelmore/tally/actions/runs/46917048281)

Draft #266 separates owner-only Alpha from public production. Alpha reuses the existing web and Playwright jobs for the same SHA. Its receipt records outstanding physical-device checks. Confirm the actual artifact and tester access when claiming a delivery. Documentation alone needs no Alpha build. The shared pilot proved the CI receipt on `4b569296`. [Audience and Alpha guidance](https://github.com/crmitchelmore/tally/blob/4dd2a889d1e369e314d7fb33ba5618e38b60a187/AGENTS.md) · [Shared pilot](https://github.com/crmitchelmore/app-ci/actions/runs/46854767099)

## Proposed production paths

| Request | Authority and permitted effect |
| --- | --- |
| Plan | A read-only dispatch on exact main reports web and Playwright evidence. It has no production environment or provider credentials. |
| Routine | A vetted release owner describes the effect, requests promotion, inspects the plan and can approve their own request in `web-production-routine`. The publisher uses a credential restricted to the intended Vercel project. It preserves the project's configured production environment and performs no Convex deployment. |
| Higher risk | A vetted owner describes the specific effect. A distinct vetted human approves in `web-production`, with native self-review prevention. Review access, public/private visibility, data recovery and previous-client compatibility as applicable. This lane can publish the target-checked Convex backend, verify its capability, publish Vercel and smoke-test the result. |

The default `unclassified` cannot publish. A broader change requires review of its effects and an explicit higher-risk request, or a separately reviewed expansion of the routine classifier. A mixed batch inherits its most restrictive change. Use synthetic entries for affected flows. Check public and private visibility whenever sharing changes.

### Routine allowlist

Both revisions must be ordinary non-executable files (`100644`), and the file must be modified in place. Additions, deletions, renames, mode changes and SVGs are outside routine scope.

- **Copy.** Edit existing single-line plain text inside unchanged `<p>` or `<h1>`–`<h6>` tags in `tally-web/src/app/page.tsx`, `tally-web/src/app/ios/page.tsx` or `tally-web/src/app/android/page.tsx`. The classifier permits letters, numbers, spaces and its listed punctuation. It preserves attributes, tag boundaries, links and executable markup.
- **PNG replacement.** Under `tally-web/public/`, replace only `apple-touch-icon.png`, `favicon-16x16.png`, `favicon-32x32.png`, `favicon-48x48.png`, `icon-192.png`, `icon-512.png` or `icon-maskable-512.png`. The replacement must carry the PNG file signature.

[Classifier source](../scripts/web-release-scope.mjs).

## Evidence and publication history

1. Select `main` in **Deploy Production**, leave `plan` selected and supply the full current main SHA and its successful push CI run ID. The plan links existing evidence. It creates no application build.
2. For a release request, the owner starts a fresh `promote` dispatch, selects a risk class and describes the effect of the complete change. The plan reads the dispatcher’s numeric GitHub account ID from this run. It compares the candidate tree with the last verified publication by this repository's production workflow. The summary contains the full compare link, effect and CI receipt for the environment approver. Reconciliation of the real provider state at cutover makes this history authoritative. Keep that workflow the exclusive publisher and restrict who can edit it.
3. The verifier reads unfiltered pages of production-workflow history, newest first. Only a successful `main` run can certify the baseline. If a newer off-main run could have written to production, it requires reconciliation. It skips this request, read-only plans, rehearsals, publishers recorded as skipped, and stopped jobs recorded with no runner and no steps. An assigned job can be ignored only if the complete publisher step records show that every write was skipped. A concurrent write, rerun, partial release, ambiguous record, or missing ancestor blocks publication.
4. Read the plan before native approval. After approval the job rechecks the actual approver, risk, current main, production baseline and the complete web and Playwright receipt. It repeats the checks before Vercel publication. Changed run, attempt or job IDs require a fresh request, even when the same revision passed again. A source receipt does not attest the bytes built by Vercel. If a backend write already succeeded when a later check fails, reconcile it before retrying.
5. In a separately authorized `rehearse` dispatch the corresponding environment waits for its native approval and verifies the same evidence without using publisher credentials. A rehearsal has no publisher job.

## Cutover and shutdown

Activation is held. The last inventory returned zero GitHub environments. Both account-ID lists in the draft are intentionally empty. No live rehearsal has been performed.

- Before landing, reconcile Convex and the active Vercel production deployment with GitHub's last successful publication. Pause conflicting merges and releases. Finish or cancel queued old jobs and revoke their authority before they can be rerun. Verify Git integration, project root, domain, deployment hooks, alternate tokens and every other production publisher. The connected team previously omitted `tally-web` from its Git-linked projects. The draft disables automatic Vercel Git deployments for main. Confirm the provider actually applies that setting.
- Protect the workflow, local actions, classifier, evidence verifier, CI, Vercel configuration and their callers against unreviewed changes or bot/admin bypass. Restrict environment access to the approved publishing workflow with available external controls. Where the platform cannot restrict workflow identity, enforce review of every workflow and protect main against direct or bypass writes. Ensure a candidate or alternate workflow cannot change or bypass the release policy. The history and classification checks rely on this boundary.
- After owner authorization, configure both environments with exactly the branch `main`, no tags and no administrator bypass. In `web-production-routine`, require a vetted human release owner and allow self-review. In `web-production`, require vetted independent reviewers and prevent self-review. Pin the approved numeric IDs in reviewed source. Verify the workflow's read-only token can inspect the required settings, jobs and approvals. Missing readback blocks publication.
- Land with deploy credentials withheld. Exercise credential-free acceptance and rejection for both lanes only after separate authorization. Then provision the restricted Vercel project publisher in each approved environment. Use separate scoped credentials where supported. If the provider cannot enforce the intended project boundary, keep publication disabled. Verify `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `WEB_PROD_VERCEL_CLI_VERSION` and the smoke-test URL. The routine environment uses variables for IDs, CLI version and smoke URL and one Vercel publisher secret. Configure its application runtime and build settings at the Vercel project. Only the higher-risk environment needs the Convex publisher and the existing application settings used by its deployment steps.
- Remove equivalent publication credentials accessible to ordinary CI, bots, repository or organization jobs, including the old Convex and Vercel key names. Check shared consumers with their owners before changing access. Keep a known working web revision and verify its compatibility with the live backend.
- To stop a release, block new requests, cancel queued, approval-waiting and running jobs and withhold or revoke publisher credentials. Inspect the actual Convex revision and Vercel deployment and domains. Cancellation cannot undo an accepted provider operation. Coordinate recovery of any partial release before retrying. Preserve the dispatch-only entry point when rolling back application code.

[GitHub environment protections](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments) · [Vercel Git deployment configuration](https://vercel.com/docs/project-configuration/git-configuration)

## Recovering an unverified production baseline

Keep promotions on hold if GitHub history is unavailable or exhausted, or a publisher may have started without a complete success record. The release owner pauses promotion and identifies the affected GitHub run IDs, attempts and SHAs. Use authenticated provider records to establish the actual Convex production deployment revision and operation result, and the Vercel production deployment ID, Git revision and active domain aliases. Check for pending operations and smoke-test the confirmed configuration after any separately authorized recovery. Preserve links or redacted record IDs in the release incident.

If available workflow records prove that all newer publishers made no writes and identify the last successful publication, the verifier will find that baseline automatically. Otherwise this pilot requires a separate reviewed gate change to record the reconciled baseline and account for the specific ambiguous runs before promotion can resume. The release owner and an independent reviewer verify the provider records against the exact baseline SHA and affected runs. If the records cannot establish the live state or its compatible web and backend revisions, retain the hold. The workflow has no dispatch input for overriding the baseline.
