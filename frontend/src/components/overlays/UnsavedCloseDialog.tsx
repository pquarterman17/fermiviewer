// The question before the desktop app closes with unsaved work
// (lib/closeGuard.ts; opt-in, Preferences ▸ Tools & Layout ▸ "Ask before
// closing with unsaved work"). A lazy chunk with its own root, mounted only
// while the question is up, so nothing of it loads until a close is held.
// Escape and a click outside both mean Cancel: the window stays open.

import { createRoot } from "react-dom/client";

import ModalDialog from "./ModalDialog";

export type CloseChoice = "save" | "discard" | "cancel";

export interface CloseQuestion {
  /** The open project's name or file, when there is one. */
  name: string | null;
}

export function UnsavedCloseDialog({
  name,
  onChoose,
}: CloseQuestion & { onChoose: (choice: CloseChoice) => void }) {
  const title = name
    ? `Save changes to ${name}?`
    : "Save this session as a project?";
  return (
    <ModalDialog
      ariaLabel={title}
      className="fvd-export fvd-param-dialog"
      guardDiscard={false}
      onClose={() => onChoose("cancel")}
    >
      <h2>{title}</h2>
      <p className="fvd-ws-note">
        {name
          ? "The session has changed since the project was last saved."
          : "The open images have not been saved as a project."}{" "}
        Closing FermiViewer without saving loses the session.
      </p>
      <div className="fvd-btn-row">
        <button
          type="button"
          className="fvd-btn"
          title="Close without saving"
          onClick={() => onChoose("discard")}
        >
          Don&apos;t save
        </button>
        <button
          type="button"
          className="fvd-btn"
          title="Keep FermiViewer open (Esc)"
          onClick={() => onChoose("cancel")}
        >
          Cancel
        </button>
        <button
          type="button"
          className="fvd-btn primary"
          data-close-save
          autoFocus
          title="Choose where to save the project, then close"
          onClick={() => onChoose("save")}
        >
          Save Project…
        </button>
      </div>
    </ModalDialog>
  );
}

let cancelOpen: (() => void) | null = null;

/** Show the question. `focus` brings the keyboard back to it. A newer
 *  question answers one still on screen "Cancel", so two never stack. */
export function openUnsavedCloseDialog(question: CloseQuestion): {
  choice: Promise<CloseChoice>;
  focus: () => void;
} {
  cancelOpen?.();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const choice = new Promise<CloseChoice>((resolve) => {
    const choose = (c: CloseChoice) => {
      cancelOpen = null;
      root.unmount();
      host.remove();
      resolve(c);
    };
    cancelOpen = () => void (host.isConnected && choose("cancel"));
    root.render(<UnsavedCloseDialog {...question} onChoose={choose} />);
  });
  return {
    choice,
    focus: () =>
      host.querySelector<HTMLElement>("[data-close-save]")?.focus(),
  };
}
