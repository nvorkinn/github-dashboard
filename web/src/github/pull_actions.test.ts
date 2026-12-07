import { expect, test } from "vitest";
import { fakeDashboard, project, pull, ready } from "../components/testing.ts";
import type { MergeMethod, PullRequest } from "../model.ts";
import { ActionError, AUTO_MERGE_OFF, createPullActions, DRAFT_REFUSED, NOT_RENOVATE } from "./pull_actions.ts";
import { answerQuery, fakeGitHub, type Routes, withPull } from "./testing.ts";

const REPO = "octocat/weather-station";
const PULL = `repos/${REPO}/pulls/1`;

/** Pull request actions on a fake GitHub, with a dashboard that shows one project of these settings. */
function setUp(routes: Routes, settings: { mergeMethod?: MergeMethod; autoMergeAllowed?: boolean } = {}) {
  const github = fakeGitHub(routes);
  const dashboard = fakeDashboard(ready({ projects: [project(settings)] }));
  // No real waiting between asking how a merge went.
  return { ...github, dashboard, actions: createPullActions(github.auth, dashboard, async () => {}) };
}

/** GitHub's answer to an asynchronous merge that went through at once. */
const mergedNow = { status: "merged", details: { message: "Pull request merged.", sha: "merged" } };

/** A GraphQL answer: what GitHub sends with a 200 whether the mutation went through or not. */
const graphql = (errors?: string[]) => () =>
  Response.json(
    errors
      ? { data: null, errors: errors.map((message) => ({ type: "UNPROCESSABLE", message })) }
      : { data: { mutation: { clientMutationId: null } } },
  );

/** The requests that change something: not a GET, and not a GraphQL query, which is sent as a POST too. */
const writes = (requests: { method: string; body: unknown }[]) =>
  requests.filter(
    (request) =>
      request.method !== "GET" && !String((request.body as { query?: unknown } | undefined)?.query).startsWith("query"),
  );

test("turning auto-merge on asks GitHub's GraphQL API, with the pull request's id and the repository's method", async () => {
  const { actions, requests, dashboard } = setUp({ "POST graphql": graphql() }, { mergeMethod: "squash" });
  await expect(actions.setAutoMerge(pull({ nodeId: "PR_abc" }), true)).resolves.toEqual({ merged: false });
  expect(requests).toEqual([
    {
      method: "POST",
      path: "graphql",
      body: {
        query: expect.stringContaining("enablePullRequestAutoMerge"),
        variables: { id: "PR_abc", method: "SQUASH" },
      },
    },
  ]);
  expect(dashboard.changed).toHaveBeenCalledWith({ kind: "pull_request", repo: REPO, pull: 1 });
});

test("turning auto-merge off needs only the pull request's id", async () => {
  const { actions, requests } = setUp({ "POST graphql": graphql() });
  await expect(actions.setAutoMerge(pull({ nodeId: "PR_abc", autoMerge: true }), false)).resolves.toEqual({
    merged: false,
  });
  expect(requests).toEqual([
    {
      method: "POST",
      path: "graphql",
      body: { query: expect.stringContaining("disablePullRequestAutoMerge"), variables: { id: "PR_abc" } },
    },
  ]);
});

test("each merge method has GraphQL's name", async () => {
  for (const [method, name] of [
    ["merge", "MERGE"],
    ["squash", "SQUASH"],
    ["rebase", "REBASE"],
  ] as const) {
    const { actions, requests } = setUp({ "POST graphql": graphql() }, { mergeMethod: method });
    await actions.setAutoMerge(pull(), true);
    expect(requests[0]?.body).toMatchObject({ variables: { method: name } });
  }
});

test("a pull request of a project the page doesn't show is merged with a merge commit", async () => {
  const { actions, requests } = setUp({ "POST graphql": graphql() });
  await actions.setAutoMerge(pull({ repo: "someone/else" }), true);
  expect(requests[0]?.body).toMatchObject({ variables: { method: "MERGE" } });
});

