import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const repository = "crmitchelmore/tally";
const workflow = ".github/workflows/deploy-production.yml";
const fullSha = /^[a-f0-9]{40}$/;
export const environments = new Map([["routine", "web-production-routine"], ["higher-risk", "web-production"]]);

export function accountIds(json) {
  const ids = JSON.parse(json);
  if (!Array.isArray(ids) || !ids.length || !ids.every(id => Number.isSafeInteger(id) && id > 0) ||
      new Set(ids).size !== ids.length) throw Error("Configure vetted human account IDs");
  return ids;
}

function publisherBaseline(run, read) {
  const page = read(`actions/runs/${run.id}/attempts/1/jobs?per_page=100`);
  if (!Array.isArray(page.jobs) || !page.jobs.length || page.jobs.length !== page.total_count)
    throw Error("Incomplete publisher job history");
  const jobs = page.jobs.filter(job => job.name === "deploy-production");
  if (jobs.length !== 1) throw Error("Unrecognized publisher job history");
  const [job] = jobs;
  if (job.head_sha !== run.head_sha || job.run_id !== run.id || job.run_attempt !== 1 ||
      job.status !== "completed")
    throw Error("Untrusted publisher job history");
  if (job.conclusion === "skipped") return null;
  // A stopped job without a runner assignment or any steps never reached a
  // publisher. Missing steps on a job that had a runner are ambiguous.
  if (["cancelled", "failure", "timed_out", "action_required"].includes(job.conclusion) &&
      [null, 0].includes(job.runner_id) && [null, ""].includes(job.runner_name) &&
      Array.isArray(job.steps) && job.steps.length === 0) return null;
  if (!Array.isArray(job.steps)) throw Error("Incomplete publisher step history");
  const step = name => {
    const matches = job.steps.filter(s => s.name === name);
    if (matches.length !== 1 || matches[0].status !== "completed")
      throw Error("Incomplete publisher step history. Reconcile provider state.");
    return matches[0].conclusion;
  };
  const backend = step("Deploy matching Convex backend");
  const web = step("Deploy (Vercel)");
  const routineName = "Publish routine web assets (Vercel)";
  const legacy = run.event === "push" && !job.steps.some(s => s.name === routineName);
  const routine = legacy ? "skipped" : step(routineName);
  if (backend === "skipped" && web === "skipped" && routine === "skipped") return null;
  const completePublication = (backend === "success" && web === "success" && routine === "skipped") ||
    (backend === "skipped" && web === "skipped" && routine === "success");
  if (run.conclusion !== "success" || job.conclusion !== "success" ||
      !completePublication || step("Smoke tests") !== "success")
    throw Error("Partial or unverified production publication. Reconcile provider state.");
  return run.head_sha;
}

// Walk newest to oldest. Every newer potential publication must be accounted for
// before an older successful run can certify the live baseline.
export function publishedBase(env, read) {
  // GitHub caps filtered workflow-run searches at 1,000 results.
  const pageSize = 100;
  const readPage = page => read(`actions/workflows/deploy-production.yml/runs?per_page=${pageSize}&page=${page}`);
  const seen = new Set();
  let total, firstId;
  for (let page = 1; ; page++) {
    const { total_count: count, workflow_runs: runs } = readPage(page);
    if (page === 1) {
      total = count;
      firstId = runs?.[0]?.id;
    }
    if (!Number.isSafeInteger(total) || total < 0 || count !== total ||
        !Array.isArray(runs) || runs.length !== Math.min(pageSize, total - seen.size))
      throw Error("Incomplete or changing publication history");
    for (const run of runs) {
      if (run.path !== workflow || typeof run.head_branch !== "string" || !run.head_branch || !fullSha.test(run.head_sha) ||
          run.repository?.full_name !== repository || run.head_repository?.full_name !== repository ||
          !Number.isSafeInteger(run.id) || run.id <= 0 || seen.has(run.id))
        throw Error("Untrusted or changing publication history");
      seen.add(run.id);
      if (String(run.id) === env.GITHUB_RUN_ID) continue;
      if (run.event === "workflow_dispatch" &&
          ["plan", "rehearse"].some(mode => run.display_title === "Web production " + mode + " for " + run.head_sha)) continue;
      if (!["push", "workflow_dispatch"].includes(run.event) || run.status !== "completed" || run.run_attempt !== 1)
        throw Error("Concurrent, repeated or unknown production run. Reconcile publication history.");
      const base = publisherBaseline(run, read);
      if (!base) continue;
      // The legacy workflow accepted a manual dispatch outside main. Only
      // main can certify a baseline, and an off-main write needs reconciliation.
      if (run.head_branch !== "main") throw Error("Off-main publication. Reconcile provider state.");
      if (page > 1) {
        const latest = readPage(1);
        if (latest.total_count !== total || latest.workflow_runs?.[0]?.id !== firstId)
          throw Error("Changing publication history");
      }
      return base;
    }
    if (seen.size === total) break;
  }
  throw Error("No verified production baseline in available workflow history. Reconcile provider state.");
}

