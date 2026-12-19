use super::*;
use capture::{Bounds, ImagePoint, Sample, ScreenPoint, different};
use image::{Rgb, RgbImage};
const B: Bounds = Bounds {
    x: -640,
    y: -100,
    width: 401,
    height: 301,
    pixels: (802, 602),
};
const REF: Reference = Reference {
    sample: 4,
    content: 1,
    geometry: 2,
};
const CLICK: Action = Action::Click { x: 350, y: 720 };

#[test]
fn retina_and_dpi() {
    for scale in [1, 2] {
        let b = Bounds {
            pixels: (401 * scale, 301 * scale),
            ..B
        };
        for (x, y, a, z) in [
            (0, 0, -640, -100),
            (1000, 1000, -240, 200),
            (500, 500, -440, 50),
            (0, 1000, -640, 200),
            (1000, 0, -240, -100),
        ] {
            let ScreenPoint(i, j) = b.project(ImagePoint(x, y)).unwrap();
            assert_eq!((i, j), (a, z))
        }
        assert!(b.project(ImagePoint(1001, 99)).is_none());
    }
}
#[test]
fn change_detector() {
    let img = RgbImage::new(240, 320);
    let mut other = img.clone();
    assert!(!different(&img, &other));
    for i in 10..26 {
        other[(5, i)] = Rgb([255; 3]);
    }
    assert!(!different(&img, &other));
    for i in 5..10 {
        other[(i, 10)] = Rgb([255; 3]);
    }
    assert!(different(&img, &other));

    // A three-pixel-wide capital I has a solid stem but sparse edges.
    let mut glyph = img.clone();
    for y in 10..26 {
        glyph[(6, y)] = Rgb([255; 3]);
    }
    for x in 5..8 {
        glyph[(x, 10)] = Rgb([255; 3]);
        glyph[(x, 25)] = Rgb([255; 3]);
    }
    assert!(different(&img, &glyph));
}

#[test]
fn address_bar_blink_keeps_enter_valid_but_an_edit_blocks_it() {
    let sample = |rgb| Sample {
        bounds: B,
        focused: true,
        rgb,
    };
    let mut cap = Capture::default();
    let typed = RgbImage::new(240, 80);
    cap.update(sample(typed.clone()));
    let reference = cap.version;
    let mut t = task(Mode::Control);
    t.observed(reference);
    // Safari's scaled insertion point fades across 3–4 columns and can
    // straddle blocks. The model may take several blink cycles to respond.
    for (width, intensity) in [(3, 240), (3, 100), (2, 60), (4, 180), (3, 0)] {
        let mut frame = typed.clone();
        for y in 17..33 {
            for x in 11..11 + width {
                if width == 4 && x == 14 && y < 28 {
                    continue; // Only 53 of the 64 pixels cross the threshold.
                }
                frame[(x, y)] = Rgb([intensity; 3]);
            }
        }
        assert!(!cap.update(sample(frame)));
    }
    let enter = Action::PressKey { key: Key::Enter };
    let enter_request = |id, current| Request {
        id,
        action: &enter,
        reference: Some(reference),
        current,
        ..request()
    };
    assert!(
        t.execute(enter_request("a", cap.version), |input| {
            Ok(matches!(input, control::Input::Press(Key::Enter)))
        })
        .unwrap()
    );

    t.observed(reference);
    let mut edited = typed;
    for x in 11..14 {
        for y in 17..21 {
            edited[(x, y)] = Rgb([255; 3]);
        }
    }
    assert!(cap.update(sample(edited)));
    assert!(
        !t.execute(enter_request("b", cap.version), |_| panic!(
            "submitted a changed field"
        ))
        .unwrap()
    );
}
#[test]
fn movement_and_resize_invalidate_geometry() {
    let mut c = Capture::default();
    let sample = |bounds| Sample {
        bounds,
        focused: true,
        rgb: RgbImage::new(10, 10),
    };
    assert!(c.update(sample(B)));
    assert!(!c.update(sample(B)));
    assert!(c.update(sample(Bounds { x: 1, ..B })));
    assert!(c.update(sample(Bounds { width: 20, ..B })));
    assert_eq!(
        c.version,
        Reference {
            sample: 4,
            content: 3,
            geometry: 3
        }
    );
}
#[test]
fn focus_transition_waits_for_geometry_to_settle() {
    let mut t = Task::new("run".into(), Mode::Control);
    assert!(!t.can_start(Some(true), 1, true));
    assert!(!t.can_start(None, 1, true));
    assert!(t.live(false));
    assert!(!t.can_start(Some(true), 2, true));
    assert!(!t.can_start(Some(true), 3, true));
    assert!(!t.can_start(Some(false), 3, true));
    assert!(!t.can_start(Some(true), 3, true));
    assert!(t.can_start(Some(true), 3, true));
    t.ready = true;
    assert!(!t.live(false));
}

