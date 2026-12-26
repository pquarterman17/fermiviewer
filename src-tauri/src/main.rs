// FermiViewer desktop shell (handoff §11 option A): Tauri 2 window on
// the FastAPI server, spawned from the repo venv and killed with the
// window. The window first shows a bundled loading splash and only
// navigates to the live app once /api/health answers, so a slow server
// start (cold numpy/scipy import, first-run AV scan) never leaves the
// user staring at a "can't reach this page" error that won't retry.
//
// Port policy (mirrors the sibling quantized shell): spawn our sidecar on the
// default port when it is free, else on a free ephemeral port (a foreign app
// such as the sibling quantized, or another FermiViewer, may hold 8000). An
// already-running server is never adopted: every /api call needs that
// server's per-launch API token, which this shell only knows for a sidecar it
// launched itself. Single-instance (below) already stops a second shell, so
// the only server that can be on 8000 here is foreign or an orphan.
//
// API token (docs/api_auth.md): the shell generates it, hands it to the
// sidecar as FV_API_TOKEN, and navigates to the launch URL `/?token=...`; the
// server trades that for an HttpOnly cookie and redirects the token out of
// the URL.
//
// Shell channel (shell_channel.rs): the sidecar's stdin/stdout are private
// pipes to this shell. The server asks over them for native file dialogs, and
// is asked over them to shut down. The page gets no Tauri IPC.

#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]

mod shell_channel;

use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::Manager;

use shell_channel::{Sidecar, SHUTDOWN_GRACE};

struct ServerProc(Mutex<Option<Sidecar>>);

const DEFAULT_PORT: u16 = 8000;

fn app_url(port: u16) -> String {
    format!("http://127.0.0.1:{port}")
}

/// A fresh 256-bit API token, hex-encoded (URL- and cookie-safe as-is, and
/// well inside the server's 32+ character `FV_API_TOKEN` rule).
fn new_api_token() -> std::io::Result<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| std::io::Error::other(e.to_string()))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// The launch URL: the app's root carrying the API token as `token=`.
fn launch_url(base: &str, token: &str) -> String {
    format!("{}/?token={token}", base.trim_end_matches('/'))
}

/// True iff nothing currently holds 127.0.0.1:`port` (bind-probe; the
/// listener is dropped immediately). Windows binds without SO_REUSEADDR,
/// so a port a foreign server owns reads busy here rather than stolen.
fn port_is_free(port: u16) -> bool {
    std::net::TcpListener::bind(("127.0.0.1", port)).is_ok()
}

/// A free OS-assigned ephemeral port — the fallback home for our sidecar
/// when a foreign app (typically the sibling quantized, which shares the
/// same default) holds 8000. Mirrors `_resolve_port`-style handling on the
/// Python side (see server.py's explicit `--port` pinning).
fn pick_free_port() -> Option<u16> {
    std::net::TcpListener::bind(("127.0.0.1", 0))
        .ok()
        .and_then(|l| l.local_addr().ok())
        .map(|a| a.port())
}

fn repo_root() -> PathBuf {
    // src-tauri/ lives one level under the repo root
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("src-tauri has a parent")
        .to_path_buf()
}

// release.yml ships the PyInstaller sidecar extensionless on macOS/Linux, so
// the lookup must branch by OS — a hardcoded "fv-server.exe" makes every
// non-Windows installed build unable to find its own backend (mirrors the
// SIDECAR_EXE pattern in quantized's shell, where this was fixed first).
#[cfg(target_os = "windows")]
const SIDECAR_EXE: &str = "fv-server.exe";
#[cfg(not(target_os = "windows"))]
const SIDECAR_EXE: &str = "fv-server";

/// The sidecar's arguments after the program (and `-m fermiviewer` in dev).
/// `--port` is always explicit: it pins the server to the port this shell
/// will navigate to. Without it, a busy default port makes the fv CLI fall
/// back to an ephemeral port of ITS OWN choosing, one this shell can't
/// discover (and in shell-channel mode its notice about that goes to devnull).
/// `--parent-pid`: the sidecar watches this pid and exits when the shell
/// dies, so a crashed shell can never orphan a server holding the port.
/// `--shell-channel stdio`: its stdin/stdout are the private protocol pipes.
fn server_args(port: u16, parent_pid: u32) -> [String; 8] {
    [
        "--no-browser",
        "--no-auto-shutdown",
        "--parent-pid",
        &parent_pid.to_string(),
        "--port",
        &port.to_string(),
        "--shell-channel",
        "stdio",
    ]
    .map(String::from)
}

/// The settings both ways of starting the server share.
fn start_server(mut cmd: Command, port: u16, token: &str) -> std::io::Result<Child> {
    cmd.args(server_args(port, std::process::id()))
        .env("FV_API_TOKEN", token)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped());
    // A release Windows shell has no console, so no stderr to hand down: give
    // the server the null device instead of an invalid handle.
    if cfg!(all(target_os = "windows", not(debug_assertions))) {
        cmd.stderr(Stdio::null());
    }
    hide_console(&mut cmd);
    cmd.spawn()
}

