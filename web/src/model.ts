/**
 * What the dashboard shows, as plain data. The GitHub side (web/src/github/) fills it from api.github.com, the demo
 * fills it from sample data, and the components (web/src/components/) only draw it. Nothing here knows about HTTP.
 *
 * Times are ISO strings as GitHub gives them. Addresses ending in `Url` open the thing on github.com.
 */
import type { MergeState } from "../../shared/pulls.ts";
import type { Approval, CheckState, Job, ReleaseRun } from "../../shared/runs.ts";

export type { Approval, CheckState, Job, JobGraph, JobNode, ReleaseRun } from "../../shared/runs.ts";

/** One check on a pull request's head commit: a check run, or an older commit status. */
export type Check = {
  name: string;
  state: CheckState;
  url: string | undefined;
  /**
   * What GitHub groups it under: its workflow for a GitHub Actions job, else the app that ran it. Only the review asks
   * GitHub for it, as it opens; the dashboard's own read leaves it unset, as it is for a commit status.
   */
  workflow?: string | undefined;
};

export type PullRequest = {
  /** `owner/name`. */
  repo: string;
  number: number;
  title: string;
  url: string;
  author: string;
  authorAvatarUrl: string | undefined;
  draft: boolean;
  /** The branch it comes from and the one it goes into. */
  head: string;
  base: string;
  sha: string;
  createdAt: string;
  updatedAt: string;
  /**
   * Whether GitHub would merge it now: `clean` yes, `blocked` a rule or required check stands in the way,
   * `conflicts` it conflicts with its base, `behind` its base moved and the rules want it updated, `unknown` GitHub
   * is still working it out.
   */
  mergeState: MergeState;
  autoMerge: boolean;
  checks: Check[];
  /** GitHub's global id for it, which its GraphQL API (auto-merge) asks for. */
  nodeId: string;
  /** How many commits it has, when GitHub said. */
  commits?: number | undefined;
  /** How many lines it adds and removes in all, when GitHub said. */
  additions?: number | undefined;
  deletions?: number | undefined;
  /**
   * Its place in a GitHub stack of pull requests, when it is in one: `position` 1 is the one into the stack's base
   * branch, 2 the one on top of it, and so on. Merging one merges every open one under it as well.
   */
  stack?: PullStackEntry | undefined;
  /** True when its branch is in another repository (a fork), whose branches the page can't delete. */
  fromFork?: boolean | undefined;
};

/** Where a pull request sits in a GitHub stack: the stack's number in its repository, its size, and the place. */
export type PullStackEntry = { number: number; size: number; position: number };

export type Unreleased = {
  /** How many commits the default branch is ahead of the release. */
  commits: number;
  /**
   * How many pull requests merged into the default branch those commits came in with. Undefined when there are too
   * many commits to tell.
   */
  pulls: number | undefined;
};

/** A published release: its tag, its page and when it came out. */
export type Release = { tag: string; url: string; publishedAt: string };

export type Project = {
  /** `owner/name`. */
  repo: string;
  /** Just the name. */
  name: string;
  url: string;
  private: boolean;
  pushedAt: string | undefined;
  /** The newest published release, if there is one. */
  latestRelease: Release | undefined;
  /**
   * The newest beta release (v1.2.3-beta, v1.2.3-beta.2) not promoted yet: no stable release of its version is out.
   * Undefined when there is none, as in a project that doesn't release betas.
   */
  latestBeta: Release | undefined;
  /** The branch releases are made from, such as `main`, when known. */
  defaultBranch: string | undefined;
  /**
   * What the default branch has that the latest release hasn't: changes waiting to go out. Undefined without a
   * release, or when it couldn't be told.
   */
  unreleased: Unreleased | undefined;
  /** How the page merges its pull requests: the first way the repository allows, a merge commit first. */
  mergeMethod: MergeMethod;
  /** Whether the repository allows auto-merge. True when its settings couldn't be read: GitHub then says. */
  autoMergeAllowed: boolean;
  /** The id of its active Promote workflow (`PROMOTE_WORKFLOW`), when it has one. */
  promoteWorkflow: number | undefined;
  /**
   * Whether it releases betas first: its Promote workflow takes a beta release (`BETA_INPUT`). Then Release becomes
   * Create beta, which tags the next version with `-beta`, and Promote to prod makes the stable release of a beta.
   */
  betaReleases: boolean;
  /**
   * Of a hidden project only: its open pull requests, bare (number, title, link), newest first. Read with the list of
   * projects, so they are only as fresh as the last read of everything. Undefined while not read yet.
   */
  barePulls?: BarePull[] | undefined;
};

/** A pull request of a hidden project: no more than names it and leads to it on GitHub. */
export type BarePull = Pick<PullRequest, "number" | "title" | "url">;

/** The ways GitHub merges a pull request. */
export type MergeMethod = "merge" | "squash" | "rebase";

/** Everything on the page at one moment. The lists are complete: something missing from them is gone. */
export type DashboardData = {
  projects: Project[];
  /** Every open pull request of every project. */
  pulls: PullRequest[];
  /** Per project and release workflow: the runs still going, and the last one that finished. */
  releases: ReleaseRun[];
};