#[test]
fn stale_recovery_is_limited() {
    let mut t = task(Mode::Control);
    assert!(t.recover() && t.recover() && t.recover());
    assert!(!t.recover());
}

#[test]
fn tasks_without_a_window_start_at_once() {
    assert!(Task::new("a".into(), Mode::Control).can_start(None, 0, false));
    assert!(Task::new("b".into(), Mode::Observe).can_start(None, 0, false));
    assert!(Task::new("c".into(), Mode::Observe).can_start(Some(false), 1, true));
}

#[test]
fn open_app_needs_control_allowlist_and_a_fresh_id() {
    let allowed = vec!["Calculator".to_string()];
    assert!(!task(Mode::Observe).open("a", "Calculator", &allowed, true));
    assert!(!task(Mode::Control).open("a", "TextEdit", &allowed, true));
    assert!(!task(Mode::Control).open("a", "../Calculator", &allowed, true));
    assert!(!task(Mode::Control).open("a", "Calculator", &allowed, false));
    assert!(!Task::new("u".into(), Mode::Control).open("a", "Calculator", &allowed, true));
    let mut t = task(Mode::Control);
    assert!(t.open("a", "calculator", &allowed, true));
    assert!(!t.open("a", "Calculator", &allowed, true));
    let open = Action::OpenApp {
        app: "Calculator".into(),
    };
    let req = Request {
        action: &open,
        reference: None,
        ..request()
    };
    assert!(!task(Mode::Control).execute(req, |_| panic!()).unwrap());
}

#[test]
fn discarded_capture_invalidates_click_even_if_window_returns() {
    let mut cap = Capture::default();
    let sample = || Sample {
        bounds: B,
        focused: true,
        rgb: RgbImage::new(10, 10),
    };
    cap.update(sample());
    let old = cap.version;
    let mut t = task(Mode::Control);
    t.observed(old);
    cap.invalidate();
    assert!(cap.last.is_none());
    assert!(cap.update(sample()));
    assert!(cap.version.geometry > old.geometry);
    let req = Request {
        reference: Some(old),
        current: cap.version,
        ..request()
    };
    assert!(!t.execute(req, |_| panic!("injected stale click")).unwrap());
}

fn task(mode: Mode) -> Task {
    let mut t = Task::new("r".into(), mode);
    t.ready = true;
    t.granted = true;
    t.observed(REF);
    t
}
fn request() -> Request<'static> {
    Request {
        id: "a",
        action: &CLICK,
        reference: Some(REF),
        current: Reference { sample: 501, ..REF },
        page_content: REF.content,
        geometry: B,
        focus: true,
        active: true,
    }
}
#[test]
fn rejected_never_injects() {
    for req in [
        Request {
            active: false,
            ..request()
        },
        Request {
            focus: false,
            ..request()
        },
        Request {
            reference: None,
            ..request()
        },
        Request {
            current: Reference { geometry: 3, ..REF },
            ..request()
        },
        Request {
            current: Reference { content: 8, ..REF },
            ..request()
        },
        Request {
            action: &Action::Click { x: 1001, y: 3 },
            ..request()
        },
    ] {
        assert!(
            !task(Mode::Control)
                .execute(req, |_| panic!("injected"))
                .unwrap()
        )
    }
    assert!(
        !task(Mode::Observe)
            .execute(request(), |_| panic!())
            .unwrap()
    );
    let mut t = task(Mode::Control);
    t.granted = false;
    assert!(!t.execute(request(), |_| panic!()).unwrap());
}
#[test]
fn static_and_duplicate() {
    let mut t = task(Mode::Control);
    let mut calls = 0;
    assert!(
        t.execute(request(), |_| {
            calls += 1;
            Ok(true)
        })
        .unwrap()
    );
    t.observed(REF);
    assert!(!t.execute(request(), |_| panic!()).unwrap());
    assert_eq!(calls, 1);
}
#[test]
fn input_limits() {
    for text in ["line\nbreak", "\t", "", &"a".repeat(65)] {
        let a = Action::TypeText {
            text: text.to_owned(),
        };
        assert!(
            !task(Mode::Control)
                .execute(
                    Request {
                        action: &a,
                        ..request()
                    },
                    |_| panic!()
                )
                .unwrap()
        );
    }
    let a = Action::TypeText {
        text: "¡Sí!".into(),
    };
    assert!(
        task(Mode::Control)
            .execute(
                Request {
                    action: &a,
                    ..request()
                },
                |_| Ok(true)
            )
            .unwrap()
    );
    let mut t = task(Mode::Control);
    for i in 0..51 {
        t.observed(REF);
        assert_eq!(
            t.execute(
                Request {
                    id: &i.to_string(),
                    ..request()
                },
                |_| Ok(true)
            )
            .unwrap(),
            i < 50
        );
    }
}
#[test]
fn shared_wire() {
    let order: Order =
        serde_json::from_str(include_str!("../../protocol/fixtures/click.json")).unwrap();
    let Command::Action {
        action, reference, ..
    } = order.cmd
    else {
        panic!()
    };
    assert_eq!(action, CLICK);
    assert_eq!(reference, Some(REF));
    let f = Frame {
        v: 1,
        session_id: "s",
        kind: "frame",
        width: 400,
        height: 200,
        reference: Reference {
            sample: 5,
            content: 2,
            geometry: 2,
        },
        receipt: Some(Receipt {
            action_id: "a",
            run_id: "r",
            elapsed_ms: 82,
            outcome: "changed",
        }),
    };
    assert_eq!(
        serde_json::to_value(f).unwrap(),
        serde_json::from_str::<serde_json::Value>(include_str!(
            "../../protocol/fixtures/frame.json"
        ))
        .unwrap()
    );
    assert!(
        serde_json::from_str::<Order>(include_str!("../../protocol/fixtures/stale.json")).is_err()
    );
}

