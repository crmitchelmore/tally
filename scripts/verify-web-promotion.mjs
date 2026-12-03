import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

import { environments, accountIds } from "./web-release-scope.mjs";

const repository = "crmitchelmore/tally";

// This verifier only reads GitHub. Plan and promote use the same candidate check.
export function verify(mode, env, read) {
  if (!["plan", "promote"].includes(mode) ||
      env.GITHUB_REPOSITORY !== repository ||
      env.GITHUB_EVENT_NAME !== "workflow_dispatch" ||
      env.GITHUB_REF !== "refs/heads/main") {
    throw new Error("Use the Tally workflow dispatch on main");
  }

  const sha = env.CANDIDATE_SHA;
  if (!/^[a-f0-9]{40}$/.test(sha) || env.GITHUB_SHA !== sha ||
      !/^[1-9][0-9]*$/.test(env.CI_RUN_ID)) {
    throw new Error("Supply the full dispatched SHA and a numeric CI run ID");
  }

  const main = read("branches/main");
  if (main.commit.sha !== sha) throw new Error("Candidate has been superseded on main");
  const ci = read(`actions/runs/${env.CI_RUN_ID}`);
  if (ci.path !== ".github/workflows/ci.yml" || ci.event !== "push" ||
      ci.head_repository?.full_name !== repository || ci.head_branch !== "main" ||
      ci.head_sha !== sha || ci.status !== "completed" || ci.conclusion !== "success") {
    throw new Error("Expected a successful Tally main push CI run on the exact candidate");
  }

  if (mode === "promote") {
    if (env.GITHUB_RUN_ATTEMPT !== "1" || !/^[1-9][0-9]*$/.test(env.GITHUB_RUN_ID)) {
      throw new Error("Request a new promotion with a fresh approval");
    }
    const planned = JSON.parse(env.PLANNED_RECEIPT);
    const current = JSON.parse(env.CURRENT_RECEIPT);
    const web = current?.ci?.find(row => row.workflow === "ci.yml");
    const playwright = current?.ci?.find(row => row.workflow === "e2e.yml");
    if (current?.schema !== "web-alpha/v1" || current.status !== "ci-verified" ||
        current.repository !== repository || current.branch !== "main" || current.commit !== sha ||
        String(web?.runId) !== env.CI_RUN_ID || web.attempt !== ci.run_attempt ||
        !Number.isSafeInteger(playwright?.runId) || playwright.runId < 1 ||
        !isDeepStrictEqual(planned, current)) {
      throw new Error("CI or Playwright evidence changed. Start a new plan and approval.");
    }
    const production = environments.get(env.RELEASE_TIER);
    if (!production) throw Error("Unclassified production change");
    const independent = env.RELEASE_TIER === "higher-risk";
    const reviewerIds = accountIds(independent ? env.RELEASE_REVIEWER_IDS : env.RELEASE_OWNER_IDS);
    const reviews = read(`actions/runs/${env.GITHUB_RUN_ID}/approvals`);
    const matches = reviews.filter(review => review.environments?.some(e => e.name === production));
    if (matches.length !== 1 || matches[0].state !== "approved" ||
        matches[0].user?.type !== "User" || !matches[0].user.login ||
        !reviewerIds.includes(matches[0].user.id) ||
        (independent && (String(matches[0].user.id) === env.GITHUB_ACTOR_ID ||
          matches[0].user.login.toLowerCase() === env.GITHUB_ACTOR.toLowerCase()))) {
      throw new Error("Expected the required human approval for this run, risk tier and environment");
    }
    const e2e = read(`actions/runs/${playwright.runId}`);
    if (e2e.head_sha !== sha || e2e.run_attempt !== playwright.attempt) {
      throw new Error("Playwright changed during approval verification. Start a new plan and approval.");
    }
  }
  return `Verified main commit \`${sha}\` against [CI run ${env.CI_RUN_ID}](https://github.com/${repository}/actions/runs/${env.CI_RUN_ID}).`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = verify(process.argv[2], process.env, path => JSON.parse(execFileSync(
    "gh", ["api", "--method", "GET", `repos/${repository}/${path}`], { encoding: "utf8" }
  )));
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + "\n");
}