test("auto-merge isn't turned on for a draft, or where the repository doesn't allow it, and GitHub isn't asked", async () => {
  const draft = setUp({ "POST graphql": graphql() });
  await expect(draft.actions.setAutoMerge(pull({ draft: true }), true)).rejects.toThrow(DRAFT_REFUSED);
  // Turning it off a draft is fine.
  await expect(draft.actions.setAutoMerge(pull({ draft: true, autoMerge: true }), false)).resolves.toBeDefined();
  expect(draft.requests).toHaveLength(1);

  const off = setUp({ "POST graphql": graphql() }, { autoMergeAllowed: false });
  await expect(off.actions.setAutoMerge(pull(), true)).rejects.toThrow(AUTO_MERGE_OFF);
  expect(off.requests).toEqual([]);
  expect(off.dashboard.changed).not.toHaveBeenCalled();
});

test("says whether the repository allows auto-merge, counting one not read yet as allowed", () => {
  expect(setUp({}, { autoMergeAllowed: false }).actions.autoMergeAllowed?.(pull())).toBe(false);
  expect(setUp({}, { autoMergeAllowed: true }).actions.autoMergeAllowed?.(pull())).toBe(true);
  expect(setUp({}).actions.autoMergeAllowed?.({ repo: "someone/elsewhere" })).toBe(true);
});

test("GitHub refusing auto-merge says GitHub's reason", async () => {
  const { actions, dashboard } = setUp({ "POST graphql": graphql(["Pull request is in unstable status"]) });
  const failed = actions.setAutoMerge(pull(), true);
  await expect(failed).rejects.toBeInstanceOf(ActionError);
  await expect(failed).rejects.toThrow("GitHub refused: Pull request is in unstable status.");
  expect(dashboard.changed).not.toHaveBeenCalled();
});

/** A GitHub where turning auto-merge on is refused, as the base branch requires nothing; the pull request's head is now `sha1`. */
function cleanStatus(checkRuns: unknown[], pullFields: Record<string, unknown> = {}): Routes {
  const refused = graphql(["Pull request Pull request is in clean status"]);
  const routes: Routes = {
    // The mutation is refused; a query, of the pull request as it is now, is answered from the routes below.
    "POST graphql": (_path: string, body: { query: string }) =>
      body.query.startsWith("query") ? answerQuery(routes, body.query) : refused(),
    [`PUT ${PULL}/merge-async`]: mergedNow,
    [`repos/${REPO}/pulls`]: [],
  };
  withPull(routes, REPO, 1, { pull: pullFields, checkRuns });
  return routes;
}

const passedRun = { name: "test", status: "completed", conclusion: "success", html_url: null };

test("when the base branch requires nothing, auto-merge merges now: at the head whose checks all passed", async () => {
  const { actions, requests, calls, dashboard } = setUp(cleanStatus([passedRun]), { mergeMethod: "rebase" });
  // The page still shows an older head; the merge is of the one whose checks were just read.
  await expect(actions.setAutoMerge(pull({ sha: "old" }), true)).resolves.toEqual({ merged: true });
  expect(writes(requests)).toEqual([
    expect.objectContaining({ method: "POST", path: "graphql" }),
    {
      method: "PUT",
      path: `${PULL}/merge-async`,
      body: { merge_method: "rebase", merge_action: "direct_merge", sha: "sha1" },
    },
  ]);
  expect(calls).toContain(`graphql ${REPO}#1`);
  expect(dashboard.changed).toHaveBeenCalledWith({ kind: "push", repo: REPO });
});

