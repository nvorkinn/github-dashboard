// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/preact";
import { afterEach, expect, test, vi } from "vitest";
import type { DashboardState } from "../model.ts";
import { DashboardView, Freshness, useRefresh } from "./DashboardView.tsx";
import { HIDDEN_PROJECTS_KEY } from "./hooks.ts";
import { fakeDashboard, NOW, project, pull, ready, run } from "./testing.ts";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

test("says that it is loading", () => {
  render(<DashboardView state={{ status: "loading" }} now={NOW} refresh={() => {}} />);
  expect(screen.getByText("Loading your projects…")).toBeTruthy();
  expect(screen.queryByRole("heading")).toBeNull();
});

test("says why the read failed and offers another try", () => {
  const refresh = vi.fn();
  render(<DashboardView state={{ status: "failed", problem: "GitHub is down." }} now={NOW} refresh={refresh} />);
  expect(screen.getByRole("alert").textContent).toBe("GitHub is down.");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(refresh).toHaveBeenCalledOnce();
});

test("draws the workspace: the repositories, their pull requests and their runs", () => {
  render(
    <DashboardView
      state={ready({ pulls: [pull()], releases: [run()], projects: [project()] })}
      now={NOW}
      refresh={() => {}}
    />,
  );
  expect(screen.getByRole("heading", { level: 2, name: "Open pull requests 1" })).toBeTruthy();
  expect(screen.getByRole("heading", { level: 2, name: "Workflow activity 1" })).toBeTruthy();
  const repositories = screen.getByRole("navigation", { name: "Repositories" });
  expect(within(repositories).getByRole("button", { name: /^weather-station/ })).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("says what there is none of", () => {
  render(<DashboardView state={ready()} now={NOW} refresh={() => {}} />);
  expect(screen.getByText("No open pull requests")).toBeTruthy();
  expect(screen.getByText("Nothing running")).toBeTruthy();
  expect(screen.getByText("No repositories")).toBeTruthy();
});

test("keeps the data up under a problem", () => {
  render(
    <DashboardView
      state={ready({ pulls: [pull({ title: "Still here" })] }, { problem: "GitHub didn't answer." })}
      now={NOW}
      refresh={() => {}}
    />,
  );
  expect(screen.getByRole("alert").textContent).toBe("GitHub didn't answer.");
  expect(screen.getByText("Still here")).toBeTruthy();
});

test("without actions it only shows, and lets a project be hidden", () => {
  render(
    <DashboardView
      state={ready({ pulls: [pull()], releases: [run()], projects: [project()] })}
      now={NOW}
      refresh={() => {}}
    />,
  );
  expect(screen.queryByRole("button", { name: /^Merge/ })).toBeNull();
  expect(screen.getByRole("button", { name: "Details of #1 in weather-station" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Hide weather-station" })).toBeTruthy();
});

test("a hidden project takes its runs off the page and fades its pull requests, until it is shown again", () => {
  const ledger = "octocat/home-ledger";
  const state = ready({
    pulls: [pull({ title: "Stays" }), pull({ repo: ledger, number: 2, title: "Goes" })],
    releases: [run({ title: "v1.0.0" }), run({ repo: ledger, id: 2, title: "v9.9.9" })],
    projects: [project(), project({ repo: ledger, name: "home-ledger" })],
  });
  const view = render(<DashboardView state={state} now={NOW} refresh={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "Hide home-ledger" }));
  const faded = () => screen.getByRole("link", { name: "#2 Goes" }).closest("li")?.classList.contains("pull-bare");
  expect(faded()).toBe(true);
  expect(screen.queryByRole("link", { name: "v9.9.9" })).toBeNull();
  expect(screen.getByText("Stays").closest("li")?.classList.contains("pull-bare")).toBe(false);
  expect(screen.getByRole("heading", { level: 2, name: "Open pull requests 2" })).toBeTruthy();
  expect(screen.getByRole("heading", { level: 2, name: "Workflow activity 1" })).toBeTruthy();
  expect(JSON.parse(localStorage.getItem(HIDDEN_PROJECTS_KEY) ?? "")).toEqual([ledger]);

  // The browser remembers it for the next visit.
  view.unmount();
  render(<DashboardView state={state} now={NOW} refresh={() => {}} />);
  expect(faded()).toBe(true);

  fireEvent.click(screen.getByRole("button", { name: "Show home-ledger" }));
  expect(screen.getByText("Goes")).toBeTruthy();
  expect(screen.getByRole("link", { name: "v9.9.9" })).toBeTruthy();
  expect(JSON.parse(localStorage.getItem(HIDDEN_PROJECTS_KEY) ?? "")).toEqual([]);
});

test("a hidden project's pull requests are listed faded after the shown ones: number, title and a link", () => {
  const ledger = "octocat/home-ledger";
  localStorage.setItem(HIDDEN_PROJECTS_KEY, JSON.stringify([ledger, "octocat/quiet"]));
  const state = ready({
    pulls: [pull({ title: "Stays" }), pull({ repo: ledger, number: 2, title: "Still full" })],
    projects: [
      project(),
      // Read bare: those are shown, not the full ones still there from before it was hidden.
      project({
        repo: ledger,
        name: "home-ledger",
        barePulls: [{ number: 5, title: "Bare one", url: "https://github.com/octocat/home-ledger/pull/5" }],
      }),
      project({ repo: "octocat/quiet", name: "quiet", barePulls: [] }),
    ],
  });
  render(<DashboardView state={state} now={NOW} refresh={() => {}} />);
  const list = screen.getByRole("region", { name: /Open pull requests/ });
  const bare = within(list).getByRole("link", { name: "#5 Bare one" });
  expect(bare.getAttribute("href")).toBe("https://github.com/octocat/home-ledger/pull/5");
  const card = bare.closest("li") as HTMLElement;
  expect(card.classList.contains("pull-bare")).toBe(true);
  expect(within(card).getByText("hidden repository · details not loaded")).toBeTruthy();
  // After the full ones, with no checks or buttons of its own.
  const cards = within(list).getAllByRole("listitem");
  expect(cards.at(-1)).toBe(card);
  expect(within(card).queryByRole("button")).toBeNull();
  expect(within(list).queryByText("Still full")).toBeNull();
  expect(screen.getByRole("heading", { level: 2, name: "Open pull requests 2" })).toBeTruthy();
});

test("a project just hidden lists its full pull requests bare until they are read bare", () => {
  const ledger = "octocat/home-ledger";
  localStorage.setItem(HIDDEN_PROJECTS_KEY, JSON.stringify([ledger]));
  const state = ready({
    pulls: [pull({ repo: ledger, number: 2, title: "Still full" })],
    projects: [project(), project({ repo: ledger, name: "home-ledger" })],
  });
  render(<DashboardView state={state} now={NOW} refresh={() => {}} />);
  expect(screen.getByRole("link", { name: "#2 Still full" })).toBeTruthy();
});

test("a filter on the pull requests leaves out the hidden projects' ones, which it can't be matched against", () => {
  const ledger = "octocat/home-ledger";
  localStorage.setItem(HIDDEN_PROJECTS_KEY, JSON.stringify([ledger]));
  const state = ready({
    pulls: [pull({ title: "Stays" })],
    projects: [
      project(),
      project({
        repo: ledger,
        name: "home-ledger",
        barePulls: [{ number: 5, title: "Bare one", url: "https://github.com/octocat/home-ledger/pull/5" }],
      }),
    ],
  });
  render(<DashboardView state={state} now={NOW} refresh={() => {}} />);
  expect(screen.getByText("Bare one")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Author"), { target: { value: "monalisa" } });
  expect(screen.queryByText("Bare one")).toBeNull();
});

test("what is kept under the key but is no list of names hides nothing", () => {
  localStorage.setItem(HIDDEN_PROJECTS_KEY, "{not json");
  render(<DashboardView state={ready({ projects: [project()] })} now={NOW} refresh={() => {}} />);
  const repositories = screen.getByRole("navigation", { name: "Repositories" });
  expect(within(repositories).getByRole("button", { name: /^weather-station/ })).toBeTruthy();
});

function freshness(state: DashboardState, pending = false) {
  const refresh = vi.fn();
  render(<Freshness state={state} now={NOW} refresh={refresh} pending={pending} />);
  return refresh;
}

test("says how fresh the data is and refreshes on request", () => {
  const refresh = freshness(ready());
  expect(screen.getByText("12s ago")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  expect(refresh).toHaveBeenCalledOnce();
});

test("says whether changes arrive as they happen, and what happens while they don't", () => {
  freshness(ready());
  expect(screen.getByText("Live").title).toBe("Changes on GitHub show here as they happen.");
  expect(screen.queryByText("Reconnecting")).toBeNull();
  cleanup();

  freshness(ready({}, { live: false }));
  expect(screen.getByText("Reconnecting").title).toBe(
    "Not connected for live updates. Checking GitHub every minute meanwhile.",
  );
  expect(screen.queryByText("Live")).toBeNull();
  // Still says how old the data is.
  expect(screen.getByText("12s ago")).toBeTruthy();
  cleanup();

  // Nothing to say before there is anything to keep fresh.
  freshness({ status: "loading" });
  expect(screen.queryByText(/Live|Reconnecting/)).toBeNull();
});

test("shows a refresh under way, whoever started it", () => {
  freshness(ready({}, { refreshing: true }));
  expect((screen.getByRole("button", { name: "Refreshing…" }) as HTMLButtonElement).disabled).toBe(true);
  cleanup();
  freshness(ready(), true);
  expect((screen.getByRole("button", { name: "Refreshing…" }) as HTMLButtonElement).disabled).toBe(true);
});

test("can't refresh before the first read, but can after a failed one", () => {
  freshness({ status: "loading" });
  expect((screen.getByRole("button", { name: "Refresh" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByText(/updated/)).toBeNull();
  cleanup();
  freshness({ status: "failed", problem: "No." });
  expect((screen.getByRole("button", { name: "Refresh" }) as HTMLButtonElement).disabled).toBe(false);
});

test("a refresh is pending until the dashboard is done with it, also when it fails", async () => {
  const dashboard = fakeDashboard(ready());
  let fail = () => {};
  dashboard.refresh.mockImplementation(
    () =>
      new Promise<void>((_, reject) => {
        fail = () => reject(new Error("network"));
      }),
  );
  function Button() {
    const { refresh, pending } = useRefresh(dashboard);
    return (
      <button type="button" onClick={refresh}>
        {pending ? "pending" : "idle"}
      </button>
    );
  }
  render(<Button />);
  fireEvent.click(screen.getByRole("button", { name: "idle" }));
  expect(await screen.findByRole("button", { name: "pending" })).toBeTruthy();
  fail();
  expect(await screen.findByRole("button", { name: "idle" })).toBeTruthy();
});

test("opens every link in a new tab, so the dashboard stays open", () => {
  render(
    <DashboardView
      state={ready({ pulls: [pull()], releases: [run()], projects: [project()] })}
      now={NOW}
      refresh={() => {}}
    />,
  );
  const links = screen.getAllByRole("link");
  expect(links.length).toBeGreaterThan(1);
  for (const link of links) {
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  }
});
