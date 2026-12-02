import { expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { verify } from "./verify-web-promotion.mjs";

const repo = "crmitchelmore/tally";
const sha = "a".repeat(40);
const request = { GITHUB_REPOSITORY: repo, GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_REF: "refs/heads/main", GITHUB_SHA: sha, CANDIDATE_SHA: sha,
  CI_RUN_ID: "123", GITHUB_RUN_ID: "456", GITHUB_RUN_ATTEMPT: "1", GITHUB_ACTOR: "dispatcher" };
const run = { path: ".github/workflows/ci.yml", event: "push", head_repository: { full_name: repo },
  head_branch: "main", head_sha: sha, status: "completed", conclusion: "success" };
const approval = { state: "approved", user: { type: "User", login: "release-owner" },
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
  missingApproval: { approvals: [] }, wrongEnvironment: { approvals: [{ ...approval, environments: [{ name: "staging" }] }] },
  rejected: { approvals: [{ ...approval, state: "rejected" }] },
  ambiguousReview: { approvals: [approval, { ...approval, state: "rejected" }] },
  bot: { approvals: [{ ...approval, user: { type: "Bot", login: "tessl-app[bot]" } }] },
  selfReview: { approvals: [{ ...approval, user: { type: "User", login: "Dispatcher" } }] }
})) {
  test("reject " + name, () => expect(() => check("promote", options)).toThrow());
}

const workflows = new URL("../.github/workflows/", import.meta.url);
const load = file => readFileSync(new URL(file, workflows), "utf8");
const promotion = Bun.YAML.parse(load("deploy-production.yml"));

test("only a dispatch can plan and only explicit promotion enters the production environment", () => {
  expect(Object.keys(promotion.on)).toEqual(["workflow_dispatch"]);
  expect(promotion.on.workflow_dispatch.inputs.mode.default).toBe("plan");
  expect(promotion.permissions).toEqual({ contents: "read", actions: "read" });
  expect(Object.keys(promotion.jobs)).toEqual(["plan", "deploy-production"]);
  expect(promotion.jobs.plan.environment).toBeUndefined();
  expect(promotion.jobs.plan.steps.map(s => s.run).filter(Boolean)).toEqual(["node scripts/verify-web-promotion.mjs plan"]);
  expect(JSON.stringify(promotion.jobs.plan)).not.toContain("secrets.");
  const deploy = promotion.jobs["deploy-production"];
  expect(deploy.needs).toBe("plan");
  expect(deploy.environment).toBe("web-production");
  expect(deploy.if).toBe("github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main' && inputs.mode == 'promote' && github.run_attempt == 1");
  expect(deploy.steps[0].with.ref).toBe("${{ github.sha }}");
  expect(deploy.steps[1].run).toBe("node ../scripts/verify-web-promotion.mjs promote");
  expect(JSON.stringify(deploy.steps.slice(0,2))).not.toContain("secrets.");
});
test("CI and Alpha have no tracked web deployment commands or write credentials", () => {
  for (const file of readdirSync(workflows).filter(f => /\.ya?ml$/.test(f) && f !== "deploy-production.yml")) {
    expect(load(file)).not.toMatch(/web-production|WEB_PROD_(VERCEL_TOKEN|CONVEX_DEPLOY_KEY)|secrets\.(VERCEL_API_TOKEN|CONVEX_DEPLOY_KEY)|vercel\s+(deploy|promote)|convex\s+deploy|uses:.*deploy-production\.yml/);
  }
  const config = JSON.parse(readFileSync(new URL("../tally-web/vercel.json", import.meta.url)));
  expect(config.git.deploymentEnabled.main).toBe(false);
});
