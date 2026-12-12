import type { Auth } from "../auth.ts";
import type { Dashboard, MergeMethod, Project, PullActions, PullRequest } from "../model.ts";
import { isRenovate, summarize } from "../model.ts";
import { createApi, GitHubError } from "./api.ts";
import { pullRequest } from "./read.ts";
import { ActionError, describeAction, refusedWith, send as sendWrite, worded } from "./writes.ts";

export { ActionError };

// GraphQL's names for the merge methods.
const GRAPHQL_METHOD: Record<MergeMethod, string> = { merge: "MERGE", squash: "SQUASH", rebase: "REBASE" };

const ENABLE_AUTO_MERGE = `mutation($id: ID!, $method: PullRequestMergeMethod!) {
  enablePullRequestAutoMerge(input: {pullRequestId: $id, mergeMethod: $method}) { clientMutationId }
}`;
const DISABLE_AUTO_MERGE = `mutation($id: ID!) {
  disablePullRequestAutoMerge(input: {pullRequestId: $id}) { clientMutationId }
}`;

// What is said when auto-merge can't be turned on, before asking GitHub.
export const DRAFT_REFUSED = "Mark the pull request ready for review before turning on auto-merge.";
export const NOT_RENOVATE = "Only Renovate's own pull requests can be asked to rebase.";
/** The label that asks Renovate to rebase a pull request of its own; Renovate takes it off again once it has. */
export const REBASE_LABEL = "rebase";
/** The label that starts a repository's accept-screenshots workflow, which takes it off again when it ends. */
export const SCREENSHOTS_LABEL = "accept-screenshots";
const SCREENSHOTS_WORKFLOW = ".github/workflows/accept-screenshots.yml";
const SCREENSHOTS_ARTIFACT = "new-screenshots";
/** How the workflow's comment starts when it accepted nothing. */
const NOT_ACCEPTED = "No screenshots accepted.";
export const HEAD_MOVED =
  "New commits were pushed after the page read this pull request, so its new screenshots may not be the ones you saw. The page has read it again: look at it, then try again.";
export const AUTO_MERGE_OFF = "Auto-merge is off for this repository. Turn on Allow auto-merge in its settings.";

/**
 * The API version that has the asynchronous merge, the only one that merges a stacked pull request. The page's other
 * requests keep their older version.
 */
const ASYNC_MERGE_VERSION = { "X-GitHub-Api-Version": "2026-03-10" };
/** How often, and for how long, the result of an asynchronous merge is asked for before giving up on waiting. */
const MERGE_POLL_MS = 1_000;
const MERGE_WAIT_MS = 90_000;

/** What GitHub answers to closing a pull request: of it, only where its branch is. */
type ClosedPull = { head?: { ref?: string; repo?: { full_name?: string; default_branch?: string } | null } };

/** A branch's name as a path: each part encoded, the slashes between them kept. */
function refPath(branch: string): string {
  return branch.split("/").map(encodeURIComponent).join("/");
}

/** What GitHub answers about an asynchronous merge: the request and its result. */
type AsyncMerge = {
  status?: "pending" | "merged" | "enqueued" | "failed";
  details?: { message?: string; uuid?: string };
};

/**
 * The pull request actions, done from the page as the signed-in user, straight at api.github.com like every read.
 * How a pull request is merged comes from its project in `dashboard`; after each action that went through, the
 * dashboard is told, so it reads the pull request again.
 *
 * A merge always names the head commit the page showed (or, for auto-merge's fallback, the one whose checks were
 * just read), so GitHub refuses it if anything was pushed since: only what was checked is merged.
 */
