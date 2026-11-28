// Full-window thumbnail gallery (checklist K): grid of every open
// image; click activates and closes. Toggled from View menu / G key.

import { renderUrl, THUMB_MAX_DIM } from "../../lib/api";
import { useViewer } from "../../store/viewer";
import ModalDialog from "./ModalDialog";

export default function GalleryGrid() {
  const open = useViewer((s) => s.galleryOpen);
  const setOpen = useViewer((s) => s.setGalleryOpen);
  const order = useViewer((s) => s.order);
  const images = useViewer((s) => s.images);
  const activeId = useViewer((s) => s.activeId);
  const setActive = useViewer((s) => s.setActive);

  if (!open) return null;

  return (
    <ModalDialog
      ariaLabel={`All images (${order.length})`}
      className="fvd-gallery"
      onClose={() => setOpen(false)}
      guardDiscard={false}
    >
        <h2>All images ({order.length})</h2>
        <div className="fvd-gallery-grid">
          {order.map((id) => {
            const m = images[id];
            if (!m) return null;
            return (
              <button
                key={id}
                className={`fvd-gallery-cell${id === activeId ? " active" : ""}`}
                title={m.name}
                onClick={() => {
                  setActive(id);
                  setOpen(false);
                }}
              >
                {m.kind === "spectrum" ? (
                  <span className="fvd-gallery-spec">∿</span>
                ) : (
                  <img
                    src={renderUrl(id, { maxDim: THUMB_MAX_DIM })}
                    alt={m.name}
                    loading="lazy"
                  />
                )}
                <span className="name">{m.name}</span>
              </button>
            );
          })}
        </div>
    </ModalDialog>
  );
}
