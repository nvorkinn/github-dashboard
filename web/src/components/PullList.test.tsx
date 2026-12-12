// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/preact";
import { afterEach, expect, test, vi } from "vitest";
import type { Check, CheckState, PullActions, PullRequest, ScreenshotsState } from "../model.ts";
import { ACCEPTING_POLL_MS, ActionsContext, CONFIRM_MS } from "./actions.tsx";
import { columnOf, PullList, sortChecks, sortPulls } from "./PullList.tsx";
import { before, NOW, pull } from "./testing.ts";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const HOUR = 3_600_000;
const checks = (...states: CheckState[]): Check[] =>
  states.map((state, index) => ({ name: `check ${index + 1}`, state, url: undefined }));

/** The pull requests' numbers, in the order they are on the page: column by column, top to bottom in each. */
function numbers(): string[] {
  return screen.getAllByRole("listitem").flatMap((item) => item.querySelector(".number")?.textContent ?? []);
}

/** Unfolds every pull request on the page. */
function unfold() {
  for (const toggle of screen.getAllByRole("button", { name: /^Details of / })) {
    fireEvent.click(toggle);
  }
}

test("says so when there are none", () => {
  render(<PullList pulls={[]} now={NOW} />);
  expect(screen.getByText("No open pull requests")).toBeTruthy();
  expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Pull requests 0");
});

test("draws a pull request", () => {
  render(
    <PullList
      now={NOW}
      pulls={[
        pull({
          number: 42,
          title: "Show wind gusts",
          head: "monalisa/wind-gusts",
          base: "main",
          createdAt: before(3 * 24 * HOUR),
          updatedAt: before(2 * HOUR),
        }),
      ]}
    />,
  );
  unfold();
  const row = screen.getByRole("listitem");
  const link = within(row).getByRole("link", { name: "#42 Show wind gusts" });
  expect(link.getAttribute("href")).toBe("https://github.com/octocat/weather-station/pull/1");
  expect(within(row).getByText("weather-station")).toBeTruthy();
  // Unfolded, the author gives way to the branches and when it was opened.
  expect(within(row).queryByText("monalisa")).toBeNull();
  expect(within(row).getByText("monalisa/wind-gusts")).toBeTruthy();
  expect(within(row).getByText("main")).toBeTruthy();
  expect(row.textContent).toContain("opened 3d ago");
  expect(row.textContent).toContain("updated 2h ago");
  expect(row.querySelector("img, .avatar")).toBeNull();
  expect(within(row).getByText("Ready to merge")).toBeTruthy();
  expect(within(row).getByText("No checks")).toBeTruthy();
  expect(within(row).queryByText("Draft")).toBeNull();
  expect(within(row).queryByText("Auto-merge")).toBeNull();
  expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Pull requests 1");
});

test("says how many commits a pull request has, folded and unfolded, when GitHub said", () => {
  const { rerender } = render(<PullList now={NOW} pulls={[pull({ commits: 3 })]} />);
  const meta = () => screen.getByRole("listitem").querySelector(".pull-compact-meta")?.textContent;
  expect(meta()).toBe("monalisa/change3 commitsmonalisaupdated 1m ago");
  unfold();
  expect(meta()).toContain("3 commits");
  rerender(<PullList now={NOW} pulls={[pull({ commits: 1 })]} />);
  expect(meta()).toContain("1 commit");
  expect(meta()).not.toContain("1 commits");
  rerender(<PullList now={NOW} pulls={[pull()]} />);
  expect(meta()).not.toContain("commit");
});

test("starts folded, down to the project, number, title, states and buttons, and unfolds on request", () => {
  const { actions } = fakeActions();
  const { container } = render(
    <ActionsContext.Provider value={{ pulls: actions, files: () => Promise.resolve({ files: [], truncated: false }) }}>
      <PullList
        now={NOW}
        pulls={[pull({ number: 42, title: "Show wind gusts", autoMerge: true, checks: checks("passed", "failed") })]}
      />
    </ActionsContext.Provider>,
  );
  const row = screen.getByRole("listitem");
  const toggle = within(row).getByRole("button", { name: "Details of #42 in weather-station" });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(within(row).getByText("weather-station")).toBeTruthy();
  expect(within(row).getByRole("link", { name: "#42 Show wind gusts" })).toBeTruthy();
  expect(within(row).getByText("Ready to merge")).toBeTruthy();
  expect(row.querySelector(".checks .chip")?.textContent).toBe("Checks: Failed");
  expect(buttons()).toEqual(["Review changes", "Merge", "Cancel auto-merge"]);
  // One line under the title: branch, author and when it was updated. No picture, no list of checks, no files.
  expect(row.querySelector(".pull-compact-meta")?.textContent).toBe("monalisa/changemonalisaupdated 1m ago");
  expect(row.querySelector("img, .avatar, details")).toBeNull();
  expect(container.querySelector(".check-list")).toBeNull();
  const folded = row.className;

  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  // The same row, the same line under the title, now with the base branch and when it was opened.
  expect(row.className).toBe(`${folded.replace("pull-folded", "pull-folded pull-unfolded")}`);
  expect(row.querySelector(".pull-compact-meta")?.textContent).toContain("into");
  expect(row.querySelector(".pull-compact-meta")?.textContent).not.toContain("monalisaupdated");
  expect(row.querySelector("img, .avatar, details")).toBeNull();
  expect(row.querySelector(".checks .chip")?.textContent).toBe("Checks: Failed");
  expect(container.querySelectorAll(".check-list li")).toHaveLength(2);
  expect(within(row).queryByText(/^Files changed/)).toBeNull();

  fireEvent.click(toggle);
  expect(container.querySelector(".check-list")).toBeNull();
});

