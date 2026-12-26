use std::io::Cursor;

use serde_json::Value;

use super::*;

/// Shared with tests/test_shell_channel_protocol.py.
const FIXTURE: &str = include_str!("../../tests/fixtures/shell_channel_protocol.jsonl");
const HERE: &str = if cfg!(windows) { "windows" } else { "posix" };

fn cases(kind: &str) -> Vec<Value> {
    let found: Vec<Value> = FIXTURE
        .lines()
        .map(|l| serde_json::from_str::<Value>(l).expect("fixture line is JSON"))
        .filter(|c| c["case"] == kind)
        .collect();
    assert!(!found.is_empty(), "no {kind} case in the fixture");
    found
}

fn line_of(case: &Value) -> &[u8] {
    case["line"].as_str().expect("a line").as_bytes()
}

#[test]
fn the_line_limit_and_shutdown_match_the_server() {
    assert_eq!(cases("limit")[0]["max_line_bytes"], MAX_LINE_BYTES);
    let shutdown = &cases("shutdown")[0];
    assert_eq!(SHUTDOWN_LINE, [line_of(shutdown), b"\n"].concat());
}

#[test]
fn server_requests_parse() {
    for case in cases("request") {
        let Some(Incoming::Dialog(got)) = parse_line(line_of(&case)) else {
            panic!("not a dialog: {case}");
        };
        let mut want = case["want"].clone();
        want["id"] = 1.into();
        assert_eq!(got, serde_json::from_value(want).unwrap());
    }
}

#[test]
fn replies_encode_to_the_servers_lines() {
    for case in cases("reply") {
        if case["platform"].as_str().is_some_and(|p| p != HERE) {
            continue;
        }
        let reply = match case["error"].as_str() {
            Some(error) => Reply::Failed {
                id: 7,
                error: error.into(),
            },
            None => {
                let paths: Option<Vec<PathBuf>> =
                    serde_json::from_value(case["paths"].clone()).unwrap();
                reply_for(7, paths)
            }
        };
        assert_eq!(encode_reply(&reply), [line_of(&case), b"\n"].concat());
    }
}

#[test]
fn junk_and_unknown_ops_are_ignored() {
    for case in cases("shell_ignores") {
        assert_eq!(parse_line(line_of(&case)), None, "{case}");
    }
    assert_eq!(parse_line(b"\xff\xfe"), None);
    assert_eq!(parse_line(&b"[".repeat(100_000)), None);
}

#[test]
fn a_dialog_request_it_cannot_read_is_still_answered() {
    let line = br#"{"id": 3, "op": "dialog", "kind": "colour"}"#;
    assert_eq!(parse_line(line), Some(Incoming::Invalid { id: 3 }));
}

#[test]
fn over_long_lines_are_dropped_and_reading_goes_on() {
    let input = b"ok\n0123456789\n12345678\n123456789\nlast\npartial";
    // A tiny buffer, so lines arrive in pieces.
    let reader = BufReader::with_capacity(3, Cursor::new(input));
    let mut lines = Vec::new();
    read_lines(reader, 8, |l| lines.push(l.to_vec()));
    assert_eq!(lines, [&b"ok"[..], b"12345678", b"last"]);
}

#[test]
fn a_reply_the_server_would_drop_becomes_an_error() {
    let reply = Reply::Chosen {
        id: 4,
        paths: Some(vec!["x".repeat(MAX_LINE_BYTES)]),
    };
    let line = encode_reply(&reply);
    let value: Value = serde_json::from_slice(&line).unwrap();
    assert_eq!(value["id"], 4);
    assert!(value["error"].is_string());
}

fn absolute(name: &str) -> PathBuf {
    PathBuf::from(if cfg!(windows) { "C:\\" } else { "/" }).join(name)
}

#[cfg(unix)]
fn not_unicode() -> PathBuf {
    use std::os::unix::ffi::OsStringExt;
    absolute("").join(std::ffi::OsString::from_vec(vec![b'a', 0xff]))
}

