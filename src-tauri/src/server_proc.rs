// Stopping the server process behind the window. Closing the window must not
// hold the UI thread while the sidecar shuts down (up to `SHUTDOWN_GRACE`):
// the stop runs on another thread and the app exits from there (shutdown.rs).
// Ported from the sibling quantized shell's server_proc.rs.

use std::time::Duration;

use tauri::Manager;

use crate::shell_channel::{Sidecar, SHUTDOWN_GRACE};
use crate::shutdown::{Begin, Shutdown};

pub struct ServerProc(pub Shutdown<Sidecar>);

/// True while the sidecar this shell spawned is still running and no stop has
/// begun. A healthy answer on the port only proves that SOMETHING answers; if
/// our own child has already exited, that something is another process and
/// must not get the launch URL (it carries the API token).
pub fn sidecar_alive(app: &tauri::AppHandle) -> bool {
    app.try_state::<ServerProc>()
        .and_then(|server| server.0.running(Sidecar::is_alive))
        .unwrap_or(false)
}

/// True once a stop has begun (or there is no server): the window stays
/// hidden until the app exits, so nothing may show it again.
pub fn stopping(app: &tauri::AppHandle) -> bool {
    app.try_state::<ServerProc>()
        .is_some_and(|server| !server.0.is_running())
}

fn hide_windows(app: &tauri::AppHandle) {
    for window in app.webview_windows().values() {
        let _ = window.hide();
    }
}

/// Start stopping the sidecar on another thread (ask, wait up to `grace`,
/// kill) and run `done` there afterwards. Returns at once.
fn begin_stop(
    server: &Shutdown<Sidecar>,
    grace: Duration,
    done: impl FnOnce() + Send + 'static,
) -> Begin {
    server.begin(move |sidecar| sidecar.stop(grace), done)
}

/// Return only once the sidecar is gone: stop it here (after `before`), or
/// wait for the stop `begin_stop` started.
fn finish_stop(server: &Shutdown<Sidecar>, grace: Duration, before: impl FnOnce()) {
    server.finish(|sidecar| {
        before();
        sidecar.stop(grace);
    });
}

/// Closing the window: hide it, stop the sidecar, then exit the app. Returns
/// at once, so the event loop keeps running and the hide takes effect.
pub fn quit(app: &tauri::AppHandle) {
    let Some(server) = app.try_state::<ServerProc>() else {
        app.exit(0);
        return;
    };
    hide_windows(app);
    let exit = app.clone();
    if begin_stop(&server.0, SHUTDOWN_GRACE, move || exit.exit(0)) == Begin::Stopped {
        app.exit(0);
    }
}

/// Stop the sidecar before returning, gracefully first: for the exit event,
/// where the process is about to end. Idempotent, and waits for a stop `quit`
/// already began.
pub fn kill_server(app: &tauri::AppHandle) {
    if let Some(server) = app.try_state::<ServerProc>() {
        finish_stop(&server.0, SHUTDOWN_GRACE, || hide_windows(app));
    }
}

#[cfg(all(test, unix))]
#[path = "server_proc_tests.rs"]
mod tests;
