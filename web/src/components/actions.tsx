import { createContext } from "preact";
import { useContext, useEffect, useRef, useState } from "preact/hooks";
import type { PullActions, PullRequest, ReadFiles, ReadImage, RunActions, ScreenshotsState } from "../model.ts";
import { summarize } from "../model.ts";

/**
 * What the page can do, beyond showing: GitHub's for real, the demo's on its sample data. Each part is missing where
 * nothing can be done, and the components then show no buttons for it. `files` reads a pull request's changed files;
 * without it they aren't offered.
 */
export type Actions = {
  repositories?: import("../github/repository_config.ts").RepositoryConfig;
  /** Copies Actions secrets between repositories. */
  secrets?: import("../github/secret_copy.ts").SecretCopy;
  review?: import("../github/review.ts").ReviewService;
  /** On pull requests. */
  pulls?: PullActions;
  /** On release runs and projects. */
  runs?: RunActions;
  /** Reads a pull request's changed files. */
  files?: ReadFiles;
  /** Reads either side of a changed image, so the review can show it. Without it images are left to GitHub. */
  image?: ReadImage;
};

export const ActionsContext = createContext<Actions | undefined>(undefined);

export function useActions(): Actions | undefined {
  return useContext(ActionsContext);
}

/** Words for the user from what an action rejected with. */
export function reasonOf(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "That didn't work.";
}

/**
 * Runs one action at a time for a part of the page: `busy` names the one under way, and `problem` says why the last
 * one failed, until the next one starts.
 */
export function useAction(): {
  busy: string | undefined;
  problem: string | undefined;
  run(name: string, task: () => Promise<unknown>): void;
} {
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  // Set as soon as one starts, so a second click in the same moment doesn't start another.
  const running = useRef(false);
  return {
    busy,
    problem,
    run(name, task) {
      if (running.current) {
        return;
      }
      running.current = true;
      setBusy(name);
      setProblem(undefined);
      task()
        .catch((error: unknown) => setProblem(reasonOf(error)))
        .finally(() => {
          running.current = false;
          setBusy(undefined);
        });
    },
  };
}

/** How long a confirmation stays offered before it goes back to the plain button. */
export const CONFIRM_MS = 5000;

/**
 * A button for something that can't be undone: the first click turns it into a confirming button and Cancel, for a
 * few seconds, and only the confirming button acts.
 */
export function ConfirmButton({
  label,
  confirmLabel,
  busyLabel,
  busy,
  disabled,
  onConfirm,
  title,
}: {
  label: string;
  confirmLabel: string;
  /** Says more of what it does, on hover. */
  title?: string | undefined;
  busyLabel: string;
  busy: boolean;
  disabled: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const confirm = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!asking) {
      return;
    }
    // A keyboard user is where the next press confirms, as a mouse user is.
    confirm.current?.focus();
    const timer = setTimeout(() => setAsking(false), CONFIRM_MS);
    return () => clearTimeout(timer);
  }, [asking]);

  if (busy) {
    return (
      <button type="button" class="action action-confirm" disabled>
        {busyLabel}
      </button>
    );
  }
  if (asking) {
    return (
      <>
        <button
          ref={confirm}
          type="button"
          class="action action-confirm"
          disabled={disabled}
          onClick={() => {
            setAsking(false);
            onConfirm();
          }}
        >
          {confirmLabel}
        </button>
        <button type="button" class="action" onClick={() => setAsking(false)}>
          Cancel
        </button>
      </>
    );
  }
  return (
    <button type="button" class="action primary" title={title} disabled={disabled} onClick={() => setAsking(true)}>
      {label}
    </button>
  );
}

/**
 * Turns auto-merge on for a pull request, or off when it is on; the same button on the board and in the review.
 * `onDone` hears whether it is now on, and whether GitHub merged at once instead (see `PullActions.setAutoMerge`).
 */
export function AutoMergeButton({
  pull,
  actions,
  busy,
  disabled,
  run,
  onDone,
}: {
  pull: PullRequest;
  actions: PullActions;
  busy: boolean;
  disabled: boolean;
  run: (name: string, task: () => Promise<unknown>) => void;
  onDone: (result: { enabled: boolean; merged: boolean }) => void;
}) {
  return (
    <button
      type="button"
      class="action"
      disabled={disabled}
      title={
        pull.autoMerge
          ? undefined
          : "Merge once the required checks pass, or now if nothing is required and every check passed"
      }
      onClick={() =>
        run("autoMerge", async () => {
          const enabled = !pull.autoMerge;
          const { merged } = await actions.setAutoMerge(pull, enabled);
          onDone({ enabled, merged });
        })
      }
    >
      {busy ? (pull.autoMerge ? "Turning off…" : "Turning on…") : pull.autoMerge ? "Cancel auto-merge" : "Auto-merge"}
    </button>
  );
}