#[cfg(windows)]
fn not_unicode() -> PathBuf {
    use std::os::windows::ffi::OsStringExt;
    absolute("").join(std::ffi::OsString::from_wide(&[0x61, 0xd800]))
}

#[test]
fn a_path_that_is_not_unicode_or_absolute_fails_the_reply() {
    for bad in [not_unicode(), PathBuf::from("relative.csv")] {
        let reply = reply_for(1, Some(vec![absolute("good.csv"), bad]));
        assert!(matches!(reply, Reply::Failed { id: 1, .. }), "{reply:?}");
    }
    assert_eq!(
        reply_for(1, Some(Vec::new())),
        Reply::Chosen { id: 1, paths: None }
    );
}

fn filter(name: &str, extensions: &[&str]) -> Filter {
    Filter {
        name: name.into(),
        extensions: extensions.iter().map(|e| e.to_string()).collect(),
    }
}

#[test]
fn filters_keep_any_file_reachable_on_every_os() {
    let typed = filter("FermiViewer project", &["fvp", "json"]);
    let any = filter("All files", &["*"]);
    let both = [typed.clone(), any.clone()];
    for os in [Os::Linux, Os::Windows] {
        assert_eq!(dialog_filters(Kind::Open, &both, os), both);
        assert_eq!(dialog_filters(Kind::Save, &both, os), both);
        // A catch-all is never first (Windows takes a default extension).
        let reversed = [any.clone(), typed.clone()];
        assert_eq!(dialog_filters(Kind::Open, &reversed, os), both);
        let mixed = [filter("Data", &["csv", "*"])];
        let want: Vec<Filter> = if os == Os::Windows {
            vec![]
        } else {
            vec![filter("Data", &["*"])]
        };
        assert_eq!(dialog_filters(Kind::Open, &mixed, os), want);
    }
    assert_eq!(dialog_filters(Kind::Open, &both, Os::Mac), []);
    assert_eq!(
        dialog_filters(Kind::Save, &both, Os::Mac),
        std::slice::from_ref(&typed)
    );
    let typed_only = std::slice::from_ref(&typed);
    assert_eq!(dialog_filters(Kind::Open, typed_only, Os::Mac), typed_only);
    assert_eq!(dialog_filters(Kind::Folder, &both, Os::Linux), []);
}

#[test]
fn requests_are_answered_in_turn_through_failures() {
    let (requests, queue) = channel();
    let mut input = Vec::new();
    for case in cases("request") {
        input.extend_from_slice(line_of(&case));
        input.extend_from_slice(b"\nnoise\n");
    }
    input.extend_from_slice(b"{\"id\": 9, \"op\": \"dialog\"}\n");
    pump(Cursor::new(input), requests, |_| {});
    let mut sent = Vec::new();
    serve(
        queue,
        |request| match request.kind {
            Kind::Open => Ok(None),
            Kind::Save => Err("no".into()),
            Kind::Folder => panic!("the app is exiting"),
        },
        |line| sent.extend_from_slice(line),
    );
    assert_eq!(
        String::from_utf8(sent).unwrap(),
        "{\"id\":1,\"paths\":null}\n\
         {\"id\":1,\"error\":\"no\"}\n\
         {\"id\":1,\"error\":\"the file dialog failed\"}\n\
         {\"id\":9,\"error\":\"the shell did not understand the dialog request\"}\n"
    );
}

#[test]
fn stopping_asks_then_waits_then_kills() {
    let grace = SHUTDOWN_GRACE;
    let late = grace + Duration::from_millis(1);
    let short = Duration::from_secs(1);
    assert_eq!(
        stop_step(false, false, Duration::ZERO, grace),
        StopStep::Ask
    );
    assert_eq!(stop_step(true, false, short, grace), StopStep::Wait);
    assert_eq!(stop_step(true, false, grace, grace), StopStep::Kill);
    assert_eq!(stop_step(true, false, late, grace), StopStep::Kill);
    assert_eq!(stop_step(true, true, short, grace), StopStep::Done);
    // Already gone: nothing is written and nothing is killed.
    assert_eq!(stop_step(false, true, late, grace), StopStep::Done);
}