test.each([
  ["running", { status: "in_progress", conclusion: null }],
  ["failed", { status: "completed", conclusion: "failure" }],
  ["queued", { status: "queued", conclusion: null }],
])("when the base branch requires nothing, a pull request with a check %s isn't merged", async (_, run) => {
  const { actions, requests } = setUp(cleanStatus([passedRun, { ...passedRun, name: "other", ...run }]));
  await expect(actions.setAutoMerge(pull(), true)).rejects.toThrow(
    "main requires no checks, so GitHub can't wait for them. Try again once this pull request's checks pass.",
  );
  expect(writes(requests).map((request) => request.method)).toEqual(["POST"]);
});

test("when the base branch requires nothing, a pull request that closed meanwhile isn't merged", async () => {
  const { actions, requests } = setUp(cleanStatus([passedRun], { state: "closed" }));
  await expect(actions.setAutoMerge(pull(), true)).rejects.toThrow("This pull request is no longer open.");
  expect(writes(requests)).toHaveLength(1);
});

test("merging merges the head the page showed, with the repository's method, through the asynchronous merge", async () => {
  const { actions, requests, dashboard } = setUp({ [`PUT ${PULL}/merge-async`]: mergedNow }, { mergeMethod: "squash" });
  await actions.merge(pull({ sha: "abc1234" }));
  expect(requests).toEqual([
    {
      method: "PUT",
      path: `${PULL}/merge-async`,
      body: { merge_method: "squash", merge_action: "direct_merge", sha: "abc1234" },
    },
  ]);
  // Its base moved, so the repository's pull requests are all read again.
  expect(dashboard.changed).toHaveBeenCalledWith({ kind: "push", repo: REPO });
});

test("a merge that runs in the background is followed until it is through", async () => {
  const pending = { status: "pending", details: { message: "Merge request is in progress.", uuid: "u-1" } };
  let asked = 0;
  const { actions, requests, dashboard } = setUp({
    [`PUT ${PULL}/merge-async`]: () => Response.json(pending, { status: 202 }),
    [`${PULL}/merge-async/u-1`]: () => Response.json(++asked < 3 ? pending : mergedNow),
  });
  await actions.merge(pull());
  expect(requests.map((request) => `${request.method} ${request.path}`)).toEqual([
    `PUT ${PULL}/merge-async`,
    `GET ${PULL}/merge-async/u-1`,
    `GET ${PULL}/merge-async/u-1`,
    `GET ${PULL}/merge-async/u-1`,
  ]);
  expect(dashboard.changed).toHaveBeenCalledWith({ kind: "push", repo: REPO });
});

test("a merge already asked for is followed rather than refused", async () => {
  const { actions } = setUp({
    [`PUT ${PULL}/merge-async`]: () => Response.json({ status: "pending", details: { uuid: "u-2" } }, { status: 409 }),
    [`${PULL}/merge-async/u-2`]: mergedNow,
  });
  await expect(actions.merge(pull())).resolves.toBeUndefined();
});

test("a background merge that fails says GitHub's reason", async () => {
  const { actions } = setUp({
    [`PUT ${PULL}/merge-async`]: () => Response.json({ status: "pending", details: { uuid: "u-3" } }, { status: 202 }),
    [`${PULL}/merge-async/u-3`]: { status: "failed", details: { message: 'Required status check "test" is failing' } },
  });
  await expect(actions.merge(pull())).rejects.toThrow('GitHub refused: Required status check "test" is failing.');
});

test("a merge GitHub refuses says GitHub's reason, and is not tried again", async () => {
  const { actions, requests, dashboard } = setUp({
    [`PUT ${PULL}/merge-async`]: () =>
      Response.json({ status: "failed", details: { message: "Pull request is in draft state." } }, { status: 400 }),
  });
  await expect(actions.merge(pull())).rejects.toThrow("GitHub refused: Pull request is in draft state.");
  expect(requests).toHaveLength(1);
  expect(dashboard.changed).not.toHaveBeenCalled();
});