test("names the repository in compact cross-repository lists", () => {
  const view = render(
    <PullList
      compact
      now={NOW}
      pulls={[pull({ repo: "octocat/weather-station", number: 42, title: "Show wind gusts" })]}
    />,
  );
  const row = screen.getByRole("listitem");
  const repository = within(row).getByText("weather-station", { selector: ".pull-compact-repo" });
  expect(repository.getAttribute("title")).toBe("octocat/weather-station");

  view.rerender(
    <PullList
      compact
      showRepository={false}
      now={NOW}
      pulls={[pull({ repo: "octocat/weather-station", number: 42, title: "Show wind gusts" })]}
    />,
  );
  expect(within(row).queryByText("weather-station", { selector: ".pull-compact-repo" })).toBeNull();
});

test("does without an avatar when there is none", () => {
  const { container } = render(<PullList now={NOW} pulls={[pull({ authorAvatarUrl: undefined })]} />);
  expect(container.querySelector("img")).toBeNull();
});

test("marks drafts and auto-merge", () => {
  render(<PullList now={NOW} pulls={[pull({ draft: true, autoMerge: true })]} />);
  expect(screen.getByText("Draft")).toBeTruthy();
  expect(screen.getByText("Auto-merge")).toBeTruthy();
  // A draft isn't ready to merge, whatever its branch is like.
  expect(screen.queryByText("Ready to merge", { selector: ".chip" })).toBeNull();
});

test("says how the merge stands", () => {
  const words = { conflicts: "Conflicts", behind: "Behind base", blocked: "Blocked", unknown: "Merge state unknown" };
  for (const [mergeState, text] of Object.entries(words)) {
    render(<PullList now={NOW} pulls={[pull({ mergeState: mergeState as keyof typeof words })]} />);
    expect(screen.getByText(text)).toBeTruthy();
    cleanup();
  }
  render(<PullList now={NOW} pulls={[pull({ draft: true, mergeState: "conflicts" })]} />);
  expect(screen.getByText("Conflicts")).toBeTruthy();
});

test("sums the checks up in one word, with each of them listed when unfolded", () => {
  const cases: [CheckState[], string, string][] = [
    [["passed", "failed", "running"], "Failed", "1 failed, 1 running, 1 done"],
    [["passed", "cancelled"], "Failed", "1 cancelled, 1 done"],
    [["passed", "waiting", "running"], "Waiting", "1 waiting for approval, 1 running, 1 done"],
    [["passed", "queued"], "Running", "1 not started, 1 done"],
    [["passed", "skipped", "neutral"], "Passed", "1 done, 1 neutral, 1 skipped"],
  ];
  for (const [states, word, tally] of cases) {
    const { container } = render(<PullList now={NOW} pulls={[pull({ checks: checks(...states) })]} />);
    const chip = container.querySelector(".checks .chip");
    expect(chip?.textContent).toBe(`Checks: ${word}`);
    expect(chip?.getAttribute("title")).toBe(tally);
    expect(container.querySelector(".check-list")).toBeNull();
    unfold();
    expect(container.querySelectorAll(".check-list li")).toHaveLength(states.length);
    cleanup();
  }
});

test("lists failed checks first, with a link where there is one", () => {
  const { container } = render(
    <PullList
      now={NOW}
      pulls={[
        pull({
          checks: [
            { name: "lint", state: "passed", url: undefined },
            { name: "build", state: "running", url: undefined },
            { name: "e2e", state: "failed", url: "https://github.com/octocat/weather-station/runs/7" },
          ],
        }),
      ]}
    />,
  );
  unfold();
  const items = [...container.querySelectorAll(".check-list li")].map((item) => item.textContent);
  expect(items).toEqual(["e2eFailed", "buildRunning", "lintDone"]);
  expect(screen.getByRole("link", { name: "e2e" }).getAttribute("href")).toBe(
    "https://github.com/octocat/weather-station/runs/7",
  );
  expect(screen.queryByRole("link", { name: "lint" })).toBeNull();
});

test("sorts checks by how much they need looking at", () => {
  const sorted = sortChecks(checks("skipped", "passed", "queued", "running", "waiting", "cancelled", "failed"));
  expect(sorted.map((check) => check.state)).toEqual([
    "failed",
    "cancelled",
    "waiting",
    "running",
    "queued",
    "passed",
    "skipped",
  ]);
});