export function createPullActions(
  auth: Auth,
  dashboard: Dashboard,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): PullActions {
  function projectOf(pull: Pick<PullRequest, "repo">): Pick<Project, "mergeMethod" | "autoMergeAllowed"> {
    const state = dashboard.state();
    const found = state.status === "ready" ? state.data.projects.find((one) => one.repo === pull.repo) : undefined;
    return found ?? { mergeMethod: "merge", autoMergeAllowed: true };
  }

  /** Sends one write; if GitHub says the app isn't allowed, says which permissions it needs. */
  function send(path: string, method: string, body: unknown): Promise<Response> {
    return sendWrite(auth, path, method, body, "Pull requests and Contents");
  }

  /**
   * Merges through GitHub's asynchronous merge, which the older endpoint refuses for a stacked pull request, and waits
   * for the result. Of a stacked pull request, every open one under it in its stack merges with it. Always a direct
   * merge, as before, never through a merge queue.
   */
  async function mergeAt(pull: PullRequest, sha: string): Promise<void> {
    const path = `repos/${pull.repo}/pulls/${pull.number}/merge-async`;
    const response = await sendWrite(
      auth,
      path,
      "PUT",
      { merge_method: projectOf(pull).mergeMethod, merge_action: "direct_merge", sha },
      "Pull requests and Contents",
      // 409: a merge of it was already asked for, whose result is followed instead.
      { headers: ASYNC_MERGE_VERSION, answers: [409] },
    );
    let result = (await response.json().catch(() => ({}))) as AsyncMerge;
    const uuid = result.details?.uuid;
    const until = Date.now() + MERGE_WAIT_MS;
    while (result.status === "pending" || (response.status === 409 && result.status === undefined)) {
      if (!uuid) break;
      if (Date.now() > until) {
        throw new ActionError(`GitHub is still merging #${pull.number}. It will show here once it is through.`);
      }
      await wait(MERGE_POLL_MS);
      result = await pollMerge(`${path}/${uuid}`);
    }
    // Its base moved, which can change whether the repository's other pull requests can be merged.
    dashboard.changed({ kind: "push", repo: pull.repo });
    if (result.status !== "merged" && result.status !== "enqueued") {
      throw new ActionError(refusedWith(result.details?.message ?? "the merge didn't go through"));
    }
  }

  /** The result of an asynchronous merge, as it is now. A read, so trouble reaching GitHub is only tried again. */
  async function pollMerge(path: string): Promise<AsyncMerge> {
    try {
      const response = await auth.github(path, { headers: ASYNC_MERGE_VERSION });
      if (response.ok) return (await response.json()) as AsyncMerge;
    } catch {
      // Asked again next time round.
    }
    return { status: "pending" };
  }

  // Whether each repository has the workflow, asked once; a failed read is asked again next time.
  const hasWorkflow = new Map<string, Promise<boolean>>();
  function acceptsScreenshots(repo: string): Promise<boolean> {
    let known = hasWorkflow.get(repo);
    if (!known) {
      known = createApi(auth)
        .get(`repos/${repo}/contents/${SCREENSHOTS_WORKFLOW}`)
        .then(
          () => true,
          (error: unknown) => {
            if (error instanceof GitHubError && error.status === 404) return false;
            hasWorkflow.delete(repo);
            throw error;
          },
        );
      hasWorkflow.set(repo, known);
    }
    return known;
  }

  return {
    autoMergeAllowed: (pull) => projectOf(pull).autoMergeAllowed,
    setAutoMerge: (pull, enabled) =>
      worded(async () => {
        if (enabled && pull.draft) {
          throw new ActionError(DRAFT_REFUSED);
        }
        const { mergeMethod, autoMergeAllowed } = projectOf(pull);
        if (enabled && !autoMergeAllowed) {
          throw new ActionError(AUTO_MERGE_OFF);
        }
        const response = await send("graphql", "POST", {
          query: enabled ? ENABLE_AUTO_MERGE : DISABLE_AUTO_MERGE,
          variables: enabled ? { id: pull.nodeId, method: GRAPHQL_METHOD[mergeMethod] } : { id: pull.nodeId },
        });
        const body = (await response.json().catch(() => undefined)) as { errors?: { message?: unknown }[] } | undefined;
        const message = String(body?.errors?.[0]?.message ?? "");
        if (!body?.errors?.length) {
          dashboard.changed({ kind: "pull_request", repo: pull.repo, pull: pull.number });
          return { merged: false };
        }
        // GitHub won't wait when the base branch requires nothing ("clean status"), so a pull request whose
        // checks are all through is merged now instead, as auto-merge would have done.
        if (!enabled || !/clean status/i.test(message)) {
          throw new ActionError(refusedWith(message));
        }
        const fresh = await pullRequest(createApi(auth), pull.repo, pull.number);
        if (!fresh) {
          throw new ActionError("This pull request is no longer open.");
        }
        const checks = summarize(fresh.checks);
        if (checks !== "passed" && checks !== "none") {
          throw new ActionError(
            `${fresh.base} requires no checks, so GitHub can't wait for them. Try again once this pull request's checks pass.`,
          );
        }
        await mergeAt(fresh, fresh.sha);
        return { merged: true };
      }),

    merge: (pull) => worded(() => mergeAt(pull, pull.sha)),

    updateBranch: (pull) =>
      worded(async () => {
        await send(`repos/${pull.repo}/pulls/${pull.number}/update-branch`, "PUT", {
          expected_head_sha: pull.sha,
        });
        // GitHub updates the branch in the background; the push it makes is an event of its own as well.
        dashboard.changed({ kind: "pull_request", repo: pull.repo, pull: pull.number });
      }),

    requestRebase: (pull) =>
      worded(async () => {
        if (!isRenovate(pull)) {
          throw new ActionError(NOT_RENOVATE);
        }
        // A pull request's labels are its issue's; GitHub makes the label if the repository hasn't one yet. Renovate
        // sees it and pushes the rebase itself, which comes back as an event of its own; nothing here changes until then.
        await send(`repos/${pull.repo}/issues/${pull.number}/labels`, "POST", { labels: [REBASE_LABEL] });
      }),

    screenshots: (pull) =>
      worded(async () => {
        if (pull.fromFork || !(await acceptsScreenshots(pull.repo))) return "none";
        const api = createApi(auth);
        const labels = await api.get<{ name: string }[]>(
          `repos/${pull.repo}/issues/${pull.number}/labels?per_page=100`,
        );
        if (labels.some((label) => label.name === SCREENSHOTS_LABEL)) return "accepting";
        const runs = await api.get<{ workflow_runs: { id: number; status: string }[] }>(
          `repos/${pull.repo}/actions/workflows/tests.yml/runs?head_sha=${pull.sha}&per_page=1`,
        );
        const run = runs.workflow_runs[0];
        if (run?.status !== "completed") return "none";
        const { artifacts } = await api.get<{ artifacts: { name: string; expired: boolean }[] }>(
          `repos/${pull.repo}/actions/runs/${run.id}/artifacts?name=${SCREENSHOTS_ARTIFACT}`,
        );
        return artifacts.some((one) => one.name === SCREENSHOTS_ARTIFACT && !one.expired) ? "new" : "none";
      }),

    acceptScreenshots: (pull) =>
      worded(async () => {
        if (pull.fromFork) throw new ActionError("Screenshots can't be accepted on a pull request from a fork.");
        const fresh = await pullRequest(createApi(auth), pull.repo, pull.number);
        if (!fresh) throw new ActionError("This pull request is no longer open.");
        if (fresh.sha !== pull.sha) {
          dashboard.changed({ kind: "pull_request", repo: pull.repo, pull: pull.number });
          throw new ActionError(HEAD_MOVED);
        }
        // The workflow commits to the branch and takes the label off; each of those is an event of its own.
        await send(`repos/${pull.repo}/issues/${pull.number}/labels`, "POST", { labels: [SCREENSHOTS_LABEL] });
      }),

    screenshotsEnded: (pull) =>
      worded(async () => {
        const api = createApi(auth);
        const fresh = await pullRequest(api, pull.repo, pull.number);
        if (!fresh) return "This pull request is no longer open.";
        if (fresh.sha !== pull.sha) {
          dashboard.changed({ kind: "pull_request", repo: pull.repo, pull: pull.number });
          return undefined;
        }
        const comments = await api.get<{ body?: string | null }[]>(
          `repos/${pull.repo}/issues/${pull.number}/comments?per_page=100`,
        );
        const said = comments.findLast((one) => one.body?.startsWith(NOT_ACCEPTED))?.body?.trim();
        return said ? said.slice(0, 300) : `${NOT_ACCEPTED} The workflow ended without a new commit.`;
      }),

    close: (pull, deleteBranch) =>
      worded(async () => {
        // GitHub closes and deletes a branch in two calls, as `gh pr close --delete-branch` does: neither the REST
        // API's update of a pull request nor GraphQL's closePullRequest can delete its branch.
        const response = await send(`repos/${pull.repo}/pulls/${pull.number}`, "PATCH", { state: "closed" });
        dashboard.changed({ kind: "pull_request", repo: pull.repo, pull: pull.number });
        if (!deleteBranch) return {};
        const head = ((await response.json().catch(() => undefined)) as ClosedPull | undefined)?.head;
        const branch = head?.ref ?? pull.head;
        const kept = (why: string) => ({ kept: `Kept its branch ${branch}: ${why}.` });
        if (!head?.repo?.full_name || head.repo.full_name.toLowerCase() !== pull.repo.toLowerCase()) {
          return kept("it is in a fork");
        }
        if (branch === head.repo.default_branch) {
          return kept("it is the repository's default branch");
        }
        // Deleting a branch closes the open pull requests into it, such as the ones stacked on this one.
        let based: { number: number }[];
        try {
          based = await createApi(auth).get<{ number: number }[]>(
            `repos/${pull.repo}/pulls?state=open&base=${encodeURIComponent(branch)}&per_page=10`,
          );
        } catch (error) {
          return {
            kept: `Kept its branch ${branch}: couldn't tell whether other pull requests are based on it. ${describeAction(error)}`,
          };
        }
        if (based.length > 0) {
          const numbers = based.map((one) => `#${one.number}`).join(", ");
          return kept(`open pull requests are based on it (${numbers})`);
        }
        try {
          await send(`repos/${pull.repo}/git/refs/heads/${refPath(branch)}`, "DELETE", undefined);
        } catch (error) {
          return { kept: `Kept its branch ${branch}: deleting it didn't work. ${describeAction(error)}` };
        }
        return {};
      }),

    merged: (pull) =>
      worded(async () => {
        const read = await createApi(auth).get<{ merged?: unknown }>(`repos/${pull.repo}/pulls/${pull.number}`);
        return read.merged === true;
      }),
  };
}