test("updating the branch names the head the page showed", async () => {
  const { actions, requests, dashboard } = setUp({
    [`PUT ${PULL}/update-branch`]: () =>
      Response.json({ message: "Updating pull request branch.", url: "https://github.com/" }, { status: 202 }),
  });
  await actions.updateBranch(pull({ sha: "abc1234" }));
  expect(requests).toEqual([{ method: "PUT", path: `${PULL}/update-branch`, body: { expected_head_sha: "abc1234" } }]);
  expect(dashboard.changed).toHaveBeenCalledWith({ kind: "pull_request", repo: REPO, pull: 1 });
});

test.each<[string, () => Response | Promise<Response>, string]>([
  [
    "its own message",
    () => Response.json({ message: "expected head sha didn't match current head ref." }, { status: 422 }),
    "GitHub refused: expected head sha didn't match current head ref.",
  ],
  ["its status, without a message", () => new Response("", { status: 422 }), "GitHub refused (422)."],
  [
    "the permission, when the app hasn't got it",
    () => Response.json({ message: "Resource not accessible by integration" }, { status: 403 }),
    "The GitHub App isn't allowed to do this. It needs Pull requests and Contents with write access.",
  ],
  [
    "the rate limit",
    () =>
      new Response("", {
        status: 403,
        headers: {
          "x-ratelimit-remaining": "0",
          // Far off: a reset that has passed is answered with a moment from now instead.
          "x-ratelimit-reset": String(Date.parse("2099-01-01T15:30:00") / 1000),
        },
      }),
    "GitHub's rate limit is used up. Trying again at 15:30.",
  ],
  [
    "a sign-in GitHub no longer accepts",
    () => new Response("", { status: 401 }),
    "GitHub no longer accepts the sign-in.",
  ],
  ["GitHub's trouble", () => new Response("", { status: 502 }), "GitHub is having trouble (502)."],
  [
    "a network that fails",
    () => {
      throw new TypeError("Failed to fetch");
    },
    "GitHub couldn't be reached.",
  ],
])("a refusal says %s, in words for the user", async (_, answer, words) => {
  const { actions } = setUp({ [`PUT ${PULL}/update-branch`]: answer });
  const failed = actions.updateBranch(pull() as PullRequest);
  await expect(failed).rejects.toBeInstanceOf(ActionError);
  await expect(failed).rejects.toThrow(words);
});

test('asking Renovate to rebase labels the pull request "rebase"', async () => {
  const { actions, requests } = setUp({
    [`POST repos/${REPO}/issues/1/labels`]: () => Response.json([{ name: "rebase" }]),
  });
  await actions.requestRebase(pull({ author: "renovate[bot]" }));
  expect(requests).toEqual([{ method: "POST", path: `repos/${REPO}/issues/1/labels`, body: { labels: ["rebase"] } }]);
});

test("a pull request on a renovate/ branch is Renovate's, whichever app opened it", async () => {
  const { actions, requests } = setUp({
    [`POST repos/${REPO}/issues/1/labels`]: () => Response.json([{ name: "rebase" }]),
  });
  await actions.requestRebase(pull({ author: "acme-renovate[bot]", head: "renovate/vite-8.x" }));
  expect(requests).toHaveLength(1);
});

test("only Renovate's own pull requests are asked to rebase", async () => {
  const { actions, requests } = setUp({});
  await expect(actions.requestRebase(pull({ author: "monalisa" }))).rejects.toThrow(NOT_RENOVATE);
  expect(requests).toEqual([]);
});

test("a rebase request GitHub refuses says why", async () => {
  const { actions } = setUp({
    [`POST repos/${REPO}/issues/1/labels`]: () =>
      Response.json({ message: "Resource not accessible by integration" }, { status: 403 }),
  });
  await expect(actions.requestRebase(pull({ author: "renovate[bot]" }))).rejects.toThrow(
    "The GitHub App isn't allowed to do this.",
  );
});

