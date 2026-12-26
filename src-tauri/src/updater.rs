// The in-app auto-update (Windows only).

use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::UpdaterExt;

use crate::server_proc::kill_server;

/// Background auto-update (Rust-driven): check GitHub Releases for a newer
/// SIGNED build; if one exists, ask the user, then download + install +
/// restart. Any failure (offline, no update, bad/absent manifest) is silent
/// — it must never block or disrupt a normal launch.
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
    let Ok(updater) = app
        .updater_builder()
        .on_before_exit(move || {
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

    // download_and_install runs the NSIS updater bundle and verifies it
    // against the pubkey baked into tauri.conf.json; restart on success.
    if update.download_and_install(|_, _| {}, || {}).await.is_ok() {
        app.restart();
    }
}
