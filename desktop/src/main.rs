mod capture;
mod control;
mod native;
mod network;
mod protocol;

use anyhow::{Result, ensure};
use capture::Capture;
use control::{Request, Task};
use native::Window;
use network::Link;
use protocol::*;
use std::{
    collections::HashSet,
    thread,
    time::{Duration, Instant},
};

fn allowed_apps() -> Result<Vec<String>> {
    let raw = std::env::var("ALLOWED_APPS").unwrap_or_else(|_| "Calculator,TextEdit,Safari".into());
    let apps: Vec<String> = raw.split(',').map(|a| a.trim().to_owned()).collect();
    ensure!(
        (1..=16).contains(&apps.len())
            && apps.iter().all(|a| (1..=64).contains(&a.len())
                && !a.contains(['/', '\\'])
                && !a.contains("..")
                && !a.chars().any(char::is_control)),
        "Invalid ALLOWED_APPS"
    );
    Ok(apps)
}
fn option(name: &str, default: u32, max: u32) -> Result<u32> {
    let value = std::env::var(name).map_or(Ok(default), |s| s.parse())?;
    ensure!((1..=max).contains(&value), "Invalid {name}");
    Ok(value)
}
struct Client {
    win: Window,
    link: Link,
    cap: Capture,
    width: u32,
    quality: u8,
    apps: Vec<String>,
}
impl Client {
    fn sample(&mut self) -> Result<Option<bool>> {
        let Some(sample) = self.win.sample(self.width)? else {
            self.cap.invalidate();
            return Ok(None);
        };
        let focused = sample.focused;
        self.cap.update(sample);
        Ok(Some(focused))
    }
    fn preview(&self) -> Result<()> {
        self.link
            .frame(self.cap.packet(&self.link.sid, None, self.quality)?, false)
    }
    fn open(&mut self, t: &mut Task, id: &str, app: &str, start: Instant) -> Result<()> {
        let active = self.link.active(&t.id);
        if !t.open(id, app, &self.apps, active) || !self.win.open(t.mode, app)? {
            t.granted = false;
            return self.link.status(&t.id, "denied");
        }
        self.cap.invalidate();
        // A new window animates in and may never stop changing, like a browser start
        // page. Wait for steady geometry and, in foreground mode, focus.
        let (mut stable, mut last, mut available) = (0, None, false);
        let began = Instant::now();
        while stable < 3 && began.elapsed() < Duration::from_secs(8) {
            thread::sleep(Duration::from_millis(100));
            available = t.accepts_sample(self.sample()?);
            let geometry = available.then_some(self.cap.version.geometry);
            stable = if geometry.is_some() && geometry == last {
                stable + 1
            } else {
                0
            };
            last = geometry;
        }
        if !available || stable < 3 || !self.link.active(&t.id) {
            t.granted = false;
            return self.link.status(&t.id, "stale");
        }
        let receipt = Receipt {
            action_id: id,
            run_id: &t.id.clone(),
            outcome: "opened",
            elapsed_ms: start.elapsed().as_millis(),
        };
        t.observed(self.cap.version);
        self.link.frame(
            self.cap
                .packet(&self.link.sid, Some(receipt), self.quality)?,
            true,
        )?;
        println!("Opened {app} · sample {}", self.cap.version.sample);
        Ok(())
    }
    fn act(&mut self, t: &mut Task, cmd: Command) -> Result<()> {
        let Command::Action {
            action_id,
            reference,
            action,
        } = cmd
        else {
            unreachable!()
        };
        let start = Instant::now();
        if let Action::OpenApp { app } = &action {
            return self.open(t, &action_id, app, start);
        }
        // An observed or stale receipt uses this exact sample. Publishing a
        // preview first would put the same sample number on the wire twice.
        let previous_content = self.cap.version.content;
        let Some(focus) = self.sample()? else {
            t.granted = false;
            return self.link.status(&t.id, "stale");
        };
        let before = self.cap.version;
        let req = Request {
            id: &action_id,
            reference,
            action: &action,
            current: before,
            page_content: self.cap.page_content,
            geometry: self.cap.last.as_ref().unwrap().bounds,
            focus,
            active: self.link.active(&t.id),
        };
        let run_id = t.id.clone();
        let mode = t.mode;
        let stale = req.stale(mode);
        let mut unsupported = false;
        if !t.execute(req, |input| {
            if self.link.active(&run_id) {
                let click = matches!(input, control::Input::Click(_));
                let sent = self.win.send(mode, input)?;
                // Accessibility only presses buttons and selects fields. A
                // refused background click is recoverable: nothing was sent.
                unsupported = !sent && click && mode == Mode::Background;
                Ok(sent)
            } else {
                Ok(false)
            }
        })? {
            let outcome = if stale {
                Some("stale")
            } else if unsupported {
                Some("unsupported")
            } else {
                None
            };
            if let Some(outcome) = outcome
                && t.accepts_sample(Some(focus))
                && t.recover()
            {
                // Nothing was sent to the window. Return the image it shows now.
                t.observed(before);
                let receipt = Receipt {
                    action_id: &action_id,
                    run_id: &t.id.clone(),
                    outcome,
                    elapsed_ms: start.elapsed().as_millis(),
                };
                self.link.frame(
                    self.cap
                        .packet(&self.link.sid, Some(receipt), self.quality)?,
                    true,
                )?;
                println!("Sample {} · {outcome}, no input sent", before.sample);
                return Ok(());
            }
            println!(
                "Denied {} · mode {mode:?} · focus {focus} · active {} · stale {stale} · ready {} · granted {}",
                action_id,
                self.link.active(&run_id),
                t.ready,
                t.granted
            );
            t.granted = false;
            if before.content != previous_content {
                self.preview()?;
            }
            return self
                .link
                .status(&t.id, if stale { "stale" } else { "denied" });
        }
        let outcome = if matches!(action, Action::Observe {}) {
            "observed"
        } else {
            let mut stable = 0;
            let sent = Instant::now();
            // A page may paint a partial move before the tile animation begins.
            let arrow = matches!(&action, Action::PressKey { key } if key.is_arrow());
            let content = |cap: &Capture| {
                action.relevant_content(mode, cap.version.content, cap.page_content)
            };
            let initial = content(&self.cap);
            loop {
                thread::sleep(Duration::from_millis(40));
                if !self.link.active(&t.id) {
                    return Ok(());
                }
                let prev = content(&self.cap);
                let focus = self.sample()?;
                if !t.accepts_sample(focus) || self.cap.version.geometry != before.geometry {
                    t.granted = false;
                    if focus.is_some() {
                        self.preview()?;
                    }
                    return self.link.status(&t.id, "paused");
                }
                stable = if content(&self.cap) == prev {
                    stable + 1
                } else {
                    0
                };
                if (content(&self.cap) != initial
                    && stable >= 2
                    && (!arrow || sent.elapsed() >= Duration::from_millis(300)))
                    || sent.elapsed() > Duration::from_millis(850)
                {
                    break;
                }
            }
            if content(&self.cap) == initial {
                "unchanged"
            } else {
                "changed"
            }
        };
        let receipt = Receipt {
            action_id: &action_id,
            run_id: &run_id,
            outcome,
            elapsed_ms: start.elapsed().as_millis(),
        };
        t.observed(self.cap.version);
        self.link.frame(
            self.cap
                .packet(&self.link.sid, Some(receipt), self.quality)?,
            true,
        )?;
        println!("Sample {} · {outcome}", self.cap.version.sample);
        Ok(())
    }
}
fn main() -> Result<()> {
    #[cfg(target_os = "macos")]
    if std::env::args().nth(1).as_deref() == Some("--permissions") {
        let status =
            std::process::Command::new(std::path::Path::new(env!("OUT_DIR")).join("window"))
                .arg("--permissions")
                .status()?;
        ensure!(status.success(), "Permissions pending.");
        return Ok(());
    }
    ctrlc::set_handler(|| std::process::exit(0))?;
    let fps = option("CAPTURE_FPS", 10, 30)?;
    let width = option("CAPTURE_WIDTH", 1280, 4096)?;
    let quality = option("JPEG_QUALITY", 80, 100)? as u8;
    let apps = allowed_apps()?;
    let win = Window::start()?;
    if !win.control {
        println!("View only. Check Accessibility and the Ctrl+Alt+X shortcut.")
    }
    let link = Link::start(win.control, &apps)?;
    let mut client = Client {
        win,
        link,
        width,
        quality,
        cap: Capture::default(),
        apps,
    };
    let mut current: Option<Task> = None;
    let mut runs = HashSet::new();
    let mut stats = Instant::now();
    println!(
        "Paired. No window yet: ask the agent to open one of {}. Emergency stop: Ctrl+Alt+X (Control+Option+X on Mac), or Ctrl+C here.",
        client.apps.join(", ")
    );
    loop {
        let now = Instant::now();
        let previous_content = client.cap.version.content;
        let focus = client.sample()?;
        if client.cap.version.content != previous_content {
            client.preview()?;
        }
        if focus.is_some() && client.cap.version.sample == 1 {
            println!("Observing. First frame captured.");
        }
        if let Some(t) = current.as_mut() {
            // Without an opened window there is nothing to lose focus on.
            if t.lost_target(focus) || !t.live(focus == Some(true) || !client.win.target) {
                client.link.status(&t.id, "paused")?;
                current = None;
                println!("Paused. Start a new task.");
            } else if !t.ready && t.can_start(focus, client.cap.version.geometry, client.win.target)
            {
                t.ready = true;
                match t.mode {
                    Mode::Control => println!("Task ready. Keep the window focused until it ends."),
                    Mode::Background => {
                        println!("Task ready. Background control via Accessibility.")
                    }
                    Mode::Observe => println!("Task ready. Observing only."),
                }
                client.link.status(&t.id, "ready")?;
            }
        }
        if let Some(order) = client.link.next() {
            let id = order.run_id;
            match order.cmd {
                Command::Start { mode } => {
                    ensure!(
                        current.is_none() && runs.insert(id.clone()),
                        "Duplicate task"
                    );
                    if mode != Mode::Observe {
                        if !client.win.control {
                            eprintln!("View only. Cannot control the window.");
                            client.link.status(&id, "denied")?;
                            continue;
                        }
                        if mode == Mode::Background {
                            if !client.win.begin_background()? {
                                client.link.status(&id, "denied")?;
                                continue;
                            }
                        } else if client.win.target {
                            client.win.activate()?;
                        }
                    }
                    current = Some(Task::new(id, mode));
                }
                Command::Finish {} => {
                    if current.as_ref().is_some_and(|t| t.id == id) {
                        current = None;
                        println!("Task ended. Observing only.")
                    }
                }
                cmd => {
                    if let Some(t) = current.as_mut().filter(|t| t.id == id) {
                        client.act(t, cmd)?;
                    } else {
                        client.link.status(&id, "denied")?
                    }
                }
            }
        }
        if stats.elapsed() > Duration::from_secs(1) {
            client.link.stats(client.cap.version.sample)?;
            stats = Instant::now()
        }
        thread::sleep(Duration::from_millis(1000 / u64::from(fps)).saturating_sub(now.elapsed()));
    }
}

#[cfg(test)]
mod tests;
