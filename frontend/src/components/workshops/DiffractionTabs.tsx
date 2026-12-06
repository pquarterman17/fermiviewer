// Task tab strip for the Diffraction workshop (Index / Calibrate / Simulate):
// roving tabindex + arrow/Home/End keys via lib/tabListKeys, each tab
// pointing at the workshop's single tabpanel (`${idBase}-panel`).

import { onTabListKeyDown } from "../../lib/tabListKeys";

export type WorkshopTab = "index" | "calibrate" | "simulate";

const TABS: { id: WorkshopTab; label: string }[] = [
  { id: "index", label: "Index" },
  { id: "calibrate", label: "Calibrate" },
  { id: "simulate", label: "Simulate" },
];

export default function DiffractionTabs({
  tab,
  onSelect,
  idBase,
}: {
  tab: WorkshopTab;
  onSelect: (tab: WorkshopTab) => void;
  idBase: string;
}) {
  return (
    <div className="fvd-seg" role="tablist" aria-label="Diffraction tasks" onKeyDown={(e) => onTabListKeyDown(e, true)}>
      {TABS.map(({ id, label }) => (
        <button
          key={id}
          type="button"
          id={`${idBase}-tab-${id}`}
          role="tab"
          aria-selected={tab === id}
          aria-controls={`${idBase}-panel`}
          tabIndex={tab === id ? 0 : -1}
          className={`fvd-seg-btn${tab === id ? " active" : ""}`}
          onClick={() => onSelect(id)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
