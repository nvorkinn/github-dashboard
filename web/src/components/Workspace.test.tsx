// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/preact";
import { afterEach, expect, test, vi } from "vitest";
import { ActionsContext } from "./actions.tsx";
import { DashboardView } from "./DashboardView.tsx";
import { fakeRunActions, NOW, project, pull, ready, run } from "./testing.ts";

const other = "octocat/home-ledger";
const data = () =>
  ready({
    projects: [project(), project({ repo: other, name: "home-ledger" })],
    pulls: [pull({ title: "Weather change" }), pull({ repo: other, number: 2, title: "Ledger change" })],
    releases: [
      run({ state: "running", finishedAt: undefined, title: "Weather deploy" }),
      run({ repo: other, id: 2, title: "Ledger deploy" }),
    ],
  });

function dashboard(state = data(), refresh = vi.fn()) {
  return render(<DashboardView state={state} now={NOW} refresh={refresh} />);
}

function select(name: string | RegExp) {
  // The repository's own button, not its release controls, whose name also mentions it.
  const named = typeof name === "string" ? name : new RegExp(`^${name.source}`, name.flags);
  fireEvent.click(
    within(screen.getByRole("navigation", { name: "Repositories" })).getByRole("button", { name: named }),
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

test("scopes both lists to the repository and returns to overview", () => {
  dashboard();
  expect(screen.getByText("Weather change")).toBeTruthy();
  expect(screen.getByText("Ledger change")).toBeTruthy();
  select(/weather-station/);
  expect(screen.queryByText("Ledger change")).toBeNull();
  expect(screen.queryByText("Ledger deploy")).toBeNull();
  expect(screen.getByText("Weather change")).toBeTruthy();
  expect(screen.getByText("Weather deploy")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "weather-station" })).toBeTruthy();
  fireEvent.click(
    within(screen.getByRole("complementary", { name: "Repository navigation" })).getByRole("button", {
      name: /Overview/,
    }),
  );
  expect(screen.getByText("Ledger change")).toBeTruthy();
});

test("searches repository owners and names without changing the selected workspace", () => {
  dashboard();
  select(/weather-station/);
  fireEvent.input(screen.getByRole("searchbox"), { target: { value: "HOME-ledger" } });
  const nav = screen.getByRole("navigation", { name: "Repositories" });
  expect(within(nav).queryByRole("button", { name: /weather-station/ })).toBeNull();
  expect(within(nav).getByRole("button", { name: /^home-ledger/ })).toBeTruthy();
  expect(screen.getByText("Weather change")).toBeTruthy();
  fireEvent.input(screen.getByRole("searchbox"), { target: { value: "missing" } });
  expect(screen.getByText("No matching repositories")).toBeTruthy();
});