const MIXED = [
  pull({ number: 1, createdAt: before(5 * HOUR), checks: checks("passed") }),
  pull({ number: 2, createdAt: before(4 * HOUR), checks: checks("running") }),
  pull({ number: 3, createdAt: before(3 * HOUR), checks: checks("waiting") }),
  pull({ number: 4, createdAt: before(2 * HOUR), checks: checks("failed") }),
  pull({ number: 5, createdAt: before(HOUR), checks: checks("passed"), mergeState: "conflicts" }),
  pull({ number: 6, createdAt: before(0) }),
];

test("orders by newest, oldest or attention", () => {
  const order = (by: Parameters<typeof sortPulls>[1]) => sortPulls(MIXED, by).map((one) => one.number);
  expect(order("newest")).toEqual([6, 5, 4, 3, 2, 1]);
  expect(order("oldest")).toEqual([1, 2, 3, 4, 5, 6]);
  // Failing and conflicting, then waiting, then running, then the rest; the newest first within each.
  expect(order("attention")).toEqual([5, 4, 3, 2, 6, 1]);
});

test("starts with the newest first and reorders on request", () => {
  render(<PullList now={NOW} pulls={MIXED} />);
  const select = screen.getByLabelText("Order") as HTMLSelectElement;
  expect(select.value).toBe("newest");
  // Ready to merge, in progress, needs attention: the order holds within each column.
  expect(numbers()).toEqual(["#6", "#1", "#3", "#2", "#5", "#4"]);

  fireEvent.change(select, { target: { value: "oldest" } });
  expect(numbers()).toEqual(["#1", "#6", "#2", "#3", "#4", "#5"]);
});

test("remembers the chosen order", () => {
  render(<PullList now={NOW} pulls={MIXED} />);
  fireEvent.change(screen.getByLabelText("Order"), { target: { value: "oldest" } });
  cleanup();

  render(<PullList now={NOW} pulls={MIXED} />);
  expect((screen.getByLabelText("Order") as HTMLSelectElement).value).toBe("oldest");
  expect(numbers()[0]).toBe("#1");
});

test("puts each pull request in the column of what it needs", () => {
  expect(MIXED.map((one) => [one.number, columnOf(one)])).toEqual([
    [1, "ready"],
    [2, "progress"],
    [3, "progress"],
    [4, "attention"],
    [5, "attention"],
    [6, "ready"],
  ]);
  // A draft, a branch GitHub won't merge yet, or one it hasn't worked out, is still in progress.
  expect(columnOf(pull({ draft: true }))).toBe("progress");
  expect(columnOf(pull({ mergeState: "blocked" }))).toBe("progress");
  expect(columnOf(pull({ mergeState: "unknown" }))).toBe("progress");
  // A base that moved on wants the branch updated, which is someone's to do.
  expect(columnOf(pull({ mergeState: "behind" }))).toBe("attention");
});

