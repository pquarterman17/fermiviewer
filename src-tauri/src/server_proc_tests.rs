// The glue between main.rs and the sidecar, run against a stand-in server: a
// real child process started by `start_server`, attached with
// `Sidecar::attach_with` (only the dialog itself is faked) and stopped the way
// closing the window and the exit event stop it. Unix only (it needs `sh`).

use super::*;

use std::path::{Path, PathBuf};

use crate::shell_channel::Notice;
use std::process::Command;
use std::sync::mpsc::channel;
use std::time::Instant;

const LONG: Duration = Duration::from_secs(20);
const TOKEN: &str = "stand-in-token";
const REQUEST: &str = r#"{"id":1,"op":"dialog","kind":"folder","title":"Choose Folder","directory":"","multiple":false,"filename":"","filters":[]}"#;

/// The page's close-guard notices as the server forwards them, with a line of
/// junk between.
const NOTICES: &str = r#"{"op": "close_guard", "armed": true}
not a notice
{"op": "close_ack"}
{"op": "close_decision", "close": false, "seq": 1}"#;

/// Forwards the notices and asks for one dialog on its stdout, then records
/// every line it is sent, and last its token and arguments once its stdin has
/// closed.
const POLITE: &str = r#"printf '%s\n' "$FV_TEST_NOTICES" "$FV_TEST_REQUEST"
while IFS= read -r line; do printf '%s\n' "$line" >> "$FV_TEST_LOG"; done
printf 'end token=%s args=%s\n' "$FV_API_TOKEN" "$*" >> "$FV_TEST_LOG""#;

/// Never reads its stdin and never leaves by itself.
const DEAF: &str = "exec sleep 600";

fn scratch(name: &str) -> PathBuf {
    let path = std::env::temp_dir().join(format!("fv-shell-{}-{name}.log", std::process::id()));
    let _ = std::fs::remove_file(&path);
    path
}

fn stand_in(script: &str, log: &Path) -> Command {
    let mut command = Command::new("sh");
    command
        .args(["-c", script, "sh"])
        .env("FV_TEST_NOTICES", NOTICES)
        .env("FV_TEST_REQUEST", REQUEST)
        .env("FV_TEST_LOG", log);
    command
}

fn lines(log: &Path) -> Vec<String> {
    std::fs::read_to_string(log)
        .unwrap_or_default()
        .lines()
        .map(String::from)
        .collect()
}

#[test]
fn the_server_is_started_on_pipes_served_and_asked_to_stop() {
    let log = scratch("polite");
    let child = crate::start_server(stand_in(POLITE, &log), 49321, TOKEN).expect("sh starts");
    let (shown, on_shown) = channel();
    let (noticed, on_noticed) = channel();
    let sidecar = Sidecar::attach_with(
        child,
        move |request| {
            let _ = shown.send(request.kind);
            Ok(Some(vec![PathBuf::from("/picked/folder")]))
        },
        move |notice| {
            let _ = noticed.send(notice);
        },
    );
    // The notices crossed the child's stdout pipe, in order, ahead of the
    // dialog they were written before; the junk between them is dropped.
    for want in [
        Notice::Guard { armed: true },
        Notice::Ack,
        Notice::Decision {
            close: false,
            seq: Some(1),
        },
    ] {
        assert_eq!(on_noticed.recv_timeout(LONG), Ok(want));
    }
    // The request crossed the child's stdout pipe and reached the dialog.
    assert_eq!(
        on_shown.recv_timeout(LONG),
        Ok(crate::shell_channel::Kind::Folder)
    );
    // The answer crosses its stdin pipe; the child records it.
    let deadline = Instant::now() + LONG;
    while lines(&log).is_empty() {
        assert!(Instant::now() < deadline, "the reply never arrived");
        std::thread::sleep(Duration::from_millis(10));
    }

    let server = Shutdown::new(sidecar);
    let started = Instant::now();
    let (before, on_before) = channel();
    finish_stop(&server, LONG, move || {
        let _ = before.send(());
    });
    // It was asked and left by itself: a kill only comes after the grace.
    assert!(started.elapsed() < LONG, "{:?}", started.elapsed());
    assert_eq!(on_before.try_recv(), Ok(()));
    assert!(!server.is_running());
    // The pipe ended with the server: the guard is told there is no page.
    assert_eq!(on_noticed.recv_timeout(LONG), Ok(Notice::Gone));
    assert_eq!(
        lines(&log),
        [
            r#"{"id":1,"paths":["/picked/folder"]}"#.to_string(),
            r#"{"op":"shutdown"}"#.to_string(),
            format!(
                "end token={TOKEN} args={}",
                crate::server_args(49321, std::process::id()).join(" ")
            ),
        ]
    );
    let _ = std::fs::remove_file(&log);
}

#[test]
fn closing_returns_at_once_and_the_exit_comes_after_the_server_is_gone() {
    let log = scratch("deaf");
    let child = crate::start_server(stand_in(DEAF, &log), 49322, TOKEN).expect("sh starts");
    let pid = child.id();
    let server = Shutdown::new(Sidecar::attach_with(child, |_| Ok(None), |_| {}));
    let grace = Duration::from_millis(400);
    let (done, on_done) = channel();
    let started = Instant::now();
    assert_eq!(
        begin_stop(&server, grace, move || {
            let _ = done.send(Instant::now());
        }),
        Begin::Started
    );
    // The caller (the UI thread) is not held for the grace period.
    let returned = started.elapsed();
    assert!(returned < grace, "{returned:?}");
    assert!(on_done.try_recv().is_err());
    assert!(!server.is_running());
    // A second close neither stops nor exits again.
    assert_eq!(
        begin_stop(&server, grace, || panic!("exited twice")),
        Begin::AlreadyStopping
    );

    // The exit event meanwhile waits for that stop instead of racing it.
    finish_stop(&server, grace, || panic!("stopped twice"));
    let exited = on_done.recv_timeout(LONG).expect("done runs");
    // The deaf server was given the whole grace, then killed and reaped.
    assert!(exited.duration_since(started) >= grace);
    let gone = Command::new("kill")
        .args(["-0", &pid.to_string()])
        .stderr(std::process::Stdio::null())
        .status()
        .expect("kill runs");
    assert!(!gone.success(), "the server is still running");
}