fn spawn_server(repo: &std::path::Path, port: u16, token: &str) -> std::io::Result<Child> {
    // 1) installed app: the PyInstaller sidecar ships as a resource
    //    next to the shell exe (<install>/fv-server/fv-server[.exe])
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            for cand in [
                dir.join("fv-server").join(SIDECAR_EXE),
                dir.join("resources").join("fv-server").join(SIDECAR_EXE),
            ] {
                if cand.is_file() {
                    return start_server(Command::new(&cand), port, token);
                }
            }
        }
    }
    // 2) dev fallback: repo venv python directly (not the fv.exe
    //    launcher) so kill() reaches uvicorn itself rather than
    //    orphaning a grandchild interpreter
    #[cfg(target_os = "windows")]
    let python = repo.join(".venv").join("Scripts").join("python.exe");
    #[cfg(not(target_os = "windows"))]
    let python = repo.join(".venv").join("bin").join("python");
    let mut cmd = Command::new(python);
    cmd.args(["-m", "fermiviewer"]).current_dir(repo);
    start_server(cmd, port, token)
}

#[cfg(target_os = "windows")]
fn hide_console(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(target_os = "windows"))]
fn hide_console(_cmd: &mut Command) {}

/// Response classification for the health probe, split out pure so it is
/// unit-testable without a socket. A 200 with `"status"` alone is NOT
/// identity: the sibling quantized app answers the same default port with
/// the same `{"status": "ok", ...}` shape, and adopting it navigates this
/// window into the wrong app's UI — so the body must also name this app.
fn health_body_ok(buf: &str) -> bool {
    buf.contains(" 200")
        && buf.contains("\"status\"")
        && buf.contains("\"app\"")
        && buf.contains("\"fermiviewer\"")
}

/// One HTTP GET /api/health attempt — distinguishes *our* server (200 + a
/// JSON body identifying itself as fermiviewer) from a foreign app that
/// merely holds the port.
fn http_health_ok(port: u16) -> bool {
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(500)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let req = b"GET /api/health HTTP/1.0\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n";
    if stream.write_all(req).is_err() {
        return false;
    }
    let mut buf = String::new();
    let _ = stream.read_to_string(&mut buf);
    health_body_ok(&buf)
}

/// Poll /api/health until it answers or the timeout elapses.
fn wait_for_health(timeout: Duration, port: u16) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if http_health_ok(port) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(300));
    }
    false
}

/// True while the sidecar this shell spawned is still running. A healthy
/// answer on the port only proves that SOMETHING answers; if our own child
/// has already exited, that something is another process and must not get
/// the launch URL (it carries the API token).
fn sidecar_alive(app: &tauri::AppHandle) -> bool {
    let Some(state) = app.try_state::<ServerProc>() else {
        return false;
    };
    let Ok(mut guard) = state.0.lock() else {
        return false;
    };
    guard.as_mut().is_some_and(Sidecar::is_alive)
}

/// Stop the sidecar: ask it to shut down over the shell channel, wait up to
/// `SHUTDOWN_GRACE`, then kill it. The window is hidden first so the wait is
/// not seen. Idempotent (the close event and the exit event both call it).
fn kill_server(app: &tauri::AppHandle) {
    let Some(state) = app.try_state::<ServerProc>() else {
        return;
    };
    let sidecar = state.0.lock().ok().and_then(|mut guard| guard.take());
    if let Some(sidecar) = sidecar {
        if let Some(win) = app.get_webview_window(shell_channel::MAIN_LABEL) {
            let _ = win.hide();
        }
        sidecar.stop(SHUTDOWN_GRACE);
    }
}

/// Background auto-update (Rust-driven): check GitHub Releases for a newer
/// SIGNED build; if one exists, ask the user, then download + install +
/// restart. Any failure (offline, no update, bad/absent manifest) is silent
/// — it must never block or disrupt a normal launch.
///
/// WINDOWS ONLY: macOS/Linux builds are unsigned (a self-replaced .app would
/// trip Gatekeeper) and .deb isn't an updater target, so those platforms use
/// the manual path (Help ▸ Check for Updates → the .dmg/.deb) instead.
#[cfg(target_os = "windows")]
async fn check_for_update(app: tauri::AppHandle) {
    use tauri_plugin_updater::UpdaterExt;
    let Ok(updater) = app.updater() else {
        return;
    };
    let update = match updater.check().await {
        Ok(Some(u)) => u,
        _ => return, // up to date, offline, or manifest unreachable → quiet
    };

    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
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

    // download_and_install runs the NSIS/.app updater bundle and verifies it
    // against the pubkey baked into tauri.conf.json; restart on success.
    if update.download_and_install(|_, _| {}, || {}).await.is_ok() {
        app.restart();
    }
}

/// Bring the existing window to the foreground. Called when the user
/// launches a second copy (single-instance short-circuits the new process
/// before it can spawn a rival shell + sidecar).
fn focus_main_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize(); // restore if minimized to the taskbar
        let _ = win.show(); // reveal if hidden
        let _ = win.set_focus();
    }
}

