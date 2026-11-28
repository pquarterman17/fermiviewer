// Tauri v2 intercepts OS file drops (tauri://drag-drop) unless the window sets
// dragDropEnabled:false. On Windows/WebView2 the HTML5 `drop` event then never
// reaches the page, so App.tsx's window-wide drop handler would never fire in
// the installer build. Config-level guard (no Tauri runtime here); ported from
// quantized. Also pins the NSIS hooks that stop a running sidecar on upgrade.

/// <reference types="node" />
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const confRaw = readFileSync("../src-tauri/tauri.conf.json", "utf8");
const nshRaw = readFileSync("../src-tauri/nsis-hooks.nsh", "utf8");

type TauriConf = {
  app: { windows: { label: string; dragDropEnabled?: boolean }[] };
  bundle: { windows?: { nsis?: { installerHooks?: string } } };
};

const conf = JSON.parse(confRaw) as TauriConf;

describe("tauri window config", () => {
  it("lets the webview receive DOM file drops", () => {
    const main = conf.app.windows.find((w) => w.label === "main");
    expect(main?.dragDropEnabled).toBe(false);
  });
});

describe("tauri NSIS installer hooks", () => {
  it("wires a hooks file that stops the sidecar before install and uninstall", () => {
    const rel = conf.bundle.windows?.nsis?.installerHooks;
    expect(rel).toBeTruthy();
    expect(rel).toBe("./nsis-hooks.nsh"); // the file imported above
    const nsh = nshRaw;
    for (const macro of ["NSIS_HOOK_PREINSTALL", "NSIS_HOOK_PREUNINSTALL"]) {
      const body = nsh.split(`!macro ${macro}`)[1]?.split("!macroend")[0] ?? "";
      // scoped to THIS install: never a bare image-name kill of every fv-server.exe
      expect(body).not.toMatch(/taskkill[^\n]*\/IM/i);
      expect(body).toContain("fv-server.exe");
      expect(body).toContain("Get-CimInstance Win32_Process");
      expect(body).toContain("ExecutablePath");
      expect(body).toContain("$INSTDIR");
      expect(body).toContain("exit 0"); // nothing running is not an error
    }
  });
});
