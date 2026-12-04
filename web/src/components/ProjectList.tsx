import { type Project, promoteTag, type RunActions } from "../model.ts";
import { ReleaseAfterMerge } from "./PendingRelease.tsx";
import { RunAction } from "./RunAction.tsx";

/**
 * Release, which publishes the next minor version at once, and Promote, which starts the project's Promote workflow
 * for its latest release. Release goes at once; Promote, which deploys to production, asks first, naming the tag.
 * `onStarted` hears when either has gone through, so whatever holds the buttons can put them away.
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