test("hides the selected repository, returns to overview, and refreshes when showing it again", () => {
  const refresh = vi.fn();
  dashboard(data(), refresh);
  select(/weather-station/);
  fireEvent.click(screen.getByRole("button", { name: "Hide weather-station" }));
  expectOverview();
  const shownPulls = screen.getByRole("region", { name: /Open pull requests/ });
  // Still listed, but faded, as only its number and title are read now.
  expect(within(shownPulls).getByText("Weather change").closest("li")?.classList.contains("pull-bare")).toBe(true);
  expect(screen.queryByText("Weather deploy")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show weather-station" }));
  expect(refresh).toHaveBeenCalledOnce();
  expect(screen.getByText("Weather change")).toBeTruthy();
});

test("releases the selected project from its header", async () => {
  const actions = fakeRunActions();
  render(
    <ActionsContext.Provider value={{ runs: actions }}>
      <DashboardView state={data()} now={NOW} refresh={() => {}} />
    </ActionsContext.Provider>,
  );
  select(/weather-station/);
  const header = screen.getByRole("link", { name: "Open on GitHub" }).parentElement;
  expect(header).toBeTruthy();
  fireEvent.click(within(header as HTMLElement).getByRole("button", { name: /Release .*weather-station/ }));
  await waitFor(() => expect(actions.release).toHaveBeenCalledWith(project(), "v1.3.0"));
});

test("shows honest job inspection and log links, and who an approval waits for", () => {
  dashboard(
    ready({
      projects: [project()],
      releases: [
        run({
          state: "waiting",
          finishedAt: undefined,
          jobs: [
            {
              id: 1,
              name: "Deploy",
              state: "waiting",
              url: "https://github.com/octocat/weather-station/actions/runs/1/job/1",
              startedAt: undefined,
              finishedAt: undefined,
            },
          ],
          approvals: [{ environment: "production", environmentId: 1, canApprove: false }],
        }),
      ],
    }),
  );
  expect(screen.getByText("Job details & logs")).toBeTruthy();
  expect(screen.getByRole("link", { name: "Logs on GitHub for Deploy" }).getAttribute("target")).toBe("_blank");
  expect(screen.getByText("production waits for its required reviewers")).toBeTruthy();
});

test("shows no page header or summary cards on the overview", () => {
  dashboard();
  expect(screen.queryByRole("region", { name: "Dashboard summary" })).toBeNull();
  expect(screen.queryByRole("heading", { name: "Overview" })).toBeNull();
  expect(screen.queryByText("Operational status across every visible repository.")).toBeNull();
  select(/weather-station/);
  expect(screen.getByRole("heading", { name: "weather-station" })).toBeTruthy();
  expect(screen.queryByRole("region", { name: "Dashboard summary" })).toBeNull();
});

test("shows every workflow on the overview, with no other sections to switch to", () => {
  const titles = ["First", "Second", "Third", "Fourth", "Fifth"];
  dashboard(
    ready({
      projects: [project()],
      releases: titles.map((title, index) =>
        run({ id: index + 1, title: `${title} deploy`, state: "running", finishedAt: undefined }),
      ),
    }),
  );
  expect(screen.getAllByText(/^(First|Second|Third|Fourth|Fifth) deploy$/)).toHaveLength(5);
  expect(screen.queryByRole("button", { name: /^View all/ })).toBeNull();
  expect(screen.queryByRole("navigation", { name: "Workspace sections" })).toBeNull();
  for (const gone of ["Pull requests", "Workflows", "Releases", "Needs attention"]) {
    expect(screen.queryByRole("button", { name: gone })).toBeNull();
  }
  // A repository on its own has no Settings without the means to change them, so still nothing to switch to.
  select(/weather-station/);
  expect(screen.queryByRole("navigation", { name: "Workspace sections" })).toBeNull();
});

test("keeps release control in the sidebar, not on the overview", async () => {
  const shipped = {
    tag: "v1.2.0",
    url: "https://github.com/octocat/weather-station/releases/v1.2.0",
    publishedAt: "2026-01-01T00:00:00Z",
  };
  const actions = fakeRunActions();
  render(
    <ActionsContext.Provider value={{ runs: actions }}>
      <DashboardView
        state={ready({
          projects: [
            project({ latestRelease: shipped, unreleased: { commits: 4, pulls: 2 } }),
            project({ repo: other, name: "home-ledger", latestRelease: shipped, unreleased: { commits: 0, pulls: 0 } }),
          ],
        })}
        now={NOW}
        refresh={() => {}}
      />
    </ActionsContext.Provider>,
  );
  expect(screen.queryByText("RELEASE CONTROL")).toBeNull();
  const nav = screen.getByRole("navigation", { name: "Repositories" });
  expect(within(nav).getByRole("button", { name: "Release controls for home-ledger, up to date" })).toBeTruthy();
  const toggle = within(nav).getByRole("button", { name: "Release controls for weather-station, 2 unreleased" });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  const drawer = screen.getByRole("region", { name: "Release controls for weather-station" });
  expect(drawer.textContent).toContain("2 pull requests on main since");
  fireEvent.click(within(drawer).getByRole("button", { name: /Release .*weather-station/ }));
  await waitFor(() => expect(actions.release).toHaveBeenCalledOnce());
  // Once the release has started the drawer folds away by itself; the run shows on the page instead.
  await waitFor(() =>
    expect(screen.queryByRole("region", { name: "Release controls for weather-station" })).toBeNull(),
  );
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  // Still the overview: release control doesn't change what is selected.
  expectOverview();
  fireEvent.click(toggle);
  expect(screen.getByRole("region", { name: "Release controls for weather-station" })).toBeTruthy();
});

test("shows the newest beta not promoted yet beside the latest release: in the sidebar, its drawer and its header", () => {
  const shipped = {
    tag: "v2.113.0",
    url: "https://github.com/octocat/weather-station/releases/v2.113.0",
    publishedAt: "2026-01-01T00:00:00Z",
  };
  const beta = {
    tag: "v2.114.0-beta",
    url: "https://github.com/octocat/weather-station/releases/v2.114.0-beta",
    publishedAt: "2026-01-02T00:00:00Z",
  };
  render(
    <ActionsContext.Provider value={{ runs: fakeRunActions() }}>
      <DashboardView
        state={ready({
          projects: [
            project({ latestRelease: shipped, latestBeta: beta, unreleased: { commits: 0, pulls: 0 } }),
            project({ repo: other, name: "home-ledger", latestRelease: shipped, unreleased: { commits: 0, pulls: 0 } }),
          ],
        })}
        now={NOW}
        refresh={() => {}}
      />
    </ActionsContext.Provider>,
  );
  const nav = screen.getByRole("navigation", { name: "Repositories" });
  const tags = [...nav.querySelectorAll(".workspace-repo-tag")].map((tag) => tag.textContent);
  // Each project's release, and the one beta after weather-station's.
  expect(tags.toSorted()).toEqual(["v2.113.0", "v2.113.0", "v2.114.0-beta"]);
  expect(nav.querySelector(".workspace-repo-beta")?.closest(".workspace-repo-release")?.textContent).toContain(
    "v2.113.0",
  );

  fireEvent.click(within(nav).getByRole("button", { name: "Release controls for weather-station, up to date" }));
  const drawer = screen.getByRole("region", { name: "Release controls for weather-station" });
  expect(drawer.textContent).toContain("Beta v2.114.0-beta is out, not promoted yet.");
  expect(within(drawer).getByRole("link", { name: "v2.114.0-beta" }).getAttribute("href")).toBe(beta.url);

  select(/weather-station/);
  expect(screen.getByTitle("Newest beta, not promoted yet: v2.114.0-beta").textContent).toBe("v2.114.0-beta");
});

test("handles no repositories and a removed selection without leaking stale context", () => {
  const view = dashboard();
  select(/weather-station/);
  view.rerender(<DashboardView state={ready()} now={NOW} refresh={() => {}} />);
  expectOverview();
  expect(screen.getByText("No open pull requests")).toBeTruthy();
  expect(screen.getByText("Nothing running")).toBeTruthy();
  expect(screen.getByText("No repositories")).toBeTruthy();
});

test("folds the repository sidebar to a rail and remembers it across reloads", () => {
  dashboard();
  const sidebar = screen.getByRole("complementary", { name: "Repository navigation" });
  const toggle = within(sidebar).getByRole("button", { name: "Collapse sidebar" });
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(toggle);
  expect(sidebar.closest(".workspace")?.classList.contains("sidebar-collapsed")).toBe(true);
  expect(localStorage.getItem("github-dashboard:sidebar")).toBe("collapsed");
  // Repositories keep their names for screen readers and a tooltip, and still select.
  const repo = within(screen.getByRole("navigation", { name: "Repositories" })).getByRole("button", {
    name: /^home-ledger/,
  });
  expect(repo.getAttribute("title")).toBe("home-ledger");
  expect(repo.textContent).toContain("HL");

  cleanup();
  dashboard();
  const reloaded = screen.getByRole("button", { name: "Expand sidebar" });
  expect(reloaded.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(reloaded);
  expect(localStorage.getItem("github-dashboard:sidebar")).toBeNull();
  expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBeTruthy();
});

function expectOverview() {
  const sidebar = screen.getByRole("complementary", { name: "Repository navigation" });
  expect(
    within(sidebar)
      .getByRole("button", { name: /Overview/ })
      .getAttribute("aria-current"),
  ).toBe("page");
}

test("opens the repository drawer from the tab bar, and closes it on choosing a repository or Escape", () => {
  dashboard();
  const opener = screen.getByRole("button", { name: "Repositories: all" });
  expect(opener.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(opener);
  expect(opener.getAttribute("aria-expanded")).toBe("true");
  expect(document.querySelector(".workspace.sidebar-drawer-open")).not.toBeNull();
  select(/home-ledger/);
  expect(document.querySelector(".workspace.sidebar-drawer-open")).toBeNull();
  const scoped = screen.getByRole("button", { name: "Repositories: home-ledger" });
  expect(document.activeElement).toBe(scoped);
  fireEvent.click(scoped);
  fireEvent.keyDown(screen.getByRole("complementary", { name: "Repository navigation" }), { key: "Escape" });
  expect(scoped.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(scoped);
  fireEvent.click(screen.getByRole("button", { name: "Close repositories" }));
  expect(scoped.getAttribute("aria-expanded")).toBe("false");
});
