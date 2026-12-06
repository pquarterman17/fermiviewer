// Small sign over the stage while a large image (DM4 / EMD / 4D cube) is
// fetched and uploaded. It mounts at once but stays invisible for
// STAGE_SIGN_DELAY_MS (a CSS animation delay, so it still appears while the
// main thread is busy), and an image that opens sooner never shows it.

export const STAGE_SIGN_DELAY_MS = 150;

export default function StageLoadingSign({ loading }: { loading: boolean }) {
  if (!loading) return null;
  return (
    <div
      className="fvd-stage-busy"
      role="status"
      aria-busy="true"
      style={{ animationDelay: `${STAGE_SIGN_DELAY_MS}ms` }}
    >
      <span>
        <i aria-hidden="true" />
        Opening image…
      </span>
    </div>
  );
}
