// Theme-aware stroke colours for uPlot series. A plot canvas is transparent
// and sits on the app surface, so a pale colour (an element's registry colour:
// Ag, Mn, S, Si) needs lifting on the light theme. Chips, swatches and maps
// keep the raw colour; only plot strokes go through this.
//
// The returned function's identity changes with the theme, so an effect that
// lists it as a dependency rebuilds its plot when the theme switches.

import { useCallback } from "react";

import { useViewer } from "../store/viewer";
import { resolveDrawColor } from "./contrastColor";

export function useDrawColor(): (color: string, lineWidth?: number) => string {
  const theme = useViewer((s) => s.theme);
  return useCallback(
    (color: string, lineWidth?: number) => {
      // `theme` is only the cache key: the effective mode is read from it
      // directly, and the ink token is read after the data-theme attribute
      // has been applied (setTheme sets it before updating the store).
      void theme;
      const ink =
        getComputedStyle(document.documentElement)
          .getPropertyValue("--text")
          .trim() || undefined;
      return resolveDrawColor(color, theme !== "light", ink, lineWidth);
    },
    [theme],
  );
}
