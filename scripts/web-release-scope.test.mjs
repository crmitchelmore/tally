import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changesSince, publishedBase, releaseScope, routineFile } from "./web-release-scope.mjs";

const sha = "a".repeat(40), base = "b".repeat(40);
const repo = "crmitchelmore/tally", flow = ".github/workflows/deploy-production.yml";
const path = "tally-web/src/app/ios/page.tsx";
const prior = { id: 100, path: flow, event: "push", head_branch: "main", head_sha: base,
  repository: { full_name: repo }, head_repository: { full_name: repo }, run_attempt: 1, status: "completed", conclusion: "success" };
const env = { GITHUB_REPOSITORY: repo, GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_REF: "refs/heads/main",
  GITHUB_SHA: sha, CANDIDATE_SHA: sha, GITHUB_RUN_ID: "101", GITHUB_ACTOR_ID: "41", GITHUB_RUN_ATTEMPT: "1",
  RELEASE_OWNER_IDS: "[41]", RELEASE_TIER: "routine", RELEASE_EFFECT: "Update public page copy." };
const owner = { type: "User", id: 41 };
const current = { ...prior, id: 101, event: "workflow_dispatch", head_sha: sha, actor: owner, triggering_actor: owner };
const backend = "Deploy matching Convex backend", high = "Deploy (Vercel)", routine = "Publish routine web assets (Vercel)";
function jobs(steps = { [backend]: "success", [high]: "success", "Smoke tests": "success" }) {
  return { total_count: 1, jobs: [{ name: "deploy-production", status: "completed", conclusion: "success", head_sha: base, run_id: 100,
    run_attempt: 1, steps: Object.entries(steps).map(([name, conclusion]) => ({ name, conclusion, status: "completed" })) }] };
}
const environment = { name: "web-production-routine", can_admins_bypass: false,
  deployment_branch_policy: { custom_branch_policies: true, protected_branches: false },
  protection_rules: [{ type: "required_reviewers", prevent_self_review: false, reviewers: [{ type: "User", reviewer: owner }] }] };
const policies = { total_count: 1, branch_policies: [{ name: "main", type: "branch" }] };
const before = "1".repeat(40), after = "2".repeat(40);
const change = { path, oldMode: "100644", newMode: "100644", before, after, status: "M" };
function scope(options = {}) {
  const { overrides = {}, issuer = current, history = [current, prior], publisher = jobs(), target = environment, branch = policies,
    files = [change], oldText = "<p>Try the web.</p>", newText = "<p>Try Tally today.</p>" } = options;
  const data = { "actions/runs/101": issuer, "branches/main": { protected: true, commit: {sha} },
    "actions/workflows/deploy-production.yml/runs?per_page=100&page=1": { total_count: history.length, workflow_runs: history },
    "actions/runs/100/attempts/1/jobs?per_page=100": publisher, "environments/web-production-routine": target,
    "environments/web-production-routine/deployment-branch-policies?per_page=100": branch };
  const read = key => { if (!Object.hasOwn(data, key)) throw Error("Unexpected read " + key); return data[key]; };
  const git = args => {
    if (args[0] === "merge-base") { expect(args.slice(-2)).toEqual([base, sha]); return Buffer.alloc(0); }
    if (args[0] === "diff") return Buffer.from(files.map(f =>
      `:${f.oldMode} ${f.newMode} ${f.before} ${f.after} ${f.status}\0${f.path}\0`).join(""));
    if (args[0] === "cat-file") return Buffer.from(args[2] === before ? oldText : newText);
    throw Error("Unexpected git read");
  };
  return releaseScope({ ...env, ...overrides }, read, git, options.phase ?? "preflight");
}
test("a vetted human can propose routine public copy; classified access changes select independent review", () => {
  expect(scope()).toEqual({base, environment: "web-production-routine", count: 1});
  expect(scope({ overrides: { RELEASE_TIER: "higher-risk" }, files: [{ ...change, path: "tally-web/convex/schema.ts" }] }).environment).toBe("web-production");
});
for (const [name, args] of Object.entries({
  "unclassified default": { overrides: { RELEASE_TIER: "unclassified" } },
  "missing effect": { overrides: { RELEASE_EFFECT: "  " } },
  "no vetted owners": { overrides: { RELEASE_OWNER_IDS: "[]" } },
  "bot issuer": { issuer: { ...current, actor: { ...owner, type: "Bot" } } },
  "other actor": { issuer: { ...current, triggering_actor: { id: 42 } } },
  "non-owner": { issuer: { ...current, actor: { ...owner, id: 42 } } },
  "changed baseline": { phase: "approved", overrides: { PLANNED_BASE: sha } },
  "missing approved baseline": { phase: "approved" },
  "rerun": { overrides: { GITHUB_RUN_ATTEMPT: "2" } },
  "active publication": { history: [{ ...prior, status: "in_progress" }] },
  "rerun publication record": { history: [{ ...prior, run_attempt: 2 }] },
  "partial backend write": { publisher: jobs({ [backend]: "success", [high]: "failure" }) },
  "failed smoke": { publisher: jobs({ [backend]: "success", [high]: "success", "Smoke tests": "failure" }) },
  "unknown publisher": { publisher: { total_count: 1, jobs: [{ name: "other" }] } },
  "no publication baseline": { history: [] },
  "empty release": { files: [] },
  "cross-tier change mixed with copy": { files: [change, { ...change, path: "tally-web/src/middleware.ts" }] },
  "migration": { files: [{ ...change, path: "tally-web/convex/schema.ts" }] },
  "CI or gate": { files: [{ ...change, path: ".github/workflows/ci.yml" }] },
  "dependency": { files: [{ ...change, path: "tally-web/bun.lock" }] },
  "unknown path": { files: [{ ...change, path: "unclassified/new.txt" }] },
  "added page": { files: [{ ...change, status: "A" }] },
  "symlink": { files: [{ ...change, newMode: "120000" }] },
  "executable copy": { newText: "<p>{currentUser.name}</p>" },
  "changed link": { newText: '<p><a href="/app">Account</a></p>' },
  "missing main rule": { branch: { total_count: 0, branch_policies: [] } },
  "tag protection": { branch: { total_count: 1, branch_policies: [{ name: "main", type: "tag" }] } },
  "bypass": { target: { ...environment, can_admins_bypass: true } },
  "unexpected environment reviewer": { target: { ...environment, protection_rules: [
    { ...environment.protection_rules[0], reviewers: [{ type: "User", reviewer: { type: "User", id: 42 } }] }] } }
})) test("deny " + name, () => expect(() => scope(args)).toThrow());