/// A real child that never reads its stdin is killed after the grace period.
#[cfg(unix)]
#[test]
fn a_server_that_ignores_the_request_is_killed() {
    let mut child = std::process::Command::new("sleep")
        .arg("60")
        .stdin(std::process::Stdio::piped())
        .spawn()
        .expect("sleep");
    let stdin: Pipe = Arc::new(Mutex::new(child.stdin.take()));
    let started = Instant::now();
    Sidecar { child, stdin }.stop(Duration::from_millis(200));
    assert!(started.elapsed() >= Duration::from_millis(200));
    assert!(started.elapsed() < Duration::from_secs(30));
}

#[test]
fn close_guard_notices_parse() {
    for case in cases("notice") {
        let want: Notice = serde_json::from_value(case["want"].clone()).unwrap();
        assert_eq!(
            parse_line(line_of(&case)),
            Some(Incoming::Notice(want)),
            "{case}"
        );
    }
}

#[test]
fn notices_are_delivered_past_the_dialog_queue_and_eof_is_reported() {
    let (requests, queue) = channel();
    let mut input = Vec::new();
    for case in cases("notice") {
        input.extend_from_slice(line_of(&case));
        input.push(b'\n');
    }
    let seen = std::cell::RefCell::new(Vec::new());
    pump(Cursor::new(input), requests, |n| seen.borrow_mut().push(n));
    assert_eq!(
        seen.into_inner(),
        [
            Notice::Guard { armed: true },
            Notice::Guard { armed: false },
            Notice::Ack,
            Notice::Decision {
                close: true,
                seq: Some(2),
            },
            Notice::Decision {
                close: false,
                seq: Some(1),
            },
            Notice::Gone,
        ]
    );
    assert!(queue.try_recv().is_err());
}