/**
 * `loading`: nothing read yet. `ready`: `data` is what was last read; `refreshing` while a newer read is under way,
 * and `problem` says, in words for the user, why the last read failed (the older data stays up). `live` while
 * changes arrive as they happen; otherwise the data is only as fresh as the last read, and is read again every minute.
 */
export type DashboardState =
  | { status: "loading" }
  | {
      status: "ready";
      data: DashboardData;
      readAt: number;
      refreshing: boolean;
      problem: string | undefined;
      live: boolean;
    }
  | { status: "failed"; problem: string };

/**
 * The kinds of thing that need attention, as the relay names them: a pull request merged, changes requested on one,
 * checks failed on one, a release run finished, a release run waiting for approval.
 */
export const NOTICE_TYPES = ["merged", "changes", "checks", "release", "waiting"] as const;
export type NoticeType = (typeof NOTICE_TYPES)[number];

/**
 * Something that needs attention, as the relay tells the open pages for their desktop notifications: the same things
 * it sends to Telegram while no page is open.
 */
export type Notice = {
  type: NoticeType;
  /** What makes another notice a repeat of this one: GitHub delivering again, another check failing on a commit. */
  key: string;
  /** `owner/name`. */
  repo: string;
  /** One line, such as `Merged owner/name#7: its title`. */
  headline: string;
  /** The thing on github.com. */
  url: string;
};

/** Where the page gets its data. `web/src/github/` makes the real one; tests and the demo can make their own. */
export type Dashboard = {
  state(): DashboardState;
  /** Calls `listener` on every change of state; returns how to stop. */
  subscribe(listener: () => void): () => void;
  /** Reads everything now, and from then on keeps it fresh. Call once the user is signed in. */
  start(): void;
  /** Reads everything again now. */
  refresh(): Promise<void>;
  /** Stops keeping it fresh and forgets what was read, such as on sign-out. */
  stop(): void;
  /**
   * Says that something changed, as an event from the relay would, so that it is read again: such as after the page
   * itself merged a pull request. `kind` is a webhook's name and the rest says where, as in the relay's events.
   */
  changed(change: { kind: string; repo?: string; pull?: number; sha?: string; run?: number; path?: string }): void;
  /** Calls `listener` with each notice that arrives while started; returns how to stop. Left out, none ever do. */
  onNotice?(listener: (notice: Notice) => void): () => void;
};

/**
 * What the page can do to an open pull request. Each one resolves once GitHub took it, and rejects with an `Error`
 * whose message says why not, in words for the user. On success the dashboard reads the pull request again.
 */
export type PullActions = {
  /**
   * Turns auto-merge on or off. GitHub won't wait when the base branch requires nothing; turning it on then merges at
   * once if every check passed, and `merged` says so.
   */
  setAutoMerge(pull: PullRequest, enabled: boolean): Promise<{ merged: boolean }>;
  /** Merges it now, but only the commit the page showed as its head, whose checks were seen. */
  merge(pull: PullRequest): Promise<void>;
  /** Brings its base's new commits into its branch, if its head is still the one the page showed. */
  updateBranch(pull: PullRequest): Promise<void>;
  /**
   * Asks Renovate to rebase one of its pull requests, by putting the "rebase" label on it. Renovate rebases or
   * recreates it itself, a little later, pushes it as a new head and takes the label off again.
   */
  requestRebase(pull: PullRequest): Promise<void>;
  /**
   * Closes it without merging. With `deleteBranch`, its branch is then deleted as well, as `gh pr close
   * --delete-branch` does (GitHub has no single call for both), unless it is a fork's, the repository's default
   * branch or the base of another open pull request. Says why the branch was kept, when it was asked to go and wasn't.
   */
  close?(pull: PullRequest, deleteBranch: boolean): Promise<{ kept?: string | undefined }>;
  /**
   * Whether it has new screenshots to accept: `new` when its repository has the accept-screenshots workflow and CI's
   * latest finished run for its head uploaded new ones, `accepting` while the workflow is at it, else `none`. It asks
   * GitHub a few times, so only ask of a pull request with a failed check.
   */
  screenshots?(pull: PullRequest): Promise<ScreenshotsState>;
  /**
   * Accepts the new screenshots, by putting the `accept-screenshots` label on it: the workflow commits them to its
   * branch and takes the label off again. Refuses, after reading it again, if its head isn't the one the page showed.
   */
  acceptScreenshots?(pull: PullRequest): Promise<void>;
  /** Once the label is off: why nothing was accepted, or undefined when the branch got its new commit. */
  screenshotsEnded?(pull: PullRequest): Promise<string | undefined>;
  /** Whether a pull request that is no longer open was merged, rather than closed. */
  merged?(pull: Pick<PullRequest, "repo" | "number">): Promise<boolean>;
  /**
   * Whether its repository allows auto-merge, as read with the project. Left out, or when the project isn't read,
   * it counts as allowed: GitHub then says.
   */
  autoMergeAllowed?(pull: Pick<PullRequest, "repo">): boolean;
};