function normalizePublicCopy(content) {
  // Preserve all executable syntax, attributes and tag boundaries. Only plain
  // text in an existing, single-line public paragraph or heading may vary.
  return content.replace(/^(\s*<(p|h[1-6])>)[\p{L}\p{N} .,!?‘’'“”–—()-]+(<\/\2>\s*)$/gmu, "$1#public-copy#$3");
}

export function routineFile({ path, before, after, status, oldMode, newMode }, blob) {
  if (status !== "M" || oldMode !== "100644" || newMode !== "100644") return false;
  if (/^tally-web\/public\/(?:apple-touch-icon|favicon-(?:16x16|32x32|48x48)|icon-(?:192|512)|icon-maskable-512)\.png$/.test(path))
    return blob(after).subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"));
  if (/^tally-web\/src\/app\/(?:ios\/|android\/)?page\.tsx$/.test(path)) {
    const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    return normalizePublicCopy(utf8.decode(blob(before))) === normalizePublicCopy(utf8.decode(blob(after)));
  }
  return false;
}

export function changesSince(base, sha, git) {
  git(["merge-base", "--is-ancestor", base, sha]);
  const raw = git(["diff", "--no-ext-diff", "--no-renames", "--raw", "-z", "--no-abbrev", base, sha, "--"]).toString("utf8");
  if (!raw.endsWith("\0")) throw Error("Empty or incomplete release diff");
  const fields = raw.slice(0, -1).split("\0");
  const changes = [];
  for (let i = 0; i < fields.length; i += 2) {
    const meta = /^:(\d{6}) (\d{6}) ([a-f0-9]{40}) ([a-f0-9]{40}) ([A-Z])$/.exec(fields[i]);
    if (!meta || !fields[i + 1]) throw Error("Invalid git diff record");
    const [, oldMode, newMode, before, after, status] = meta;
    changes.push({ path: fields[i + 1], oldMode, newMode, before, after, status });
  }
  return changes;
}

function verifyRoutineEnvironment(owners, read) {
  const path = "environments/web-production-routine";
  const e = read(path);
  const rules = e.protection_rules?.filter(rule => rule.type === "required_reviewers");
  const reviewers = rules?.[0]?.reviewers;
  if (e.name !== "web-production-routine" || e.can_admins_bypass !== false ||
      e.deployment_branch_policy?.custom_branch_policies !== true || e.deployment_branch_policy?.protected_branches !== false ||
      rules?.length !== 1 || rules[0].prevent_self_review !== false || !reviewers?.length ||
      !reviewers.every(r => r.type === "User" && r.reviewer?.type === "User" && owners.includes(r.reviewer.id)))
    throw Error("Routine publication requires a protected release-owner environment");
  const policies = read(path + "/deployment-branch-policies?per_page=100");
  if (policies.total_count !== 1 || policies.branch_policies?.length !== 1 ||
      policies.branch_policies[0].name !== "main" || policies.branch_policies[0].type !== "branch")
    throw Error("Routine publication requires an exact main-only environment");
}

export function releaseScope(env, read, git, phase) {
  if (!["preflight", "approved"].includes(phase)) throw Error("Unknown release phase");
  const tier = env.RELEASE_TIER;
  const sha = env.CANDIDATE_SHA;
  if (!environments.has(tier) || !env.RELEASE_EFFECT?.trim() || env.RELEASE_EFFECT.length > 500 ||
      env.GITHUB_REPOSITORY !== repository || env.GITHUB_REF !== "refs/heads/main" ||
      env.GITHUB_EVENT_NAME !== "workflow_dispatch" || env.GITHUB_RUN_ATTEMPT !== "1" ||
      !fullSha.test(sha) || env.GITHUB_SHA !== sha || !/^[1-9]\d*$/.test(env.GITHUB_RUN_ID))
    throw Error("Classify the change and describe its effect on a fresh main dispatch");
  const owners = accountIds(env.RELEASE_OWNER_IDS);
  const current = read("actions/runs/" + env.GITHUB_RUN_ID);
  const actor = current.actor;
  if (current.event !== "workflow_dispatch" || current.path !== workflow || current.head_branch !== "main" ||
      current.head_sha !== sha || current.run_attempt !== 1 || current.repository?.full_name !== repository ||
      actor?.type !== "User" || !owners.includes(actor.id) || String(actor.id) !== env.GITHUB_ACTOR_ID ||
      current.triggering_actor?.id !== actor.id) throw Error("Only a vetted release owner can request publication");
  const main = read("branches/main");
  if (main.protected !== true || main.commit?.sha !== sha) throw Error("Protected main moved");
  const base = publishedBase(env, read);
  if (phase === "approved" && env.PLANNED_BASE !== base) throw Error("Production baseline changed");
  const changes = changesSince(base, sha, git);
  if (tier === "routine") {
    verifyRoutineEnvironment(owners, read);
    for (const change of changes) {
      if (!routineFile(change, id => git(["cat-file", "blob", id])))
        throw Error("Outside the routine presentation scope. Review and classify its effect before a new request.");
    }
  }
  return { base, environment: environments.get(tier), count: changes.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const scope = releaseScope(env,
    path => JSON.parse(execFileSync("gh", ["api", "--method", "GET", "repos/" + repository + "/" + path], {
      encoding: "utf8", maxBuffer: 16 * 1024 * 1024,
    })),
    args => execFileSync("git", ["-C", env.GITHUB_WORKSPACE, ...args], { maxBuffer: 16 * 1024 * 1024 }), process.argv[2]);
  appendFileSync(env.GITHUB_OUTPUT, `base=${scope.base}\nenvironment=${scope.environment}\n`);
  // Render the human's effect as escaped text, never as workflow syntax or markup.
  const effect = env.RELEASE_EFFECT.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  appendFileSync(env.GITHUB_STEP_SUMMARY, `\n**${env.RELEASE_TIER}** · [${scope.count} changed paths](https://github.com/${repository}/compare/${scope.base}...${env.CANDIDATE_SHA})\n<pre>${effect}</pre>\n`);
}
