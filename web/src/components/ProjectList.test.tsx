// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/preact";
import { afterEach, expect, test } from "vitest";
import type { Project } from "../model.ts";
import { ProjectActions } from "./ProjectList.tsx";
import { before, fakeRunActions, project } from "./testing.ts";
import { Unreleased } from "./Unreleased.tsx";

afterEach(cleanup);

function withActions(projects: Project[], actions = fakeRunActions()) {
  render(
    <ul>
      {projects.map((one) => (
        <li key={one.repo}>
          <ProjectActions project={one} actions={actions} />
        </li>
      ))}
    </ul>,
  );
  return actions;
}

const released = (tag: string) => ({
  tag,
  url: `https://github.com/octocat/weather-station/releases/tag/${tag}`,
  publishedAt: before(86_400_000),
});

test("Release works out the tag and releases it at once, without asking", async () => {
  const one = project({ latestRelease: released("v1.2.3") });
  const actions = withActions([one]);
  fireEvent.click(screen.getByRole("button", { name: "Release octocat/weather-station" }));
  expect(actions.nextRelease).toHaveBeenCalledWith(one);
  await waitFor(() => expect(actions.release).toHaveBeenCalledWith(one, "v1.3.0"));
  expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
  expect((await screen.findByRole("status")).textContent).toBe("Released octocat/weather-station as v1.3.0.");
});

test("Release says why it can't, next to the button", async () => {
  const actions = fakeRunActions();
  actions.nextRelease.mockRejectedValueOnce(
    new Error("Tag v1.3.0 already exists. Resolve it on GitHub before releasing."),
  );
  withActions([project()], actions);
  fireEvent.click(screen.getByRole("button", { name: "Release octocat/weather-station" }));
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Tag v1.3.0 already exists. Resolve it on GitHub before releasing.",
  );
  expect(actions.release).not.toHaveBeenCalled();
});

test("Promote is offered for the latest release of a project with a Promote workflow, and asks first", async () => {
  const promotable = project({ promoteWorkflow: 31, latestRelease: released("v1.2.3") });
  const actions = withActions([
    promotable,
    project({ repo: "octocat/a", name: "a", promoteWorkflow: undefined, latestRelease: released("v2.0.0") }),
    project({ repo: "octocat/b", name: "b", promoteWorkflow: 32, latestRelease: undefined }),
    project({ repo: "octocat/c", name: "c", promoteWorkflow: 33, latestRelease: released("v2.0.0-rc.1") }),
  ]);
  expect(screen.getAllByRole("button", { name: /^Promote/ }).map((button) => button.textContent)).toEqual([
    "Promote v1.2.3",
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Promote octocat/weather-station v1.2.3 to production" }));
  expect(screen.getByText("Promote octocat/weather-station v1.2.3 to production?")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  expect(actions.promote).toHaveBeenCalledWith(promotable, "v1.2.3");
  expect((await screen.findByRole("status")).textContent).toBe(
    "Promotion of octocat/weather-station v1.2.3 to production started.",
  );
});

test("a project that releases betas has Create beta and Promote to prod, which asks naming the beta", async () => {
  const betas = project({ promoteWorkflow: 31, betaReleases: true, latestRelease: released("v1.2.0") });
  const actions = withActions([betas]);
  expect(screen.queryByRole("button", { name: /^Release octocat/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Create a beta release of octocat/weather-station" }));
  await waitFor(() => expect(actions.release).toHaveBeenCalledWith(betas, "v1.3.0"));
  fireEvent.click(screen.getByRole("button", { name: "Promote octocat/weather-station's latest beta to production" }));
  expect(await screen.findByText("Promote octocat/weather-station v1.3.0-beta to production as v1.3.0?")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
  expect(actions.promote).toHaveBeenCalledWith(betas, "v1.3.0-beta");
});

test("a project shows how many pull requests wait for a release, linking to the comparison, or that it is up to date", () => {
  const projects = [
    project({
      repo: "octocat/a",
      name: "a",
      latestRelease: released("v1.2.3"),
      unreleased: { commits: 7, pulls: 3 },
    }),
    project({
      repo: "octocat/b",
      name: "b",
      latestRelease: released("v2.0.0"),
      unreleased: { commits: 0, pulls: 0 },
    }),
    project({ repo: "octocat/c", name: "c", latestRelease: undefined, unreleased: undefined }),
  ];
  render(
    <ul>
      {projects.map((one) => (
        <li key={one.repo}>
          <Unreleased project={one} />
        </li>
      ))}
    </ul>,
  );
  const [a, b, c] = screen.getAllByRole("listitem");
  const link = within(a as HTMLElement).getByRole("link", { name: "3 unreleased" });
  expect(link.getAttribute("href")).toBe("https://github.com/octocat/weather-station/compare/v1.2.3...main");
  expect(link.getAttribute("title")).toBe(
    "3 pull requests (7 commits) merged into main since v1.2.3, waiting for a release. Compare on GitHub.",
  );
  expect(within(b as HTMLElement).getByText("up to date")).toBeTruthy();
  expect(within(b as HTMLElement).queryByText(/unreleased/)).toBeNull();
  expect(within(c as HTMLElement).queryByText(/unreleased|up to date/)).toBeNull();
});

test.each([
  ["came in without a pull request", 0],
  ["are too many to tell their pull requests", undefined],
])("a project counts its unreleased commits when they %s", (_, pulls) => {
  render(<Unreleased project={project({ latestRelease: released("v1.2.3"), unreleased: { commits: 1, pulls } })} />);
  const link = screen.getByRole("link", { name: "1 commit unreleased" });
  expect(link.getAttribute("title")).toBe("1 commit on main since v1.2.3, waiting for a release. Compare on GitHub.");
});