/** What a pull request's screenshots allow: nothing, accepting the new ones, or the workflow doing so right now. */
export type ScreenshotsState = "none" | "new" | "accepting";

/** Renovate's logins: GitHub's REST API and the page call it `renovate[bot]`, GraphQL plain `renovate`. */
const RENOVATE = new Set(["renovate[bot]", "renovate"]);

/**
 * Whether Renovate opened it, and so rebases it when it is labelled "rebase": by its login, or, for a Renovate that
 * runs as an app of its own, by the `renovate/` branch Renovate works on.
 */
export function isRenovate(pull: Pick<PullRequest, "author" | "head">): boolean {
  return RENOVATE.has(pull.author) || pull.head.startsWith("renovate/");
}

/** One file a pull request changes. `status` is GitHub's word: added, modified, removed, renamed and the like. */
export type ChangedFile = {
  patch?: string;
  path: string;
  /** Where a renamed or copied file was before. */
  previousPath: string | undefined;
  status: string;
  additions: number;
  deletions: number;
};

/** The files a pull request changes, as far as they were read. */
export type PullFiles = {
  files: ChangedFile[];
  /** Whether it changes more than `files` holds. */
  truncated: boolean;
};

/** Reads the files a pull request changes, rejecting with an `Error` if GitHub wouldn't say. */
export type ReadFiles = (pull: PullRequest) => Promise<PullFiles>;

/** A changed file as it was before the pull request, or as the pull request leaves it. */
export type FileSide = "before" | "after";

/** One side of a changed image: a `data:` address an `<img>` may show, and how many bytes the file has. */
export type FileImage = { url: string; bytes: number };

/** Reads one side of a changed image, rejecting with an `Error` if GitHub wouldn't give it or it is too large. */
export type ReadImage = (pull: PullRequest, file: ChangedFile, side: FileSide) => Promise<FileImage>;

/** A pull request's checks in one word: the worst that is true of them. `none` when it has no checks. */
export function summarize(checks: Check[]): "none" | "failed" | "waiting" | "running" | "passed" {
  if (checks.length === 0) {
    return "none";
  }
  const states = new Set(checks.map((check) => check.state));
  if (states.has("failed") || states.has("cancelled")) {
    return "failed";
  }
  if (states.has("waiting")) {
    return "waiting";
  }
  if (states.has("running") || states.has("queued")) {
    return "running";
  }
  return "passed";
}

/**
 * What the page can do to release runs and projects. Each one checks again on GitHub that it still applies, and
 * fails with an `Error` whose message says why in words for the user. On success the dashboard reads again what
 * changed. The real ones are in web/src/github/run_actions.ts; the demo has its own.
 */
export type RunActions = {
  /** Approves or rejects one environment a waiting run needs. */
  review(run: ReleaseRun, approval: Approval, verdict: "approved" | "rejected"): Promise<void>;
  /** Re-runs a finished run's failed and cancelled jobs, with the jobs that need them. */
  rerunFailed(run: ReleaseRun): Promise<void>;
  /** Re-runs one failed or cancelled job of a finished run, with the jobs that need it. */
  rerunJob(run: ReleaseRun, job: Job): Promise<void>;
  /** The tag the project's next release would get, once it is known that no such tag exists yet. */
  nextRelease(project: Project): Promise<string>;
  /** Publishes a release of the default branch with this tag and the notes GitHub writes for it. */
  release(project: Project, tag: string): Promise<void>;
  /** The beta release Promote to prod would make stable: the newest one, if it isn't stable already. */
  nextPromotion(project: Project): Promise<string>;
  /** Starts the project's Promote workflow for this release tag (a beta, for a project that releases betas). */
  promote(project: Project, tag: string): Promise<void>;
};

/** A release tag that Promote takes: a plain version with its `v`, such as v1.2.3. */
export const RELEASE_TAG = /^v\d+\.\d+\.\d+$/;

/** A beta release tag that a beta project's Promote takes: v1.2.3-beta, or v1.2.3-beta.2 for a second beta. */
export const BETA_TAG = /^v(\d+)\.(\d+)\.(\d+)-beta(?:\.(\d+))?$/;

/** How many of a repository's newest releases are looked through for its newest beta (`Project.latestBeta`). */
export const RECENT_RELEASES = 10;

/** The release the project's Promote button offers: its latest, if it has a Promote workflow and such a tag. */
export function promoteTag(project: Project): string | undefined {
  const tag = project.latestRelease?.tag;
  return project.promoteWorkflow !== undefined && !project.betaReleases && tag !== undefined && RELEASE_TAG.test(tag)
    ? tag
    : undefined;
}

/** GitHub's comparison of the latest release with the default branch: the changes that would go out next. */
export function unreleasedUrl(project: Project): string | undefined {
  const tag = project.latestRelease?.tag;
  const branch = project.defaultBranch;
  return tag === undefined || branch === undefined
    ? undefined
    : `${project.url}/compare/${encodeURIComponent(tag)}...${encodeURIComponent(branch)}`;
}