fn main() {
    tauri::Builder::default()
        // MUST be the first plugin: it decides whether this process is the
        // primary instance before anything else (window, server) is set up.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            focus_main_window(app);
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let repo = repo_root();
            // Whatever holds a busy default port (a foreign app, or another
            // FermiViewer whose API token we cannot know) is left alone: fall
            // back to a free ephemeral port.
            let token = new_api_token()?;
            let port = if port_is_free(DEFAULT_PORT) {
                DEFAULT_PORT
            } else {
                pick_free_port().unwrap_or(DEFAULT_PORT)
            };
            let child = spawn_server(&repo, port, &token)?;
            // Takes the child's pipes: dialogs are answered from here on.
            let sidecar = Sidecar::attach(app.handle().clone(), child);
            app.manage(ServerProc(Mutex::new(Some(sidecar))));

            // The window is already showing the bundled splash. Wait for
            // the server off the UI thread, then navigate to the live app
            // (or surface a clear error if it never comes up).
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let ok = wait_for_health(Duration::from_secs(60), port);
                if let Some(win) = handle.get_webview_window("main") {
                    if ok && sidecar_alive(&handle) {
                        if let Ok(url) = launch_url(&app_url(port), &token).parse() {
                            let _ = win.navigate(url);
                        }
                    } else if ok {
                        // Something answered on the port but our sidecar is
                        // gone: never hand the token to it.
                        let _ = win.eval(format!(
                            "window.__fvError && window.__fvError('The FermiViewer \
                             local server stopped before it was ready, and \
                             another program is answering on port {port}. \
                             Close it and start FermiViewer again.')"
                        ));
                    } else {
                        let _ = win.eval(format!(
                            "window.__fvError && window.__fvError('FermiViewer \
                             could not reach its local server on port {port}. \
                             Your antivirus may be scanning the first launch, \
                             or another copy may be mid-start. Close other \
                             copies and try again.')"
                        ));
                    }
                }
            });

            // background auto-update check — Windows only (macOS/Linux use
            // the manual path; see check_for_update)
            #[cfg(target_os = "windows")]
            {
                let update_handle = app.handle().clone();
                tauri::async_runtime::spawn(check_for_update(update_handle));
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                kill_server(window.app_handle());
            }
        })
        .build(tauri::generate_context!())
        .expect("error building the tauri application")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                kill_server(app);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_sidecar_gets_the_shell_channel_and_an_explicit_port() {
        assert_eq!(
            server_args(49321, 4242),
            [
                "--no-browser",
                "--no-auto-shutdown",
                "--parent-pid",
                "4242",
                "--port",
                "49321",
                "--shell-channel",
                "stdio"
            ]
        );
    }

    #[test]
    fn app_url_formats_default_and_fallback_ports() {
        assert_eq!(app_url(DEFAULT_PORT), "http://127.0.0.1:8000");
        assert_eq!(app_url(49321), "http://127.0.0.1:49321");
    }

    #[test]
    fn launch_url_carries_the_token() {
        assert_eq!(
            launch_url(&app_url(DEFAULT_PORT), "ab12"),
            "http://127.0.0.1:8000/?token=ab12"
        );
        assert_eq!(
            launch_url("http://127.0.0.1:8000/", "ab12"),
            "http://127.0.0.1:8000/?token=ab12"
        );
    }

    #[test]
    fn api_tokens_are_long_hex_and_fresh() {
        let a = new_api_token().expect("token");
        let b = new_api_token().expect("token");
        assert_eq!(a.len(), 64);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }

    #[test]
    fn port_is_free_false_while_a_listener_holds_it() {
        let held = std::net::TcpListener::bind(("127.0.0.1", 0)).expect("bind ephemeral");
        let port = held.local_addr().expect("local addr").port();
        assert!(!port_is_free(port));
        drop(held);
    }

    #[test]
    fn pick_free_port_returns_a_bindable_port() {
        let port = pick_free_port().expect("an ephemeral port");
        // It must be a real free port, not just a number that differs.
        assert!(std::net::TcpListener::bind(("127.0.0.1", port)).is_ok());
    }

    #[test]
    fn health_body_accepts_our_own_identified_server() {
        assert!(health_body_ok(
            "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\n\r\n\
             {\"status\":\"ok\",\"app\":\"fermiviewer\",\"version\":\"0.1.24\"}"
        ));
    }

    #[test]
    fn health_body_rejects_a_sibling_app_answering_status_ok() {
        // quantized's /api/health on the same default port — without the
        // identity check this would be adopted as "ours" and the window
        // would render the wrong app (mirror of the 2026-08-05 quantized
        // fix, where the reverse mixup showed fermiviewer's EM screen).
        assert!(!health_body_ok(
            "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\n\r\n\
             {\"status\":\"ok\",\"app\":\"quantized\",\"version\":\"0.16.0\"}"
        ));
    }

    #[test]
    fn health_body_rejects_non_200() {
        assert!(!health_body_ok(
            "HTTP/1.1 404 Not Found\r\n\r\n{\"status\":\"ok\",\"app\":\"fermiviewer\"}"
        ));
    }
}
