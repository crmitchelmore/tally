import { expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { verify } from "./verify-web-promotion.mjs";

const repo = "crmitchelmore/tally";
const sha = "a".repeat(40);
const request = { GITHUB_REPOSITORY: repo, GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_REF: "refs/heads/main", GITHUB_SHA: sha, CANDIDATE_SHA: sha,
  CI_RUN_ID: "123", GITHUB_RUN_ID: "456", GITHUB_RUN_ATTEMPT: "1", GITHUB_ACTOR: "dispatcher", RELEASE_REVIEWER_IDS: "[42]" };
const run = { path: ".github/workflows/ci.yml", event: "push", head_repository: { full_name: repo },
  head_branch: "main", head_sha: sha, status: "completed", conclusion: "success" };
const approval = { state: "approved", user: { type: "User", login: "release-owner", id: 42 },
  environments: [{ name: "web-production" }] };
function check(mode = "promote", { env = {}, ci = {}, main = sha, approvals = [approval] } = {}) {
  const fixtures = { "branches/main": { commit: { sha: main } }, "actions/runs/123": { ...run, ...ci },
    "actions/runs/456/approvals": approvals };
  return verify(mode, { ...request, ...env }, path => {
    if (!Object.hasOwn(fixtures, path)) throw new Error("Unexpected read: " + path);
    return fixtures[path];
  });
}

test("plan reads the matching main CI run without an approval", () => {
  expect(check("plan", { approvals: [] })).toContain(sha);
});
test("promotion accepts a new dispatch with an independent environment approval", () => {
  expect(check()).toContain(sha);
});
for (const [name, options] of Object.entries({
  push: { env: { GITHUB_EVENT_NAME: "push" } }, pull_request: { env: { GITHUB_EVENT_NAME: "pull_request" } },
  fork: { env: { GITHUB_REPOSITORY: "fork/tally" } }, tag: { env: { GITHUB_REF: "refs/tags/main" } },
  shortSHA: { env: { CANDIDATE_SHA: sha.slice(0, 8) } }, wrongDispatch: { env: { GITHUB_SHA: "b".repeat(40) } },
  staleMain: { main: "b".repeat(40) }, otherWorkflow: { ci: { path: ".github/workflows/e2e.yml" } },
  reviewCI: { ci: { event: "pull_request" } }, otherBranch: { ci: { head_branch: "feature" } },
  forkCI: { ci: { head_repository: { full_name: "fork/tally" } } }, otherSHA: { ci: { head_sha: "b".repeat(40) } },
  unfinished: { ci: { status: "in_progress" } }, failed: { ci: { conclusion: "failure" } },
  rerun: { env: { GITHUB_RUN_ATTEMPT: "2" } }, malformedRun: { env: { CI_RUN_ID: "12/3" } },
  unvettedReviewer: { env: { RELEASE_REVIEWER_IDS: "[43]" } }, closedDefault: { env: { RELEASE_REVIEWER_IDS: "[]" } },
  missingApproval: { approvals: [] }, wrongEnvironment: { approvals: [{ ...approval, environments: [{ name: "staging" }] }] },
  rejected: { approvals: [{ ...approval, state: "rejected" }] },
  ambiguousReview: { approvals: [approval, { ...approval, state: "rejected" }] },
  bot: { approvals: [{ ...approval, user: { type: "Bot", login: "tessl-app[bot]", id: 42 } }] },
  selfReview: { approvals: [{ ...approval, user: { type: "User", login: "Dispatcher", id: 42 } }] }
})) {
  test("reject " + name, () => expect(() => check("promote", options)).toThrow());
}

const workflows = new URL("../.github/workflows/", import.meta.url);
const load = file => readFileSync(new URL(file, workflows), "utf8");
const policyAction = /^crmitchelmore\/app-ci\/actions\/check-production-environment@[a-f0-9]{40}$/;
const evidenceAction = /^crmitchelmore\/app-ci\/actions\/web-alpha-evidence@[a-f0-9]{40}$/;
const promotion = Bun.YAML.parse(load("deploy-production.yml"));

test("only a dispatch can plan and only explicit promotion enters the production environment", () => {
  expect(Object.keys(promotion.on)).toEqual(["workflow_dispatch"]);
  expect(promotion.on.workflow_dispatch.inputs.mode.default).toBe("plan");
  expect(promotion.permissions).toEqual({ contents: "read", actions: "read" });
  expect(Object.keys(promotion.jobs)).toEqual(["plan", "rehearse-approval", "deploy-production"]);
  expect(promotion.jobs.plan.environment).toBeUndefined();
  const reviewerIds = JSON.parse(promotion.env.RELEASE_REVIEWER_IDS);
  expect(Array.isArray(reviewerIds)).toBe(true);
  expect(reviewerIds.every(id => Number.isSafeInteger(id) && id > 0)).toBe(true);
  expect(new Set(reviewerIds).size).toBe(reviewerIds.length);
  expect(promotion.jobs.plan.steps[1].run).toBe("node scripts/verify-web-promotion.mjs plan");
  expect(promotion.jobs.plan.steps[2].uses).toMatch(evidenceAction);
  expect(promotion.jobs.plan.steps[3].run).toContain('.status == "ci-verified"');
  expect(promotion.jobs.plan.steps[4].uses).toMatch(policyAction);
  expect(promotion.jobs.plan.steps[4].if).toBe("inputs.mode != 'plan'");
  expect(JSON.stringify(promotion.jobs.plan)).not.toContain("secrets.");
  const deploy = promotion.jobs["deploy-production"];
  expect(deploy.needs).toBe("plan");
  expect(deploy.environment).toBe("web-production");
  expect(deploy.if).toBe("github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main' && inputs.mode == 'promote' && github.run_attempt == 1");
  expect(deploy.steps[0].uses).toMatch(policyAction);
  expect(deploy.steps[1].with.ref).toBe("${{ github.sha }}");
  expect(deploy.steps[2].run).toBe("node ../scripts/verify-web-promotion.mjs promote");
  expect(JSON.stringify(deploy.steps.slice(0,3))).not.toContain("secrets.");
});
test("CI and Alpha have no tracked web deployment commands or write credentials", () => {
  for (const file of readdirSync(workflows).filter(f => /\.ya?ml$/.test(f) && f !== "deploy-production.yml")) {
    expect(load(file)).not.toMatch(/web-production|WEB_PROD_(VERCEL_TOKEN|CONVEX_DEPLOY_KEY)|secrets\.(VERCEL_API_TOKEN|CONVEX_DEPLOY_KEY)|vercel\s+(deploy|promote)|convex\s+deploy|uses:.*deploy-production\.yml/);
  }
  const config = JSON.parse(readFileSync(new URL("../tally-web/vercel.json", import.meta.url)));
  expect(config.git.deploymentEnabled.main).toBe(false);
});

test("rehearsal uses the protected environment without publisher secrets or deploy steps", () => {
  const job = promotion.jobs["rehearse-approval"];
  expect(job.if).toContain("inputs.mode == 'rehearse'");
  expect(job.environment).toBe("web-production");
  expect(job.needs).toBe("plan");
  expect(job.steps).toHaveLength(3);
  expect(job.steps[0].uses).toMatch(policyAction);
  expect(job.steps[1].uses).toMatch(/^actions\/checkout@[a-f0-9]{40}$/);
  expect(job.steps[2].run).toBe("node scripts/verify-web-promotion.mjs promote");
  expect(JSON.stringify(job)).not.toContain("secrets.");
});
test("automatic Alpha evidence consumes completed main push runs without checking out or building", () => {
  const flow = Bun.YAML.parse(load("web-alpha-evidence.yml"));
  expect(Object.keys(flow.on)).toEqual(["workflow_run"]);
  expect(flow.on.workflow_run).toEqual({workflows:["CI","E2E Tests"],types:["completed"],branches:["main"]});
  expect(flow.permissions).toEqual({contents:"read",actions:"read"});
  const job=flow.jobs.evidence;
  expect(job.if).toContain("github.event.workflow_run.head_repository.full_name == github.repository");
  expect(job.steps).toHaveLength(1);
  expect(job.steps[0].uses).toMatch(evidenceAction);
  expect(job.steps[0].with.candidate).toBe("${{ github.event.workflow_run.head_sha }}");
  expect(JSON.stringify(flow)).not.toContain("secrets.");
});