#[test]
fn background_is_explicit_and_never_uses_global_commands() {
    let mode: Mode = serde_json::from_str(r#""background""#).unwrap();
    let mut t = Task::new("run".into(), mode);
    assert!(!t.can_start(None, 1, true));
    assert!(!t.can_start(Some(false), 1, true));
    assert!(t.can_start(Some(false), 1, true));
    assert!(!t.accepts_sample(None));
    assert!(!t.lost_target(None));
    t.ready = true;
    assert!(t.live(false));
    assert!(!t.open("bad", "Other", &["Calculator".into()], true));
    assert!(t.open("good", "Calculator", &["Calculator".into()], true));
    assert_eq!(
        native::command(mode, "open Calculator").unwrap(),
        "bg open Calculator"
    );
    assert_eq!(
        native::command(Mode::Control, "click 1 2").unwrap(),
        "click 1 2"
    );
    assert!(native::command(Mode::Observe, "enter").is_err());
    t.observed(REF);
    assert!(!t.lost_target(Some(false)));
    assert!(t.lost_target(None));
    let req = Request {
        focus: false,
        ..request()
    };
    assert!(
        t.execute(req, |input| {
            let control::Input::Click(ScreenPoint(x, y)) = input else {
                panic!("expected click")
            };
            assert_eq!(
                native::command(mode, &format!("click {x} {y}")).unwrap(),
                "bg click -500 116"
            );
            Ok(true)
        })
        .unwrap()
    );
    assert!(
        !t.execute(
            Request {
                id: "second",
                focus: false,
                ..request()
            },
            |_| panic!("reused observation")
        )
        .unwrap()
    );
}

#[test]
fn background_rejects_stale_unsafe_or_unavailable_input() {
    let reject = |req| {
        assert!(
            !task(Mode::Background)
                .execute(req, |_| panic!("unexpected input"))
                .unwrap()
        )
    };
    reject(Request {
        current: Reference { content: 9, ..REF },
        focus: false,
        ..request()
    });
    reject(Request {
        current: Reference { geometry: 9, ..REF },
        focus: false,
        ..request()
    });
    reject(Request {
        active: false,
        ..request()
    });
    reject(Request {
        action: &Action::Scroll { amount: 1 },
        ..request()
    });
    reject(Request {
        action: &Action::PressKey { key: Key::Delete },
        ..request()
    });
    assert!(
        task(Mode::Background)
            .execute(
                Request {
                    focus: false,
                    action: &Action::PressKey { key: Key::Enter },
                    ..request()
                },
                |input| Ok(matches!(input, control::Input::Press(Key::Enter)))
            )
            .unwrap()
    );
}

#[test]
fn background_arrows_use_scoped_commands_and_require_fresh_frames() {
    for name in ["up", "down", "left", "right"] {
        let action: Action =
            serde_json::from_value(serde_json::json!({"kind":"press_key", "key":name})).unwrap();
        let mut t = task(Mode::Background);
        let req = Request {
            action: &action,
            focus: false,
            ..request()
        };
        assert!(
            t.execute(req, |input| {
                let control::Input::Press(key) = input else {
                    panic!("expected a key")
                };
                assert!(key.is_arrow());
                assert_eq!(
                    native::command(Mode::Background, &format!("{key:?}").to_lowercase()).unwrap(),
                    format!("bg {name}")
                );
                Ok(true)
            })
            .unwrap()
        );
        assert!(
            !t.execute(
                Request {
                    id: "next",
                    action: &action,
                    focus: false,
                    ..request()
                },
                |_| panic!("reused frame")
            )
            .unwrap()
        );
        assert!(
            !task(Mode::Observe)
                .execute(
                    Request {
                        action: &action,
                        ..request()
                    },
                    |_| panic!("sent in observe mode")
                )
                .unwrap()
        );
    }
}

#[test]
fn moving_margins_only_allow_background_arrows_on_an_unchanged_page() {
    let mut cap = Capture::default();
    let mut img = RgbImage::new(520, 338);
    let sample = |img: &RgbImage| Sample {
        bounds: B,
        focused: false,
        rgb: img.clone(),
    };
    cap.update(sample(&img));
    let seen = cap.version;
    let arrow = Action::PressKey { key: Key::Left };
    let allowed = |cap: &Capture, mode, action: &Action, reference| {
        let mut t = task(mode);
        t.observed(seen);
        let req = Request {
            action,
            reference: Some(reference),
            current: cap.version,
            page_content: cap.page_content,
            ..request()
        };
        t.execute(req, |_| Ok(true)).unwrap()
    };
    // Two sidebars and a bottom banner keep changing during inference.
    for (x, y) in [(50, 80), (460, 270), (260, 310)] {
        for dx in 0..20 {
            img[(x + dx, y)] = Rgb([255; 3]);
        }
        assert!(cap.update(sample(&img)));
        assert!(cap.version.content > seen.content);
        assert_eq!(cap.page_content, seen.content);
        assert!(allowed(&cap, Mode::Background, &arrow, seen));
    }
    assert!(!allowed(&cap, Mode::Control, &arrow, seen));
    assert!(!allowed(&cap, Mode::Background, &CLICK, seen));
    let enter = Action::PressKey { key: Key::Enter };
    assert!(!allowed(&cap, Mode::Background, &enter, seen));
    assert!(!allowed(&cap, Mode::Background, &arrow, cap.version));

    // A tile change, a browser tab change and a geometry change each block it.
    for (x, y) in [(210, 150), (30, 12)] {
        let mut changed = img.clone();
        for dx in 0..20 {
            changed[(x + dx, y)] = Rgb([255; 3]);
        }
        let mut other = Capture::default();
        other.update(sample(&img));
        other.update(sample(&changed));
        assert!(!allowed(&other, Mode::Background, &arrow, seen));
        other.update(sample(&img));
        assert!(!allowed(&other, Mode::Background, &arrow, seen));
    }
    cap.invalidate();
    cap.update(sample(&img));
    assert!(!allowed(&cap, Mode::Background, &arrow, seen));
}

#[test]
fn background_arrows_follow_a_square_panel_in_both_window_layouts() {
    // Abstract panels with rounded corners, no game-specific pixels.
    for (w, h, x, y, side) in [(480, 502, 204, 106, 246), (640, 415, 212, 80, 216)] {
        let mut img = RgbImage::new(w, h);
        for col in x..x + side {
            for row in y..y + side {
                if (x + 8..x + side - 8).contains(&col) || (y + 8..y + side - 8).contains(&row) {
                    img[(col, row)] = Rgb([120; 3]);
                }
            }
        }
        let sample = |rgb| Sample {
            bounds: B,
            focused: false,
            rgb,
        };
        let mut cap = Capture::default();
        cap.update(sample(img.clone()));
        let seen = cap.version;
        // A sidebar inside the old central crop, a floating video and a footer.
        for (col, row) in [(w * 3 / 10, h / 2), (w * 3 / 4, h * 4 / 5), (w / 2, h - 20)] {
            for dx in 0..15 {
                img[(col + dx, row)] = Rgb([255; 3]);
            }
            assert!(cap.update(sample(img.clone())));
            assert_eq!(cap.page_content, seen.content);
        }
        // The rightmost tile in a narrow layout lies outside the old crop.
        for (col, row) in [(x + side - 24, y + side - 24), (w / 2, 20)] {
            for dx in 0..12 {
                img[(col + dx, row)] = Rgb([255; 3]);
            }
            assert!(cap.update(sample(img.clone())));
            assert_eq!(cap.page_content, cap.version.content);
        }
        assert!(cap.update(sample(RgbImage::new(w, h))));
        assert_eq!(cap.page_content, cap.version.content);
    }
}
