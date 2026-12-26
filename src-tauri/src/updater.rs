// The in-app auto-update (Windows only).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::UpdaterExt;

use crate::close_flow;
use crate::server_proc::kill_server;

/// Background auto-update (Rust-driven): check GitHub Releases for a newer
/// SIGNED build; if one exists, ask the user, download it, let the close
/// guard ask about unsaved work if the page armed it (close_flow.rs), then
/// install + restart. Any failure before that (offline, no update, bad/absent
/// manifest) is silent — it must never block or disrupt a normal launch.
///
/// WINDOWS ONLY: macOS/Linux builds are unsigned (a self-replaced .app would
/// trip Gatekeeper) and .deb isn't an updater target, so those platforms use
/// the manual path (Help ▸ Check for Updates → the .dmg/.deb) instead.
pub async fn check_for_update(app: tauri::AppHandle) {
    // On Windows the installer is launched and the process exits from inside
    // install, with no run event: the server is asked to stop in the hook, so
    // it leaves through its own exit (and is gone before the installer's
    // hook has to force-kill it). The hook replaces the plugin's own, hence
    // cleanup_before_exit here.
    let exiting = app.clone();
    let hook_ran = Arc::new(AtomicBool::new(false));
    let hook_flag = hook_ran.clone();
    let Ok(updater) = app
        .updater_builder()
        .on_before_exit(move || {
            hook_flag.store(true, Ordering::SeqCst);
            kill_server(&exiting);
            exiting.cleanup_before_exit();
        })
        .build()
    else {
        return;
    };
    let update = match updater.check().await {
        Ok(Some(u)) => u,
        _ => return, // up to date, offline, or manifest unreachable → quiet
    };

    let msg = format!(
        "FermiViewer {} is available (you have {}).\n\n\
         Download and restart to update now?",
        update.version, update.current_version
    );
    let proceed = app
        .dialog()
        .message(msg)
        .title("Update available")
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::OkCancelCustom(
            "Update & Restart".to_string(),
            "Later".to_string(),
        ))
        .blocking_show();
    if !proceed {
        return;
    }

    // Download (and verify against the pubkey baked into tauri.conf.json)
    // while the app stays usable; the close guard is asked only then, right
    // before install, which exits the process itself. With the guard unarmed
    // (the default) the install starts at once. If the user answers Cancel,
    // nothing is installed and the next launch offers the update again.
    let Ok(bytes) = update.download(|_, _| {}, || {}).await else {
        return;
    };
    let restart = app.clone();
    close_flow::request_install(&app, move || {
        let installed = update.install(&bytes).is_ok();
        // Reached only if the installer did not take over. The plugin runs
        // the hook (windows hidden, server stopped) BEFORE it starts the
        // installer, so a failed start leaves a process with no window and no
        // server, which a second launch cannot bring back. The close was
        // approved and the guard has let go (`Closing` is terminal): start
        // over whatever happened, with the server stopped first. The next
        // launch offers the update again.
        if !installed || !hook_ran.load(Ordering::SeqCst) {
            kill_server(&restart);
        }
        restart.restart();
    });
}