test("a successful routine web-only publication is a baseline", () => {
  expect(scope({ history: [current, { ...prior, event: "workflow_dispatch" }], publisher: jobs({ [backend]: "skipped", [high]: "skipped", [routine]: "success", "Smoke tests": "success" }) }).base).toBe(base);
});
test("credential-free plan, rehearsal and a skipped publisher cannot replace real production evidence", () => {
  const unused = { ...prior, id: 99, event: "workflow_dispatch" };
  const history = ["plan", "rehearse"].map((mode, index) => ({...unused, id: 97 + index, display_title: "Web production " + mode + " for " + base}));
  const get = key => key.includes("/workflows/") ? {total_count: history.length + 2, workflow_runs: [...history, unused, prior]} :
    key.includes("/99/") ? {total_count: 1, jobs: [{...jobs().jobs[0], run_id: 99, conclusion: "skipped", steps: []}]} : jobs();
  expect(publishedBase(env, get)).toBe(base);
});
test("missing job pages or a changed run identity cannot certify a production baseline", () => {
  expect(() => scope({ publisher: {...jobs(), total_count: 2} })).toThrow();
  const altered = jobs(); altered.jobs[0].head_sha = sha;
  expect(() => scope({ publisher: altered })).toThrow();
});
test("only fixed public PNG replacements pass the raster rule", () => {
  const png = {...change, path: "tally-web/public/icon-192.png"};
  expect(routineFile(png, () => Buffer.from("89504e470d0a1a0a", "hex"))).toBe(true);
  expect(routineFile(png, () => Buffer.from("<svg/>"))).toBe(false);
  expect(routineFile({...png, path: "tally-web/public/random.png"}, () => Buffer.alloc(0))).toBe(false);
});
test("real git history includes earlier unsent changes even when the last commit is routine", () => {
  const dir = mkdtempSync(join(tmpdir(), "tally-release-scope-"));
  try {
    const git = args => execFileSync("git", ["-C", dir, ...args], { stdio: ["ignore","pipe","pipe"] });
    git(["init","-q"]); git(["config","user.name","Test"]); git(["config","user.email","test@example.invalid"]);
    mkdirSync(join(dir, "tally-web/src/app/ios"), {recursive: true});
    writeFileSync(join(dir,path), "<p>Old copy.</p>"); git(["add","."]); git(["commit","-qm","base"]);
    const first=git(["rev-parse","HEAD"]).toString().trim();
    writeFileSync(join(dir,"auth.ts"),"changed"); git(["add","."]); git(["commit","-qm","access change"]);
    writeFileSync(join(dir,path), "<p>New copy.</p>"); git(["commit","-qam","public copy"]);
    const last=git(["rev-parse","HEAD"]).toString().trim();
    const files=changesSince(first,last,git);
    expect(files.map(f => f.path)).toEqual(["auth.ts",path]);
    expect(files.map(f => routineFile(f, id => git(["cat-file","blob",id])))).toEqual([false,true]);
    expect(() => changesSince(last,first,git)).toThrow();
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test("a cancelled approval without a runner or steps can be skipped", () => {
  const cancelled = { ...prior, id: 102, event: "workflow_dispatch", conclusion: "cancelled" };
  const history = key => key.includes("/workflows/") ? { total_count: 2, workflow_runs: [cancelled, prior] } : jobs();
  const stopped = { ...jobs().jobs[0], run_id: 102, conclusion: "cancelled",
    runner_id: null, runner_name: null, steps: [] };
  const baseline = job => publishedBase(env, key => key.includes("/102/")
    ? { total_count: 1, jobs: [job] } : history(key));
  expect(baseline(stopped)).toBe(base);
  expect(baseline({ ...stopped, runner_id: 0, runner_name: "" })).toBe(base);
  expect(baseline({ ...stopped, conclusion: "failure" })).toBe(base);
  expect(() => baseline({ ...stopped, runner_id: 7 })).toThrow("Incomplete publisher step history");
  expect(() => baseline({ ...stopped, runner_id: undefined })).toThrow("Incomplete publisher step history");
  expect(() => baseline({ ...stopped, run_id: 100 })).toThrow("Untrusted publisher job history");
  expect(() => baseline({ ...stopped, steps: [{ name: backend, status: "completed", conclusion: "cancelled" },
    { name: high, status: "completed", conclusion: "skipped" },
    { name: routine, status: "completed", conclusion: "skipped" }] })).toThrow("Partial or unverified");
});

test("unfiltered history finds a main baseline after 1,100 newer mixed-branch runs", () => {
  const plans = Array.from({ length: 1100 }, (_, i) => ({
    ...prior, id: 2000 - i, event: "workflow_dispatch", head_branch: i % 2 ? "main" : "feature/example",
    display_title: "Web production plan for " + base,
  }));
  const offMain = { ...prior, id: 102, event: "workflow_dispatch", head_branch: "feature/example" };
  const read = (runs, publisher = jobs(), mutatePage = (_, result) => result) => key => {
    const match = /^actions\/workflows\/deploy-production\.yml\/runs\?per_page=100&page=(\d+)$/.exec(key);
    if (match) {
      const page = Number(match[1]);
      return mutatePage(page, { total_count: runs.length, workflow_runs: runs.slice((page - 1) * 100, page * 100) });
    }
    if (key.includes("/102/")) return publisher;
    if (key.includes("/100/")) return jobs();
    throw Error("Unexpected read " + key);
  };
  const stopped = { ...jobs().jobs[0], run_id: 102, conclusion: "skipped", steps: [] };
  const history = [...plans, offMain, prior];
  expect(publishedBase(env, read(history, { total_count: 1, jobs: [stopped] }))).toBe(base);
  const partial = { ...jobs().jobs[0], run_id: 102, conclusion: "cancelled",
    steps: [ { name: backend, status: "completed", conclusion: "cancelled" },
      { name: high, status: "completed", conclusion: "skipped" },
      { name: routine, status: "completed", conclusion: "skipped" } ] };
  expect(() => publishedBase(env, read(history, { total_count: 1, jobs: [partial] }))).toThrow("Partial or unverified");
  const published = { ...jobs({ [backend]: "success", [high]: "success", [routine]: "skipped",
    "Smoke tests": "success" }).jobs[0], run_id: 102 };
  expect(() => publishedBase(env, read(history, { total_count: 1, jobs: [published] }))).toThrow("Off-main publication");
  expect(() => publishedBase(env, read([...plans, plans.at(-1), prior]))).toThrow("changing publication history");
  expect(() => publishedBase(env, read(plans))).toThrow("No verified production baseline");
  expect(() => publishedBase(env, read([...plans, prior], undefined, (page, result) =>
    page === 2 ? { ...result, total_count: result.total_count - 1 } : result))).toThrow("changing publication history");
  let firstPageReads = 0;
  expect(() => publishedBase(env, read([...plans, prior], undefined, (page, result) =>
    page === 1 && ++firstPageReads === 2
      ? { ...result, workflow_runs: result.workflow_runs.slice(1) } : result))).toThrow("Changing publication history");
});
