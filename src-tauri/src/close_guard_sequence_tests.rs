// Whole sequences through `Held` (the guard with its numbering and its ledger
// of requests on their way), read from tests/fixtures/close_guard_sequences.jsonl.
// The page's tests run the same file against their model of this shell
// (frontend/src/test/fakeShell.ts), so that model cannot drift from the rules
// here. Each step names what happens, the action expected back and, where it
// says so, the state the guard is then in and the number it holds.

use serde_json::Value;

use super::*;

const FIXTURE: &str = include_str!("../../tests/fixtures/close_guard_sequences.jsonl");

fn describe(action: Action) -> String {
    match action {
        Action::Nothing => "nothing".into(),
        Action::Proceed(Intent::Exit) => "proceed exit".into(),
        Action::Proceed(Intent::Update) => "proceed update".into(),
        Action::Ask(seq) => format!("ask {seq}"),
        Action::NotResponding => "not responding".into(),
    }
}

fn phase(state: State) -> &'static str {
    match state {
        State::Disarmed => "disarmed",
        State::Armed => "armed",
        State::Asked {
            deadline: Some(_), ..
        } => "asked",
        State::Asked { deadline: None, .. } => "silent",
        State::Acknowledged { .. } => "acknowledged",
        State::Closing => "closing",
    }
}

fn run(case: &Value) {
    let name = case["name"].as_str().expect("a name");
    let start = Instant::now();
    let mut at = 0;
    let mut held = Held::default();
    for (index, step) in case["steps"].as_array().expect("steps").iter().enumerate() {
        if let Some(ms) = step["at"].as_u64() {
            at = ms;
        }
        let now = start + Duration::from_millis(at);
        let flag = |key: &str| step[key].as_bool().expect(key);
        let action = match step["do"].as_str().expect("do") {
            "guard" => held.feed(Event::Guard {
                armed: flag("armed"),
            }),
            "gone" => held.feed(Event::PageGone),
            "close" => {
                let intent = match step["intent"].as_str() {
                    Some("update") => Intent::Update,
                    _ => Intent::Exit,
                };
                held.request(intent, now)
            }
            "sent" => held.sent(step["seq"].as_u64().expect("seq"), flag("ok")),
            "ack" => held.feed(Event::Ack),
            "decision" => held.feed(Event::Decision {
                close: flag("close"),
                seq: step["seq"].as_u64(),
            }),
            "tick" => held.feed(Event::Tick { now }),
            "override" => held.feed(Event::Override {
                close: flag("close"),
            }),
            other => panic!("{name}: unknown step {other}"),
        };
        let here = format!("{name}, step {index}: {step}");
        assert_eq!(
            describe(action),
            step["want"].as_str().expect("want"),
            "{here}"
        );
        if let Some(want) = step["state"].as_str() {
            assert_eq!(phase(held.state()), want, "{here}");
            assert_eq!(held_seq(held.state()), step["held"].as_u64(), "{here}");
        }
    }
}

#[test]
fn every_sequence_in_the_fixture() {
    let cases: Vec<Value> = FIXTURE
        .lines()
        .map(|l| serde_json::from_str(l).expect("fixture line is JSON"))
        .collect();
    assert!(cases.len() >= 30, "the fixture was cut short");
    for case in &cases {
        run(case);
    }
}

#[test]
fn numbers_only_grow_and_survive_disarming() {
    let now = Instant::now();
    let mut held = Held::default();
    let mut seen = Vec::new();
    for round in 0..3 {
        held.feed(Event::Guard { armed: true });
        for _ in 0..2 {
            if let Action::Ask(seq) = held.request(Intent::Exit, now) {
                seen.push(seq);
                held.sent(seq, round != 1);
            }
        }
        held.feed(Event::Guard { armed: false });
    }
    assert_eq!(seen, [1, 2, 3, 4, 5, 6]);
}
