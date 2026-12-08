import { stableOf } from "../github/run_actions.ts";
import { type Project, promoteTag, type RunActions } from "../model.ts";
import { ReleaseAfterMerge } from "./PendingRelease.tsx";
import { RunAction } from "./RunAction.tsx";

/**
 * Release, which publishes the next minor version at once, and Promote, which starts the project's Promote workflow
 * for its latest release. Release goes at once; Promote, which deploys to production, asks first, naming the tag.
 * `onStarted` hears when either has gone through, so whatever holds the buttons can put them away.
 *
 * A project that releases betas (`betaReleases`) has Create beta, which publishes the next minor version as a beta
 * (v1.3.0-beta) at once, and Promote to prod, which asks, naming its newest beta, then starts Promote with it.
 */
export function ProjectActions({
  project,
  actions,
  onStarted,
}: {
  project: Project;
  actions: RunActions;
  onStarted?: (() => void) | undefined;
}) {
  if (project.betaReleases) {
    return <BetaActions project={project} actions={actions} onStarted={onStarted} />;
  }
  const promote = promoteTag(project);
  return (
    <>
      <RunAction<string>
        label="Release"
        name={`Release ${project.repo}`}
        title={`Publish the next minor release of ${project.repo}'s default branch, with notes GitHub writes`}
        busy={`Releasing ${project.name}…`}
        prepare={() => actions.nextRelease(project)}
        run={async (tag) => {
          await actions.release(project, tag);
          onStarted?.();
          return `Released ${project.repo} as ${tag}.`;
        }}
      />
      <ReleaseAfterMerge project={project} />
      {promote && (
        <RunAction
          label={`Promote ${promote}`}
          name={`Promote ${project.repo} ${promote} to production`}
          title={`Deploy ${project.repo} ${promote} to production with Promote workflow ${project.promoteWorkflow}, once it is approved there`}
          busy={`Promoting ${project.name}…`}
          ask={() => `Promote ${project.repo} ${promote} to production?`}
          run={async () => {
            await actions.promote(project, promote);
            onStarted?.();
            return `Promotion of ${project.repo} ${promote} to production started.`;
          }}
        />
      )}
    </>
  );
}

function BetaActions({
  project,
  actions,
  onStarted,
}: {
  project: Project;
  actions: RunActions;
  onStarted?: (() => void) | undefined;
}) {
  return (
    <>
      <RunAction<string>
        label="Create beta"
        name={`Create a beta release of ${project.repo}`}
        title={`Publish the next minor version of ${project.repo}'s default branch as a beta pre-release, such as v1.3.0-beta`}
        busy={`Creating beta of ${project.name}…`}
        prepare={() => actions.nextRelease(project)}
        run={async (tag) => {
          await actions.release(project, tag);
          onStarted?.();
          return `Created beta ${project.repo} ${tag}.`;
        }}
      />
      <ReleaseAfterMerge project={project} />
      {project.promoteWorkflow !== undefined && (
        <RunAction<string>
          label="Promote to prod"
          name={`Promote ${project.repo}'s latest beta to production`}
          title={`Make a stable release of ${project.repo}'s latest beta with Promote workflow ${project.promoteWorkflow}`}
          busy={`Promoting ${project.name}…`}
          prepare={() => actions.nextPromotion(project)}
          ask={(beta) => `Promote ${project.repo} ${beta} to production as ${stableOf(beta)}?`}
          run={async (beta) => {
            await actions.promote(project, beta);
            onStarted?.();
            return `Promotion of ${project.repo} ${beta} to ${stableOf(beta)} started.`;
          }}
        />
      )}
    </>
  );
}
