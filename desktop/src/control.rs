use crate::{
    capture::{Bounds, ImagePoint, ScreenPoint},
    protocol::*,
};
use anyhow::Result;
use std::collections::HashSet;
use std::time::{Duration, Instant};

pub enum Input<'a> {
    Click(ScreenPoint),
    Text(&'a str),
    Press(&'a Key),
    Scroll(ScreenPoint, i16),
}
impl Action {
    pub fn relevant_content(&self, mode: Mode, full: u64, page: u64) -> u64 {
        if mode == Mode::Background && matches!(self, Self::PressKey { key } if key.is_arrow()) {
            page
        } else {
            full
        }
    }
}
pub struct Task {
    pub id: String,
    pub mode: Mode,
    pub granted: bool,
    pub ready: bool,
    start: Instant,
    stable_geometry: Option<u64>,
    seen: Option<Reference>,
    ids: HashSet<String>,
    count: usize,
    stale_left: u8,
}
impl Task {
    pub fn new(id: String, mode: Mode) -> Self {
        Self {
            id,
            mode,
            granted: true,
            ready: false,
            start: Instant::now(),
            stable_geometry: None,
            seen: None,
            ids: HashSet::new(),
            count: 0,
            stale_left: 3,
        }
    }
    // A missing frame is never permission to act in either input mode.
    pub fn accepts_sample(&self, focus: Option<bool>) -> bool {
        focus.is_some_and(|focused| self.mode != Mode::Control || focused)
    }
    // Background tolerates other applications taking focus, but the window
    // behind them must still be capturable after the first observation.
    pub fn lost_target(&self, focus: Option<bool>) -> bool {
        self.mode == Mode::Background && self.seen.is_some() && focus.is_none()
    }
    pub fn live(&self, focus: bool) -> bool {
        self.start.elapsed() < Duration::from_secs(if self.ready { 300 } else { 30 })
            && (!self.ready || self.accepts_sample(Some(focus)))
    }
    // Before any application is opened there is no window to focus or capture.
    pub fn can_start(&mut self, focus: Option<bool>, geometry: u64, target: bool) -> bool {
        if !target {
            return true;
        }
        if self.mode == Mode::Observe {
            return focus.is_some();
        }
        // A focus transition can move the window. Wait for two matching
        // valid captures before starting the first inference.
        if !self.granted || !self.accepts_sample(focus) {
            self.stable_geometry = None;
            return false;
        }
        self.stable_geometry.replace(geometry) == Some(geometry)
    }
    // A stale input is not sent. The model gets the fresh image and decides again,
    // up to three times per task. Returns false once that allowance is spent.
    pub fn recover(&mut self) -> bool {
        if self.stale_left == 0 {
            return false;
        }
        self.stale_left -= 1;
        true
    }
    pub fn observed(&mut self, reference: Reference) {
        self.seen = Some(reference)
    }
    // Authorizes opening one allowlisted application. No reference is needed
    // because the target window does not exist yet or is about to be replaced.
    pub fn open(&mut self, id: &str, app: &str, allowed: &[String], active: bool) -> bool {
        if !active
            || !self.granted
            || !self.ready
            || self.mode == Mode::Observe
            || !self.live(true)
            || !id_ok(id)
            || self.ids.len() >= 100
            || self.count >= 50
            || !allowed.iter().any(|a| a.eq_ignore_ascii_case(app))
            || !self.ids.insert(id.to_owned())
        {
            return false;
        }
        self.count += 1;
        true
    }
    pub fn execute(
        &mut self,
        request: Request<'_>,
        inject: impl FnOnce(Input) -> Result<bool>,
    ) -> Result<bool> {
        let stale = request.stale(self.mode);
        let Request {
            id,
            action,
            reference,
            current,
            geometry,
            focus,
            active,
            ..
        } = request;
        if !active
            || !self.granted
            || !self.ready
            || !self.live(focus)
            || !id_ok(id)
            || self.ids.len() >= 100
            || !self.ids.insert(id.to_owned())
        {
            return Ok(false);
        }
        if matches!(action, Action::Observe {}) {
            return Ok(reference.is_none());
        }
        // Static content remains valid across samples, but only the exact last
        // observation may authorize a single event.
        let Some(r) = self.seen.take() else {
            return Ok(false);
        };
        if !self.accepts_sample(Some(focus))
            || Some(r) != reference
            || stale
            || current.sample < r.sample
            || self.count >= 50
            || self.mode == Mode::Observe
        {
            return Ok(false);
        }
        let point = |x, y| geometry.project(ImagePoint(x, y));
        let input = match action {
            Action::Click { x, y } => match point(*x, *y) {
                Some(p) => Input::Click(p),
                None => return Ok(false),
            },
            Action::OpenApp { .. } => return Ok(false),
            Action::PressKey { key }
                if self.mode != Mode::Background || *key == Key::Enter || key.is_arrow() =>
            {
                Input::Press(key)
            }
            Action::Scroll { amount }
                if self.mode != Mode::Background && (1..=5).contains(&amount.unsigned_abs()) =>
            {
                Input::Scroll(point(500, 500).unwrap(), *amount)
            }
            Action::TypeText { text }
                if (1..=64).contains(&text.chars().count())
                    && !text
                        .chars()
                        .any(|c| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}')) =>
            {
                Input::Text(text)
            }
            _ => return Ok(false),
        };
        self.count += 1;
        inject(input)
    }
}
pub struct Request<'a> {
    pub id: &'a str,
    pub action: &'a Action,
    pub reference: Option<Reference>,
    pub current: Reference,
    pub page_content: u64,
    pub geometry: Bounds,
    pub focus: bool,
    pub active: bool,
}
impl Request<'_> {
    pub fn stale(&self, mode: Mode) -> bool {
        let latest_change =
            self.action
                .relevant_content(mode, self.current.content, self.page_content);
        self.reference.is_some_and(|r| {
            r.geometry != self.current.geometry
                || !(latest_change..=self.current.content).contains(&r.content)
        })
    }
}
