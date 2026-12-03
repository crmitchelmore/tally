import { expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { verify } from "./verify-web-promotion.mjs";

const repo = "crmitchelmore/tally";
const sha = "a".repeat(40);
const receipt = {
  schema: "web-alpha/v1", repository: repo, commit: sha, branch: "main", status: "ci-verified",
  ci: [
    { workflow: "ci.yml", runId: 123, attempt: 1, repositoryId: 7, pending: false,
      jobs: [{ name: "web", id: 11, url: "https://github.com/" + repo + "/actions/runs/123/job/11" }] },
    { workflow: "e2e.yml", runId: 789, attempt: 1, repositoryId: 7, pending: false,
      jobs: [{ name: "Web E2E (Playwright)", id: 22, url: "https://github.com/" + repo + "/actions/runs/789/job/22" }] }
  ],
  artifact: null, publisher: null, signing: { status: "not-applicable", reason: "web deployment" },
  remainingDeviceTests: ["Physical device checks"]
};
const request = { GITHUB_REPOSITORY: repo, GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_REF: "refs/heads/main", GITHUB_SHA: sha, CANDIDATE_SHA: sha,
  PLANNED_RECEIPT: JSON.stringify(receipt), CURRENT_RECEIPT: JSON.stringify(receipt),
  RELEASE_TIER: "higher-risk", RELEASE_OWNER_IDS: "[41]", GITHUB_ACTOR_ID: "41",
  CI_RUN_ID: "123", GITHUB_RUN_ID: "456", GITHUB_RUN_ATTEMPT: "1", GITHUB_ACTOR: "dispatcher", RELEASE_REVIEWER_IDS: "[42]" };
const run = { path: ".github/workflows/ci.yml", event: "push", head_repository: { full_name: repo },
  head_branch: "main", head_sha: sha, run_attempt: 1, status: "completed", conclusion: "success" };
const approval = { state: "approved", user: { type: "User", login: "release-owner", id: 42 },
  environments: [{ name: "web-production" }] };
function check(mode = "promote", { env = {}, ci = {}, e2e = {}, main = sha, approvals = [approval] } = {}) {
  const fixtures = { "branches/main": { commit: { sha: main } }, "actions/runs/123": { ...run, ...ci },
    "actions/runs/789": { head_sha: sha, run_attempt: 1, ...e2e }, "actions/runs/456/approvals": approvals };
  return verify(mode, { ...request, ...env }, path => {
    if (!Object.hasOwn(fixtures, path)) throw new Error("Unexpected read: " + path);
    return fixtures[path];
  });
}

test("plan reads the matching main CI run without an approval", () => {
  expect(check("plan", { approvals: [], env: { PLANNED_RECEIPT: "", CURRENT_RECEIPT: "" } })).toContain(sha);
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

for (const [name, change] of Object.entries({
  "CI attempt": r => r.ci[0].attempt++,
  "Playwright attempt": r => r.ci[1].attempt++,
  "Playwright run": r => r.ci[1].runId++,
  "Playwright job": r => r.ci[1].jobs[0].id++,
  "web job": r => r.ci[0].jobs[0].id++,
  "pending evidence": r => { r.status = "pending-ci"; },
  "wrong candidate": r => { r.commit = "b".repeat(40); }
})) {
  test("a new approval is required for changed " + name, () => {
    const current = structuredClone(receipt);
    change(current);
    expect(() => check("promote", {
      ci: { run_attempt: current.ci[0].attempt }, e2e: { run_attempt: current.ci[1].attempt },
      env: { CURRENT_RECEIPT: JSON.stringify(current) }
    })).toThrow("evidence changed");
  });
}

test("reject a rerun starting during approval readback", () => {
  expect(() => check("promote", { ci: { run_attempt: 2 } })).toThrow("evidence changed");
  expect(() => check("promote", { e2e: { run_attempt: 2 } })).toThrow("Playwright changed");
});

test("reject a missing receipt or missing Playwright run", () => {
  expect(() => check("promote", { env: { PLANNED_RECEIPT: "" } })).toThrow();
  expect(() => check("promote", { env: { CURRENT_RECEIPT: "" } })).toThrow();
  const incomplete = JSON.stringify({ ...receipt, ci: receipt.ci.slice(0, 1) });
  expect(() => check("promote", { env: { PLANNED_RECEIPT: incomplete, CURRENT_RECEIPT: incomplete } })).toThrow("evidence changed");
});

const workflows = new URL("../.github/workflows/", import.meta.url);
const load = file => readFileSync(new URL(file, workflows), "utf8");
const policyAction = /^crmitchelmore\/app-ci\/actions\/check-production-environment@[a-f0-9]{40}$/;
const evidenceAction = /^crmitchelmore\/app-ci\/actions\/web-alpha-evidence@[a-f0-9]{40}$/;
const localEvidence = "./.github/actions/web-promotion-evidence";
const helper = Bun.YAML.parse(load("../actions/web-promotion-evidence/action.yml"));
const promotion = Bun.YAML.parse(load("deploy-production.yml"));

test("the same pinned action reads both jobs for the plan and for each approval check", () => {
  const [read, check] = helper.runs.steps;
  expect(read.uses).toMatch(evidenceAction);
  expect(JSON.parse(read.with.checks)).toEqual([
    { workflow: "ci.yml", jobs: ["web"] }, { workflow: "e2e.yml", jobs: ["Web E2E (Playwright)"] }
  ]);
  expect(read.with.candidate).toBe("${{ env.CANDIDATE_SHA }}");
  expect(helper.outputs.receipt.value).toBe("${{ steps.evidence.outputs.receipt }}");
  expect(helper.inputs["verify-approval"].default).toBe("false");
  expect(check.if).toBe("inputs.verify-approval == 'true'");
  expect(check.env.PLANNED_RECEIPT).toBe("${{ inputs.planned-receipt }}");
  expect(check.env.CURRENT_RECEIPT).toBe("${{ steps.evidence.outputs.receipt }}");
  expect(check.run.split("\n")[0]).toContain("scripts/web-release-scope.mjs");
  expect(check.run).toContain('scripts/verify-web-promotion.mjs" promote');
  expect(JSON.stringify(helper)).not.toContain("secrets.");
});

function expectApprovalCheck(step) {
  expect(step.uses).toBe(localEvidence);
  expect(step.with).toEqual({ "verify-approval": "true", "planned-receipt": "${{ needs.plan.outputs.receipt }}" });
}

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
  expect(promotion.jobs.plan.steps[2].uses).toBe(localEvidence);
  expect(promotion.jobs.plan.outputs.receipt).toBe("${{ steps.evidence.outputs.receipt }}");
  expect(promotion.jobs.plan.steps[3].env.RECEIPT).toBe(promotion.jobs.plan.outputs.receipt);
  expect(promotion.jobs.plan.steps[3].run).toContain('.status == "ci-verified"');
  expect(promotion.jobs.plan.steps[4].run).toBe("node scripts/web-release-scope.mjs preflight");
  expect(promotion.jobs.plan.steps[5].uses).toMatch(policyAction);
  expect(promotion.jobs.plan.steps[5].if).toContain("inputs.risk == 'higher-risk'");
  expect(promotion.jobs.plan.steps[4].if).toBe("inputs.mode != 'plan'");
  expect(JSON.stringify(promotion.jobs.plan)).not.toContain("secrets.");
  const deploy = promotion.jobs["deploy-production"];
  expect(deploy.needs).toBe("plan");
  expect(deploy.environment).toBe("${{ needs.plan.outputs.environment }}");
  expect(deploy.if).toContain("github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main' && inputs.mode == 'promote' && github.run_attempt == 1");
  expect(deploy.steps[0].uses).toMatch(policyAction);
  expect(deploy.steps[1].with.ref).toBe("${{ github.sha }}");
  const config = deploy.steps.findIndex(step => step.name === "Check the production deployment configuration");
  const convex = deploy.steps.findIndex(step => step.run?.includes("convex deploy"));
  const vercel = deploy.steps.findIndex(step => step.run?.includes("deploy --prod"));
  expectApprovalCheck(deploy.steps[config - 1]);
  expect(JSON.stringify(deploy.steps.slice(0, config))).not.toContain("secrets.");
  expect(convex).toBe(config + 1);
  expectApprovalCheck(deploy.steps[vercel - 1]);
  expect(vercel).toBeGreaterThan(convex);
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
  expect(job.environment).toBe("${{ needs.plan.outputs.environment }}");
  expect(job.needs).toBe("plan");
  expect(job.steps).toHaveLength(3);
  expect(job.steps[0].uses).toMatch(policyAction);
  expect(job.steps[1].uses).toMatch(/^actions\/checkout@[a-f0-9]{40}$/);
  expectApprovalCheck(job.steps[2]);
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

test("one approved owner can request and approve routine; high risk needs another human", () => {
  const user = { type: "User", login: "dispatcher", id: 41 };
  const routine = { ...approval, user, environments: [{ name: "web-production-routine" }] };
  expect(check("promote", { env: { RELEASE_TIER: "routine" }, approvals: [routine] })).toContain(sha);
  expect(() => check("promote", { env: { RELEASE_TIER: "routine" }, approvals: [approval] })).toThrow();
  expect(() => check("promote", { env: { RELEASE_TIER: "unclassified" } })).toThrow();
  expect(() => check("promote", { env: { RELEASE_REVIEWER_IDS: "[41]" }, approvals: [{ ...approval, user }] })).toThrow();
  expect(() => check("promote", { env: { RELEASE_TIER: "routine" }, approvals: [{ ...routine, user: { ...user, type: "Bot" } }] })).toThrow();
});

test("release class, issuer and publisher remain closed by default", () => {
  expect(promotion.on.workflow_dispatch.inputs.risk.default).toBe("unclassified");
  expect(promotion.env.RELEASE_OWNER_IDS).toBe("[]");
  expect(promotion.jobs.plan.outputs.environment).toBe("${{ steps.scope.outputs.environment }}");
  expect(promotion.jobs.plan.outputs.base).toBe("${{ steps.scope.outputs.base }}");
  for (const job of [promotion.jobs["rehearse-approval"], promotion.jobs["deploy-production"]]) {
    expect(job.env.PLANNED_BASE).toBe("${{ needs.plan.outputs.base }}");
    expect(job.if).toContain("needs.plan.outputs.environment == 'web-production-routine'");
    expect(job.steps[0].if).toBe("inputs.risk == 'higher-risk'");
    expect(job.steps[1].with["fetch-depth"]).toBe(0);
  }
  const steps = promotion.jobs["deploy-production"].steps;
  const routine = steps.find(s => s.name === "Publish routine web assets (Vercel)");
  expect(routine.if).toBe("inputs.risk == 'routine'");
  expect(JSON.stringify(routine).match(/secrets\.[A-Z_]+/g)).toEqual(["secrets.WEB_PROD_VERCEL_TOKEN"]);
  expect(routine.run).not.toContain("--build-env");
  for (const step of steps.filter(s => s.name === "Check the production deployment configuration" ||
      s.name === "Deploy matching Convex backend" || s.name === "Deploy (Vercel)")) {
    expect(step.if).toBe("inputs.risk == 'higher-risk'");
  }
});

test("publication history matches the workflow title and publisher step names", () => {
  expect(promotion["run-name"]).toBe("Web production ${{ inputs.mode }} for ${{ inputs.candidate_sha }}");
  expect(promotion.on.workflow_dispatch.inputs.mode.options).toEqual(["plan", "rehearse", "promote"]);
  const steps = promotion.jobs["deploy-production"].steps;
  for (const name of ["Deploy matching Convex backend", "Deploy (Vercel)",
    "Publish routine web assets (Vercel)", "Smoke tests"]) {
    expect(steps.filter(step => step.name === name)).toHaveLength(1);
  }
  expect(steps.find(step => step.uses?.startsWith("oven-sh/setup-bun@"))?.uses)
    .toMatch(/^oven-sh\/setup-bun@[0-9a-f]{40}$/);
});
