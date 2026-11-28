// Suspense plus a contained failure state for code-split UI. A lazy chunk
// that fails to download (backend restarted mid-session, a stale page after
// an upgrade) rejects its import; without a local guard that throw reaches
// AppErrorBoundary and replaces the whole window. Here it stays inside the
// panel that asked for it, with Retry (a real new attempt: the children
// remount, and `lazyRegion` gives each mount its own `lazy()`) or a reload as
// the way out — the backend keeps open images across reloads. Only chunk-load
// failures (see lib/lazyRegion.ts) get this notice; a render bug in a loaded
// panel is re-thrown to the app error boundary rather than mislabelled.

import { Component, Suspense, type ErrorInfo, type ReactNode } from "react";

import { isChunkLoadFailure } from "../lib/lazyRegion";

interface Props {
  /** What failed, for the notice ("Compare view", "Preferences"). */
  label: string;
  /** Shown while the chunk downloads; nothing by default. */
  fallback?: ReactNode;
  /** Extra class on the notice, e.g. to float it when there is no host panel. */
  className?: string;
  /** Offered as "Close" so a failed overlay can be dismissed without a reload. */
  onDismiss?: () => void;
  children: ReactNode;
}

interface State {
  error: Error | null;
  /** Bumped by Retry: keys the children so they remount and re-attempt. */
  attempt: number;
}

export default class ChunkBoundary extends Component<Props, State> {
  state: State = { error: null, attempt: 0 };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    if (!isChunkLoadFailure(error)) return; // React reports it; the app boundary shows it
    error.forget(); // the next mount (Retry, reopen) must re-fetch, not replay this rejection
    console.error(`FermiViewer: ${this.props.label} failed to load`, error, info.componentStack);
  }

  render() {
    const { label, fallback = null, className, onDismiss, children } = this.props;
    const { error, attempt } = this.state;
    if (!error) {
      return (
        <Suspense key={attempt} fallback={fallback}>
          {children}
        </Suspense>
      );
    }
    if (!isChunkLoadFailure(error)) throw error;
    return (
      <div className={`fvd-chunk-error${className ? ` ${className}` : ""}`} role="alert">
        <strong>{label} failed to load</strong>
        <span>{error.message}</span>
        <div className="fvd-btn-row">
          <button
            className="fvd-btn primary"
            onClick={() => this.setState((s) => ({ error: null, attempt: s.attempt + 1 }))}
          >
            Retry
          </button>
          <button className="fvd-btn" onClick={() => window.location.reload()}>
            Reload
          </button>
          {onDismiss && (
            <button className="fvd-btn" onClick={onDismiss}>
              Close
            </button>
          )}
        </div>
      </div>
    );
  }
}