/** GitHub's answer to closing pull request 1, whose branch is `branch` in `in`, a repository of that default branch. */
const closed =
  (branch = "monalisa/change", inRepo: string | null = REPO, defaultBranch = "main") =>
  () =>
    Response.json({
      state: "closed",
      head: { ref: branch, repo: inRepo === null ? null : { full_name: inRepo, default_branch: defaultBranch } },
    });

test("closing a pull request updates it to closed, and leaves its branch alone", async () => {
  const { actions, requests, dashboard } = setUp({ [`PATCH ${PULL}`]: closed() });
  await expect(actions.close?.(pull(), false)).resolves.toEqual({});
  expect(requests).toEqual([{ method: "PATCH", path: PULL, body: { state: "closed" } }]);
  expect(dashboard.changed).toHaveBeenCalledWith({ kind: "pull_request", repo: REPO, pull: 1 });
});

test("closing and deleting the branch closes first, then deletes the branch's ref once nothing else goes into it", async () => {
  const { actions, requests } = setUp({
    [`PATCH ${PULL}`]: closed("monalisa/new #1"),
    [`repos/${REPO}/pulls?state=open&base=monalisa%2Fnew%20%231&per_page=10`]: [],
    [`DELETE repos/${REPO}/git/refs/heads/monalisa/new%20%231`]: () => new Response(null, { status: 204 }),
  });
  await expect(actions.close?.(pull(), true)).resolves.toEqual({});
  expect(requests.map((one) => `${one.method} ${one.path}`)).toEqual([
    `PATCH ${PULL}`,
    `GET repos/${REPO}/pulls?state=open&base=monalisa%2Fnew%20%231&per_page=10`,
    `DELETE repos/${REPO}/git/refs/heads/monalisa/new%20%231`,
  ]);
});

test.each([
  ["a fork's", closed("fix", "someone/weather-station"), "Kept its branch fix: it is in a fork."],
  ["a deleted fork's", closed("fix", null), "Kept its branch fix: it is in a fork."],
  ["the default branch", closed("main"), "Kept its branch main: it is the repository's default branch."],
])("%s branch isn't deleted, and closing says why", async (_, answer, kept) => {
  const { actions, requests } = setUp({ [`PATCH ${PULL}`]: answer });
  await expect(actions.close?.(pull(), true)).resolves.toEqual({ kept });
  expect(writes(requests).map((one) => one.method)).toEqual(["PATCH"]);
});

test("a branch other open pull requests go into isn't deleted: deleting it would close them", async () => {
  const { actions, requests } = setUp({
    [`PATCH ${PULL}`]: closed(),
    [`repos/${REPO}/pulls`]: [{ number: 7 }, { number: 9 }],
  });
  await expect(actions.close?.(pull(), true)).resolves.toEqual({
    kept: "Kept its branch monalisa/change: open pull requests are based on it (#7, #9).",
  });
  expect(writes(requests).map((one) => one.method)).toEqual(["PATCH"]);
});

test("a branch GitHub won't delete leaves the pull request closed, and says why the branch stayed", async () => {
  const { actions } = setUp({
    [`PATCH ${PULL}`]: closed(),
    [`repos/${REPO}/pulls`]: [],
    [`DELETE repos/${REPO}/git/refs/heads/monalisa/change`]: () =>
      Response.json({ message: "Cannot delete this protected branch" }, { status: 422 }),
  });
  await expect(actions.close?.(pull(), true)).resolves.toEqual({
    kept: "Kept its branch monalisa/change: deleting it didn't work. GitHub refused: Cannot delete this protected branch.",
  });
});

test("GitHub refusing to close says GitHub's reason, and nothing is deleted", async () => {
  const { actions, requests } = setUp({
    [`PATCH ${PULL}`]: () => Response.json({ message: "Validation Failed" }, { status: 422 }),
  });
  await expect(actions.close?.(pull(), true)).rejects.toThrow("GitHub refused: Validation Failed.");
  expect(requests).toHaveLength(1);
});