test("draws the board's three columns, each with its count, and says None in an empty one", () => {
  render(<PullList now={NOW} pulls={MIXED.slice(0, 3)} />);
  expect(screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual([
    "Ready to merge 1",
    "In progress 2",
    "Needs attention 0",
  ]);
  expect(screen.getByText("None")).toBeTruthy();
});

test("filters the compact queue by status and author without changing the board", () => {
  const pulls = [
    pull({ number: 1, title: "Ready by Alice", author: "alice", checks: checks("passed") }),
    pull({ number: 2, title: "Running by Alice", author: "alice", checks: checks("running") }),
    pull({ number: 3, title: "Broken by Bob", author: "bob", checks: checks("failed") }),
  ];
  const view = render(<PullList now={NOW} pulls={pulls} compact />);

  const status = screen.getByLabelText("Status") as HTMLSelectElement;
  const author = screen.getByLabelText("Author") as HTMLSelectElement;
  expect([...status.options].map((option) => option.textContent)).toEqual([
    "All statuses (3)",
    "Ready to merge (1)",
    "In progress (1)",
    "Needs attention (1)",
  ]);
  expect([...author.options].map((option) => option.textContent)).toEqual(["All authors (3)", "alice (2)", "bob (1)"]);

  fireEvent.change(status, { target: { value: "attention" } });
  expect(screen.getByText("Broken by Bob")).toBeTruthy();
  expect(screen.queryByText("Ready by Alice")).toBeNull();

  fireEvent.change(author, { target: { value: "alice" } });
  expect(screen.getByText("No pull requests match these filters")).toBeTruthy();

  fireEvent.change(status, { target: { value: "all" } });
  expect(screen.getByText("Ready by Alice")).toBeTruthy();
  expect(screen.getByText("Running by Alice")).toBeTruthy();
  expect(screen.queryByText("Broken by Bob")).toBeNull();

  view.rerender(<PullList now={NOW} pulls={pulls} />);
  expect(screen.queryByLabelText("Status")).toBeNull();
  expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(3);
});

test("saves, reapplies, and removes compact PR views", () => {
  const pulls = [
    pull({ number: 1, title: "Ready by Alice", author: "alice", checks: checks("passed") }),
    pull({ number: 2, title: "Broken by Bob", author: "bob", checks: checks("failed") }),
  ];
  render(<PullList now={NOW} pulls={pulls} compact />);

  fireEvent.change(screen.getByLabelText("Status"), { target: { value: "attention" } });
  fireEvent.change(screen.getByLabelText("Author"), { target: { value: "bob" } });
  fireEvent.click(screen.getByRole("button", { name: "Save view" }));
  const saved = screen.getByLabelText("Apply saved PR view") as HTMLSelectElement;
  expect([...saved.options].map((option) => option.textContent)).toEqual(["Saved views (1)", "Needs attention · bob"]);
  expect((screen.getByRole("button", { name: "Save view" }) as HTMLButtonElement).disabled).toBe(true);

  cleanup();
  render(<PullList now={NOW} pulls={pulls} compact />);
  const remembered = screen.getByLabelText("Apply saved PR view") as HTMLSelectElement;
  const option = [...remembered.options].find((one) => one.textContent === "Needs attention · bob");
  fireEvent.change(remembered, { target: { value: option?.value } });
  expect((screen.getByLabelText("Status") as HTMLSelectElement).value).toBe("attention");
  expect((screen.getByLabelText("Author") as HTMLSelectElement).value).toBe("bob");
  expect(screen.getByText("Broken by Bob")).toBeTruthy();
  expect(screen.queryByText("Ready by Alice")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Remove saved view Needs attention · bob" }));
  expect(
    [...(screen.getByLabelText("Apply saved PR view") as HTMLSelectElement).options].map((one) => one.textContent),
  ).toEqual(["Saved views (0)"]);
  expect(JSON.parse(localStorage.getItem("github-dashboard:pull-views") ?? "null")).toEqual([]);
});

test("ignores malformed saved PR views, deduplicates them, and caps how many it keeps", () => {
  localStorage.setItem(
    "github-dashboard:pull-views",
    JSON.stringify([
      ...Array.from({ length: 10 }, (_, index) => ({ status: "ready", author: `person-${index}` })),
      { status: "ready", author: "person-0" },
      { status: "sideways", author: "nobody" },
      { status: "attention", author: 7 },
    ]),
  );
  render(<PullList now={NOW} pulls={MIXED} compact />);
  expect((screen.getByLabelText("Apply saved PR view") as HTMLSelectElement).options).toHaveLength(9);

  cleanup();
  localStorage.setItem("github-dashboard:pull-views", "{broken");
  render(<PullList now={NOW} pulls={MIXED} compact />);
  expect((screen.getByLabelText("Apply saved PR view") as HTMLSelectElement).options).toHaveLength(1);
});

test("falls back to the newest first when what was remembered makes no sense", () => {
  localStorage.setItem("github-dashboard:pull-order", "sideways");
  render(<PullList now={NOW} pulls={MIXED} />);
  expect((screen.getByLabelText("Order") as HTMLSelectElement).value).toBe("newest");
});

/** Pull request actions that wait until the test lets them finish. */
function fakeActions() {
  const pending: { resolve: (value: unknown) => void; reject: (error: unknown) => void }[] = [];
  const wait = <T,>() =>
    new Promise<T>((resolve, reject) => pending.push({ resolve: resolve as (value: unknown) => void, reject }));
  const actions = {
    setAutoMerge: vi.fn((_pull: PullRequest, _enabled: boolean) => wait<{ merged: boolean }>()),
    merge: vi.fn((_pull: PullRequest) => wait<void>()),
    updateBranch: vi.fn((_pull: PullRequest) => wait<void>()),
    requestRebase: vi.fn((_pull: PullRequest) => wait<void>()),
  } satisfies PullActions;
  return {
    actions,
    /** Lets the action under way finish with `value`, or fail with `error`. */
    async finish(value?: unknown, error?: unknown) {
      const one = pending.shift();
      if (!one) {
        throw new Error("No action is under way");
      }
      await act(async () => {
        if (error === undefined) {
          one.resolve(value);
        } else {
          one.reject(error);
        }
        // What the page does once it is through takes a few turns of the event loop's microtasks.
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    },
  };
}

function withActions(pulls: PullRequest[], actions: PullActions | null = fakeActions().actions) {
  return render(
    <ActionsContext.Provider value={actions ? { pulls: actions } : {}}>
      <PullList now={NOW} pulls={pulls} />
    </ActionsContext.Provider>,
  );
}

// Not the one that unfolds a pull request, which every one has.
const buttons = () =>
  screen
    .queryAllByRole("button")
    .filter((button) => !button.classList.contains("fold-toggle"))
    .map((button) => button.textContent);

// Left on its own, a button would take a free cell of the row's grid, such as the avatar's column, and lie on the states.
test("keeps Review changes with the other buttons, in the one group that wraps", () => {
  const files = () => Promise.resolve({ files: [], truncated: false });
  const { unmount } = render(
    <ActionsContext.Provider value={{ pulls: fakeActions().actions, files }}>
      <PullList now={NOW} pulls={[pull({ mergeState: "clean" })]} />
    </ActionsContext.Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Details of #1 in weather-station" }));
  const group = screen.getByRole("group", { name: "Actions for #1 in weather-station" });
  expect(
    within(group)
      .getAllByRole("button")
      .map((button) => button.textContent),
  ).toEqual(["Review changes", "Merge", "Auto-merge"]);
  unmount();

  // With files to read but nothing to do to the pull request, Review changes still has its place.
  render(
    <ActionsContext.Provider value={{ files }}>
      <PullList now={NOW} pulls={[pull()]} />
    </ActionsContext.Provider>,
  );
  const alone = screen.getByRole("group", { name: "Actions for #1 in weather-station" });
  expect(
    within(alone)
      .getAllByRole("button")
      .map((button) => button.textContent),
  ).toEqual(["Review changes"]);
});

// On a phone the stylesheet swaps the button for this link, so that the diff opens in the GitHub app.
test("offers Review changes as a link to GitHub's Files changed page too", () => {
  const files = () => Promise.resolve({ files: [], truncated: false });
  render(
    <ActionsContext.Provider value={{ files }}>
      <PullList now={NOW} pulls={[pull()]} />
    </ActionsContext.Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Details of #1 in weather-station" }));
  const group = screen.getByRole("group", { name: "Actions for #1 in weather-station" });
  const link = within(group).getByRole("link", { name: "Review changes" });
  expect(link.getAttribute("href")).toBe(`${pull().url}/files`);
  expect(link.classList.contains("review-on-github")).toBe(true);
  expect(within(group).getByRole("button", { name: "Review changes" }).classList.contains("review-here")).toBe(true);
});

test("offers no Review changes link when there are no files to read", () => {
  render(<PullList now={NOW} pulls={[pull({ mergeState: "clean" })]} />);
  unfold();
  expect(screen.queryByRole("link", { name: "Review changes" })).toBeNull();
});

test("has no buttons where nothing can be done", () => {
  render(<PullList now={NOW} pulls={[pull()]} />);
  expect(buttons()).toEqual([]);
  cleanup();
  withActions([pull()], null);
  expect(buttons()).toEqual([]);
});

test("offers what can be done now", () => {
  const cases: [Partial<PullRequest>, string[]][] = [
    [{ mergeState: "clean" }, ["Merge", "Auto-merge"]],
    [{ mergeState: "clean", autoMerge: true }, ["Merge", "Cancel auto-merge"]],
    [{ mergeState: "behind" }, ["Update branch", "Auto-merge"]],
    [{ mergeState: "blocked" }, ["Auto-merge"]],
    [{ mergeState: "conflicts" }, ["Auto-merge"]],
    // A draft can't be merged or have auto-merge turned on, but can be updated, and auto-merge turned off.
    [{ mergeState: "clean", draft: true }, []],
    [{ mergeState: "behind", draft: true }, ["Update branch"]],
    [{ mergeState: "blocked", draft: true, autoMerge: true }, ["Cancel auto-merge"]],
  ];
  for (const [fields, expected] of cases) {
    withActions([pull(fields)]);
    expect(buttons(), JSON.stringify(fields)).toEqual(expected);
    if (expected.length > 0) {
      expect(screen.getByRole("group").getAttribute("aria-label")).toBe("Actions for #1 in weather-station");
    }
    cleanup();
  }
});

test("offers no Auto-merge where the repository doesn't allow it, but still lets one that is on be cancelled", () => {
  const allowed = vi.fn((_pull: Pick<PullRequest, "repo">) => false);
  const actions = { ...fakeActions().actions, autoMergeAllowed: allowed };
  withActions([pull({ mergeState: "clean" })], actions);
  expect(buttons()).toEqual(["Merge"]);
  expect(allowed).toHaveBeenCalledWith(expect.objectContaining({ repo: pull().repo }));
  cleanup();
  withActions([pull({ mergeState: "blocked", autoMerge: true })], actions);
  expect(buttons()).toEqual(["Cancel auto-merge"]);
});

test("merging asks to confirm in place, and goes back to the plain button after a few seconds", () => {
  vi.useFakeTimers();
  try {
    const { actions } = fakeActions();
    withActions([pull()], actions);
    fireEvent.click(screen.getByRole("button", { name: "Merge" }));
    expect(buttons()).toEqual(["Confirm merge", "Cancel", "Auto-merge"]);
    expect(document.activeElement?.textContent).toBe("Confirm merge");
    expect(actions.merge).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(buttons()).toEqual(["Merge", "Auto-merge"]);

    fireEvent.click(screen.getByRole("button", { name: "Merge" }));
    act(() => {
      vi.advanceTimersByTime(CONFIRM_MS - 1);
    });
    expect(buttons()).toContain("Confirm merge");
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(buttons()).toEqual(["Merge", "Auto-merge"]);
    expect(actions.merge).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

test("a confirmed merge shows while it runs, and then that it merged", async () => {
  const { actions, finish } = fakeActions();
  const shown = pull({ number: 7 });
  withActions([shown], actions);
  fireEvent.click(screen.getByRole("button", { name: "Merge" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm merge" }));
  expect(actions.merge).toHaveBeenCalledExactlyOnceWith(shown);
  expect(buttons()).toEqual(["Merging…", "Auto-merge"]);
  for (const button of screen.getByRole("group").querySelectorAll("button")) {
    expect(button.disabled).toBe(true);
  }
  // A second click while it runs starts nothing.
  fireEvent.click(screen.getByRole("button", { name: "Auto-merge" }));
  expect(actions.setAutoMerge).not.toHaveBeenCalled();

  await finish();
  expect(screen.getByText("Merged")).toBeTruthy();
  expect(screen.queryByText("Ready to merge", { selector: ".chip" })).toBeNull();
  expect(buttons()).toEqual([]);
});

test("turning auto-merge on and off shows at once, until the pull request is read again", async () => {
  const { actions, finish } = fakeActions();
  const shown = pull();
  const { rerender } = withActions([shown], actions);
  fireEvent.click(screen.getByRole("button", { name: "Auto-merge" }));
  expect(actions.setAutoMerge).toHaveBeenCalledExactlyOnceWith(shown, true);
  expect(buttons()).toEqual(["Merge", "Turning on…"]);
  await finish({ merged: false });
  expect(screen.getByText("Auto-merge", { selector: ".badge" })).toBeTruthy();
  expect(buttons()).toEqual(["Merge", "Cancel auto-merge"]);

  fireEvent.click(screen.getByRole("button", { name: "Cancel auto-merge" }));
  expect(actions.setAutoMerge).toHaveBeenLastCalledWith(expect.objectContaining({ autoMerge: true }), false);
  expect(buttons()).toEqual(["Merge", "Turning off…"]);
  await finish({ merged: false });
  expect(screen.queryByText("Auto-merge", { selector: ".badge" })).toBeNull();

  // What GitHub says, once read again, is what shows.
  rerender(
    <ActionsContext.Provider value={{ pulls: actions }}>
      <PullList now={NOW} pulls={[pull({ autoMerge: true })]} />
    </ActionsContext.Provider>,
  );
  expect(screen.getByText("Auto-merge", { selector: ".badge" })).toBeTruthy();
});

test("auto-merge that merged at once, as nothing was required, shows that it merged", async () => {
  const { actions, finish } = fakeActions();
  withActions([pull({ mergeState: "blocked" })], actions);
  fireEvent.click(screen.getByRole("button", { name: "Auto-merge" }));
  await finish({ merged: true });
  expect(screen.getByText("Merged")).toBeTruthy();
  expect(buttons()).toEqual([]);
});

test("updating the branch shows until its head is the new commit", async () => {
  const { actions, finish } = fakeActions();
  const shown = pull({ mergeState: "behind", sha: "old" });
  const { rerender } = withActions([shown], actions);
  fireEvent.click(screen.getByRole("button", { name: "Update branch" }));
  expect(actions.updateBranch).toHaveBeenCalledExactlyOnceWith(shown);
  expect(buttons()).toEqual(["Updating…", "Auto-merge"]);
  await finish();
  expect(screen.getByText("Updating branch")).toBeTruthy();
  expect(screen.queryByText("Behind base")).toBeNull();
  expect(buttons()).toEqual(["Auto-merge"]);

  const again = (fields: Partial<PullRequest>) =>
    rerender(
      <ActionsContext.Provider value={{ pulls: actions }}>
        <PullList now={NOW} pulls={[pull({ mergeState: "behind", ...fields })]} />
      </ActionsContext.Provider>,
    );
  // Read again before GitHub got to it: still the old head.
  again({ sha: "old" });
  expect(screen.getByText("Updating branch")).toBeTruthy();
  again({ sha: "new", mergeState: "blocked" });
  expect(screen.queryByText("Updating branch")).toBeNull();
  expect(screen.getByText("Blocked")).toBeTruthy();
});

test("asking Renovate to rebase, with no page below to run it, shows on the card until its head is new", async () => {
  const { actions, finish } = fakeActions();
  const shown = pull({ author: "renovate[bot]", sha: "old" });
  const { rerender } = withActions([shown], actions);
  fireEvent.click(screen.getByRole("button", { name: "Rebase" }));
  expect(actions.requestRebase).toHaveBeenCalledExactlyOnceWith(shown);
  expect(buttons()).toEqual(["Merge", "Asking…", "Auto-merge"]);
  await finish();
  expect(screen.getByText("Rebase requested")).toBeTruthy();
  expect(buttons()).toEqual(["Merge", "Auto-merge"]);

  const again = (sha: string) =>
    rerender(
      <ActionsContext.Provider value={{ pulls: actions }}>
        <PullList now={NOW} pulls={[pull({ author: "renovate[bot]", sha })]} />
      </ActionsContext.Provider>,
    );
  again("old");
  expect(screen.getByText("Rebase requested")).toBeTruthy();
  again("rebased");
  expect(screen.queryByText("Rebase requested")).toBeNull();
  expect(buttons()).toEqual(["Merge", "Rebase", "Auto-merge"]);
});

test("an action that fails says why next to its buttons, until the next one starts", async () => {
  const { actions, finish } = fakeActions();
  withActions([pull()], actions);
  fireEvent.click(screen.getByRole("button", { name: "Auto-merge" }));
  await finish(undefined, new Error("GitHub refused: Pull request is in unstable status."));
  expect(screen.getByRole("alert").textContent).toBe("GitHub refused: Pull request is in unstable status.");
  expect(screen.getByRole("alert").closest(".pull-actions")).toBeTruthy();
  // Nothing changed, and it can be tried again.
  expect(screen.queryByText("Auto-merge", { selector: ".badge" })).toBeNull();
  const button = screen.getByRole("button", { name: "Auto-merge" }) as HTMLButtonElement;
  expect(button.disabled).toBe(false);

  fireEvent.click(button);
  expect(screen.queryByRole("alert")).toBeNull();
  await finish(undefined, "not an Error");
  expect(screen.getByRole("alert").textContent).toBe("That didn't work.");
});

test("folds a compact list's filters behind a button that says when one is on", () => {
  render(<PullList pulls={[pull(), pull({ number: 2, author: "hubot" })]} now={NOW} compact />);
  const toggle = screen.getByRole("button", { name: "Filters" });
  const controls = document.getElementById(toggle.getAttribute("aria-controls") ?? "");
  expect(controls?.classList.contains("open")).toBe(false);
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(controls?.classList.contains("open")).toBe(true);
  fireEvent.change(screen.getByRole("combobox", { name: /Author/ }), { target: { value: "hubot" } });
  expect(screen.getByRole("button", { name: "Filters · on" })).toBeTruthy();
});

const bottom = pull({ number: 1, head: "store", base: "main" });
const middle = pull({ number: 2, head: "screen", base: "store" });

function compactWithActions(pulls: PullRequest[]) {
  return render(
    <ActionsContext.Provider value={{ pulls: fakeActions().actions }}>
      <PullList now={NOW} pulls={pulls} compact />
    </ActionsContext.Provider>,
  );
}

test("draws a stack together, bottom first, with how many of it are ready", () => {
  compactWithActions([middle, pull({ number: 9, head: "other" }), bottom]);
  const stack = screen.getByRole("list", { name: /^Stack of 2/ });
  expect(
    within(stack)
      .getAllByRole("listitem")
      .map((item) => item.querySelector(".number")?.textContent),
  ).toEqual(["#1", "#2"]);
  expect(screen.getByText("into")).toBeTruthy();
  expect(screen.getByText("all ready")).toBeTruthy();
});

test("one stacked on another's branch waits for it: no Merge, and not ready to merge", () => {
  compactWithActions([bottom, middle]);
  // Merging it would only fold it into #1's branch; only #1 can be merged, or have auto-merge turned on.
  expect(screen.queryByRole("group", { name: "Actions for #2 in weather-station" })).toBeNull();
  expect(buttons()).toEqual(["Filters", "Save view", "Merge", "Auto-merge"]);
  expect(screen.getByText("After #1")).toBeTruthy();
  expect(columnOf(middle, { under: bottom, below: [bottom], position: 2, size: 2, into: "main", native: false })).toBe(
    "progress",
  );
});

test("in a GitHub stack, one whose stack under it is ready merges with it", () => {
  const stack = { number: 4, size: 2 };
  compactWithActions([
    { ...bottom, stack: { ...stack, position: 1 } },
    { ...middle, stack: { ...stack, position: 2 } },
  ]);
  const upper = screen.getByRole("group", { name: "Actions for #2 in weather-station" });
  const merge = within(upper).getByRole("button", { name: "Merge 2" });
  expect(merge.getAttribute("title")).toBe("Merges #1, #2, bottom first");
  expect(screen.queryByText("After #1")).toBeNull();
  cleanup();

  // Not while the one under it isn't ready.
  compactWithActions([
    { ...bottom, stack: { ...stack, position: 1 }, mergeState: "blocked" },
    { ...middle, stack: { ...stack, position: 2 } },
  ]);
  expect(screen.queryByRole("button", { name: /^Merge/ })).toBeNull();
  expect(screen.getByText("After #1")).toBeTruthy();
});

/** Actions with the screenshots part, answering `screenshots` from what `states` holds now. */
function screenshotActions(states: ScreenshotsState[], ended?: string) {
  return {
    ...fakeActions().actions,
    screenshots: vi.fn(async (_pull: PullRequest) => states[0] ?? "none"),
    acceptScreenshots: vi.fn(async (_pull: PullRequest) => {}),
    screenshotsEnded: vi.fn(async (_pull: PullRequest) => ended),
  } satisfies PullActions;
}
const failing = (fields: Partial<PullRequest> = {}) => pull({ checks: checks("passed", "failed"), ...fields });
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));

test("Accept screenshots is offered where the screenshots are new, and asks to confirm before acting", async () => {
  const actions = screenshotActions(["new"]);
  const shown = failing();
  withActions([shown], actions);
  const button = await screen.findByRole("button", { name: "Accept screenshots" });
  // Only looking has happened: nothing is accepted until the click is confirmed.
  expect(actions.screenshots).toHaveBeenCalledWith(shown);
  expect(actions.acceptScreenshots).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(buttons()).toContain("Confirm: commit new screenshots");
  expect(actions.acceptScreenshots).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirm: commit new screenshots" }));
  await settle();
  expect(actions.acceptScreenshots).toHaveBeenCalledExactlyOnceWith(shown);
});

test("GitHub is asked about screenshots only of a pull request with a failed check", async () => {
  const actions = screenshotActions(["new"]);
  withActions([pull({ checks: checks("passed", "running") }), pull({ number: 2 })], actions);
  await settle();
  expect(actions.screenshots).not.toHaveBeenCalled();
  expect(screen.queryByRole("button", { name: "Accept screenshots" })).toBeNull();
});

test("no button where there is nothing to accept", async () => {
  withActions([failing()], screenshotActions(["none"]));
  await settle();
  expect(screen.queryByRole("button", { name: "Accept screenshots" })).toBeNull();
});

test("a label that went on is shown as working, and it is said when it ended without a new commit", async () => {
  vi.useFakeTimers();
  try {
    const states: ScreenshotsState[] = ["new"];
    const actions = screenshotActions(states, "No screenshots accepted. Someone pushed meanwhile.");
    withActions([failing()], actions);
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    fireEvent.click(screen.getByRole("button", { name: "Accept screenshots" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm: commit new screenshots" }));
    states[0] = "accepting";
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    const working = screen.getByRole("button", { name: "Accepting…" }) as HTMLButtonElement;
    expect(working.disabled).toBe(true);
    expect(actions.screenshotsEnded).not.toHaveBeenCalled();
    // The workflow took the label off and pushed nothing.
    states[0] = "new";
    await act(async () => void (await vi.advanceTimersByTimeAsync(ACCEPTING_POLL_MS)));
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    expect(actions.screenshotsEnded).toHaveBeenCalledOnce();
    expect(screen.getByText("No screenshots accepted. Someone pushed meanwhile.")).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

test("a new head ends the working without a word, and asks again for it", async () => {
  vi.useFakeTimers();
  try {
    const states: ScreenshotsState[] = ["accepting"];
    const actions = screenshotActions(states);
    const view = withActions([failing({ sha: "old" })], actions);
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    expect(screen.getByRole("button", { name: "Accepting…" })).toBeTruthy();
    states[0] = "none";
    view.rerender(
      <ActionsContext.Provider value={{ pulls: actions }}>
        <PullList now={NOW} pulls={[failing({ sha: "new" })]} />
      </ActionsContext.Provider>,
    );
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    expect(screen.queryByRole("button", { name: "Accepting…" })).toBeNull();
    expect(actions.screenshotsEnded).not.toHaveBeenCalled();
    expect(actions.screenshots).toHaveBeenLastCalledWith(expect.objectContaining({ sha: "new" }));
  } finally {
    vi.useRealTimers();
  }
});

test("a refusal, such as new commits since the page read it, is said under the buttons", async () => {
  const actions = screenshotActions(["new"]);
  actions.acceptScreenshots.mockRejectedValue(new Error("New commits were pushed."));
  withActions([failing()], actions);
  fireEvent.click(await screen.findByRole("button", { name: "Accept screenshots" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm: commit new screenshots" }));
  await settle();
  expect(screen.getByRole("alert").textContent).toBe("New commits were pushed.");
  expect(screen.getByRole("button", { name: "Accept screenshots" })).toBeTruthy();
});

test("asks again when the run finishes after its screenshot job failed", async () => {
  const states: ScreenshotsState[] = ["none"];
  const actions = screenshotActions(states);
  const view = withActions([pull({ checks: checks("failed", "running") })], actions);
  await settle();
  states[0] = "new";
  view.rerender(
    <ActionsContext.Provider value={{ pulls: actions }}>
      <PullList now={NOW} pulls={[pull({ checks: checks("failed", "passed") })]} />
    </ActionsContext.Provider>,
  );
  await settle();
  expect(actions.screenshots).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("button", { name: "Accept screenshots" })).not.toBeNull();
});