/**
 * Closes a pull request without merging, which can't be undone from here: the first click offers closing, closing and
 * deleting its branch (unless `keepBranch` says why the branch stays), and Cancel, for a few seconds.
 */
export function ClosePullButton({
  busy,
  disabled,
  keepBranch,
  onClose,
}: {
  busy: boolean;
  disabled: boolean;
  /** Why its branch can't be deleted with it, when it can't. */
  keepBranch?: string | undefined;
  onClose: (deleteBranch: boolean) => void;
}) {
  const [asking, setAsking] = useState(false);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!asking) {
      return;
    }
    first.current?.focus();
    const timer = setTimeout(() => setAsking(false), CONFIRM_MS);
    return () => clearTimeout(timer);
  }, [asking]);

  if (busy) {
    return (
      <button type="button" class="action action-danger" disabled>
        Closing…
      </button>
    );
  }
  if (asking) {
    const choose = (deleteBranch: boolean) => {
      setAsking(false);
      onClose(deleteBranch);
    };
    return (
      <>
        <button
          ref={first}
          type="button"
          class="action action-danger"
          disabled={disabled}
          onClick={() => choose(false)}
        >
          Confirm close
        </button>
        {!keepBranch && (
          <button
            type="button"
            class="action action-danger"
            title="Closes it, then deletes its branch on GitHub"
            disabled={disabled}
            onClick={() => choose(true)}
          >
            Close and delete branch
          </button>
        )}
        <button type="button" class="action" onClick={() => setAsking(false)}>
          Cancel
        </button>
      </>
    );
  }
  return (
    <button
      type="button"
      class="action"
      title={keepBranch ? `Close without merging. ${keepBranch}` : "Close without merging"}
      disabled={disabled}
      onClick={() => setAsking(true)}
    >
      Close PR
    </button>
  );
}

/** How often a pull request whose screenshots are being accepted is looked at again, to see whether that is through. */
export const ACCEPTING_POLL_MS = 5000;

/**
 * What a pull request's new screenshots allow now (see `PullActions.screenshots`), asked only while one of its checks
 * has failed, and again for each new head. While the workflow is accepting them it is asked again every few seconds;
 * if it ends on the same head, `note` says that nothing was accepted. A new head is followed as for any push.
 */
export function useScreenshots(
  pull: PullRequest,
  actions: PullActions | undefined,
): { state: ScreenshotsState; note: string | undefined; started(): void } {
  const key = `${pull.repo}#${pull.number}@${pull.sha}`;
  const asks = actions?.screenshots !== undefined && summarize(pull.checks) === "failed";
  const [known, setKnown] = useState<{ key: string; state: ScreenshotsState }>();
  const [ended, setEnded] = useState<{ key: string; why: string }>();
  const [round, setRound] = useState(0);
  // A run's jobs end one after another, and the artifact only exists once the whole run has: asked again as checks change.
  const checkStates = pull.checks.map((check) => check.state).join();
  const last = useRef<{ key: string; state: ScreenshotsState }>(undefined);
  useEffect(() => {
    if (!asks || !actions?.screenshots) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    actions.screenshots(pull).then(
      (state) => {
        if (!active) return;
        const was = last.current?.key === key ? last.current.state : undefined;
        last.current = { key, state };
        setKnown({ key, state });
        if (state === "accepting") {
          timer = setTimeout(() => setRound((n) => n + 1), ACCEPTING_POLL_MS);
        } else if (was === "accepting") {
          actions.screenshotsEnded?.(pull).then(
            (why) => active && why && setEnded({ key, why }),
            () => {},
          );
        }
      },
      // Only a look at what could be offered: when GitHub won't say, nothing is.
      () => active && setKnown({ key, state: "none" }),
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
    // `pull` is read as of this head; the effect starts over for another.
  }, [key, asks, actions, round, checkStates]);
  return {
    state: asks && known?.key === key ? known.state : "none",
    note: ended?.key === key ? ended.why : undefined,
    started() {
      last.current = { key, state: "accepting" };
      setEnded(undefined);
      setKnown({ key, state: "accepting" });
      setRound((n) => n + 1);
    },
  };
}

/**
 * Accepts the new screenshots of a pull request: CI's images become the references, as a commit on its branch, so the
 * click asks to confirm first. It stays busy while the workflow is at it.
 */
export function AcceptScreenshotsButton({
  state,
  busy,
  disabled,
  onAccept,
}: {
  state: ScreenshotsState;
  busy: boolean;
  disabled: boolean;
  onAccept: () => void;
}) {
  return (
    <ConfirmButton
      label="Accept screenshots"
      confirmLabel="Confirm: commit new screenshots"
      title="Labels it accept-screenshots, so that CI commits its new screenshots to the branch as the references"
      busyLabel="Accepting…"
      busy={busy || state === "accepting"}
      disabled={disabled}
      onConfirm={onAccept}
    />
  );
}