#[test]
fn a_decision_without_a_number_parses_as_unnumbered() {
    // The guard refuses it (close_guard.rs); it is not junk on the wire.
    assert_eq!(
        parse_line(br#"{"op": "close_decision", "close": true}"#),
        Some(Incoming::Notice(Notice::Decision {
            close: true,
            seq: None,
        }))
    );
}

/// POST a JSON body to the real server the way the page does.
fn post(port: u16, token: &str, path: &str, body: &str) -> String {
    use std::io::Read;

    let request = format!(
        "POST {path} HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\n\
         Origin: http://127.0.0.1:{port}\r\nX-FermiViewer-Token: {token}\r\n\
         Content-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    );
    let mut stream = std::net::TcpStream::connect(("127.0.0.1", port)).expect("connect");
    stream.write_all(request.as_bytes()).expect("send");
    let mut response = String::new();
    stream.read_to_string(&mut response).expect("read");
    response
}

/// The Rust channel against the real Python server over real pipes, with the
/// dialog itself faked. Then the close guard end to end: this test is the
/// page (it posts to the window routes), the real server forwards, the real
/// pump delivers and the real guard (`close_guard::Held`) decides. Only the
/// window and the script that asks the page are missing. Needs a Python that can import fermiviewer, so it is
/// run by hand, from src-tauri (the path must be absolute: the server is
/// started in the repo root):
///
///   FV_TEST_PYTHON="$PWD/../.venv/bin/python" cargo test --locked -- --ignored real_sidecar
#[test]
#[ignore = "needs a Python environment with fermiviewer; run by hand"]
fn a_real_sidecar_is_served_and_stopped_gracefully() {
    use std::process::Command;

    use crate::close_guard::{Action, Event, Held, Intent};

    let python = std::env::var("FV_TEST_PYTHON").expect("set FV_TEST_PYTHON");
    let port = crate::pick_free_port().expect("a free port");
    let token = "t".repeat(43);
    // Started and attached the way main.rs does it; only the dialog is faked.
    let mut command = Command::new(python);
    command
        .args(["-m", "fermiviewer"])
        .current_dir(crate::repo_root());
    let child = crate::start_server(command, port, &token).expect("the server starts");
    let picked = absolute("picked µ.fvp");
    let answer = picked.clone();
    let (noticed, on_noticed) = channel();
    let sidecar = Sidecar::attach_with(
        child,
        move |request| {
            assert_eq!(
                (request.kind, request.title.as_str()),
                (Kind::Open, "Open Project")
            );
            Ok(Some(vec![answer.clone()]))
        },
        move |notice| {
            let _ = noticed.send(notice);
        },
    );
    assert!(crate::wait_for_health(Duration::from_secs(120), port));

    let response = post(
        port,
        &token,
        "/api/desktop/dialog",
        r#"{"kind":"open-project"}"#,
    );
    assert!(response.starts_with("HTTP/1.1 200"), "{response}");
    let json: Value = serde_json::from_str(response.split("\r\n\r\n").nth(1).unwrap()).unwrap();
    assert_eq!(json["paths"][0], picked.to_str().unwrap());

    // The close guard. `page` posts one of the page's messages and feeds the
    // notice that comes out of the pipe to the guard, as close_flow.rs does.
    let mut guard = Held::default();
    let page = |guard: &mut Held, name: &str, body: &str| -> Action {
        let response = post(port, &token, &format!("/api/desktop/window/{name}"), body);
        assert!(response.starts_with("HTTP/1.1 200"), "{response}");
        assert!(response.ends_with(r#"{"ok":true}"#), "{response}");
        let notice = on_noticed
            .recv_timeout(Duration::from_secs(30))
            .expect("the notice crossed the pipe");
        guard.feed(match notice {
            Notice::Guard { armed } => Event::Guard { armed },
            Notice::Ack => Event::Ack,
            Notice::Decision { close, seq } => Event::Decision { close, seq },
            Notice::Gone => Event::PageGone,
        })
    };
    let now = Instant::now();
    // Unarmed (the preference is off): a close goes ahead, as before.
    assert_eq!(
        Held::default().request(Intent::Exit, now),
        Action::Proceed(Intent::Exit)
    );
    // Armed: the close is held and the page is asked, with a number.
    assert_eq!(
        page(&mut guard, "close_guard", r#"{"armed":true}"#),
        Action::Nothing
    );
    assert_eq!(guard.request(Intent::Exit, now), Action::Ask(1));
    assert_eq!(guard.sent(1, true), Action::Nothing);
    assert_eq!(page(&mut guard, "close_ack", "{}"), Action::Nothing);
    // Cancel: the window stays, and the guard is armed again.
    assert_eq!(
        page(&mut guard, "close_decision", r#"{"close":false,"seq":1}"#),
        Action::Nothing
    );
    // Closed again; and once more, but that request does not reach the page.
    assert_eq!(guard.request(Intent::Exit, now), Action::Ask(2));
    assert_eq!(guard.sent(2, true), Action::Nothing);
    assert_eq!(page(&mut guard, "close_ack", "{}"), Action::Nothing);
    assert_eq!(guard.request(Intent::Exit, now), Action::Ask(3));
    assert_eq!(guard.sent(3, false), Action::Nothing);
    // An answer to the first request, or to the one the page never got, or
    // one without a number (refused by the route itself), closes nothing.
    for stale in [r#"{"close":true,"seq":1}"#, r#"{"close":true,"seq":3}"#] {
        assert_eq!(page(&mut guard, "close_decision", stale), Action::Nothing);
    }
    let refused = post(
        port,
        &token,
        "/api/desktop/window/close_decision",
        r#"{"close":true}"#,
    );
    assert!(refused.starts_with("HTTP/1.1 422"), "{refused}");
    // The answer to the request the page does have: "Don't save".
    assert_eq!(
        page(&mut guard, "close_decision", r#"{"close":true,"seq":2}"#),
        Action::Proceed(Intent::Exit)
    );

    let started = Instant::now();
    sidecar.stop(SHUTDOWN_GRACE);
    // It left by itself: a kill only happens once the whole grace has passed.
    assert!(
        started.elapsed() < SHUTDOWN_GRACE,
        "{:?}",
        started.elapsed()
    );
}
