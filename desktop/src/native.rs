use crate::{
    capture::{Bounds, Sample, ScreenPoint},
    control::Input,
    protocol::Mode,
};
use anyhow::{Context, Result, ensure};
use image::{
    DynamicImage, RgbaImage,
    imageops::{FilterType, resize},
};
use std::{
    io::{BufRead, BufReader, Read, Write},
    process::{Child, ChildStdout, Command, Stdio},
};

pub struct Window {
    child: Child,
    reader: BufReader<ChildStdout>,
    pub control: bool,
    // False until an application is opened, and again once its window is gone.
    pub target: bool,
}
impl Drop for Window {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
impl Window {
    pub fn start() -> Result<Self> {
        let file = if cfg!(windows) {
            "window.exe"
        } else {
            "window"
        };
        let mut child = Command::new(std::path::Path::new(env!("OUT_DIR")).join(file))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .context("Run on Apple Silicon or Windows 11 with the native helper built")?;
        let reader = BufReader::new(child.stdout.take().unwrap());
        let mut win = Self {
            reader,
            child,
            control: false,
            target: false,
        };
        win.control = win.line()? == "ready";
        Ok(win)
    }
    fn line(&mut self) -> Result<String> {
        let mut s = String::new();
        ensure!(
            self.reader.read_line(&mut s)? > 0,
            "Window disconnected or locally stopped."
        );
        Ok(s.trim().to_owned())
    }
    fn ask(&mut self, s: &str) -> Result<String> {
        writeln!(self.child.stdin.as_mut().unwrap(), "{s}")?;
        self.line()
    }
    // Clear the helper's task-local text selection, even when reusing the target.
    pub fn begin_background(&mut self) -> Result<bool> {
        Ok(cfg!(target_os = "macos") && self.ask("bg reset")? == "ok")
    }
    // Brings the current target to the front before a new task.
    pub fn activate(&mut self) -> Result<()> {
        ensure!(
            self.ask("activate")? == "ok",
            "Failed to activate the window"
        );
        Ok(())
    }
    // Opens one allowlisted application and makes its window the capture target.
    pub fn open(&mut self, mode: Mode, app: &str) -> Result<bool> {
        // A failed open keeps the previous target, if any.
        let opened = self.ask(&command(mode, &format!("open {app}"))?)? == "ok";
        self.target |= opened;
        Ok(opened)
    }
    pub fn sample(&mut self, max: u32) -> Result<Option<Sample>> {
        let line = self.ask("frame")?;
        if line == "none" {
            self.target = false;
            return Ok(None);
        }
        if line == "retry" {
            // The helper discarded an inconsistent frame. No pixel bytes follow.
            return Ok(None);
        }
        let v = line
            .split_whitespace()
            .map(str::parse)
            .collect::<Result<Vec<i32>, _>>()?;
        ensure!(
            v.len() == 7 && v[2..6].iter().all(|a| (1..=32768).contains(a)),
            "Unsupported window geometry"
        );
        let (w, h) = (v[4] as u32, v[5] as u32);
        ensure!(w * h <= 16777216, "Window too large");
        let mut rgba = RgbaImage::new(w, h);
        self.reader.read_exact(&mut rgba)?;
        let mut rgb = DynamicImage::ImageRgba8(rgba).into_rgb8();
        if w > max {
            rgb = resize(
                &rgb,
                max,
                ((h * max + w / 2) / w).max(1),
                FilterType::Triangle,
            );
        }
        ensure!(
            rgb.height() <= 4096 && rgb.width() * rgb.height() <= 5_000_000,
            "Reduce window size"
        );
        Ok(Some(Sample {
            bounds: Bounds {
                x: v[0],
                y: v[1],
                width: v[2] as u32,
                height: v[3] as u32,
                pixels: (w, h),
            },
            rgb,
            focused: v[6] == 1,
        }))
    }
    pub fn send(&mut self, mode: Mode, input: Input) -> Result<bool> {
        let line = match input {
            Input::Click(ScreenPoint(x, y)) => format!("click {x} {y}"),
            Input::Scroll(ScreenPoint(x, y), amount) => format!("scroll {x} {y} {amount}"),
            Input::Press(key) => format!("{key:?}").to_lowercase(),
            Input::Text(s) => format!(
                "text {}",
                s.encode_utf16()
                    .map(|u| u.to_string())
                    .collect::<Vec<_>>()
                    .join(" ")
            ),
        };
        Ok(self.ask(&command(mode, &line)?)? == "ok")
    }
}

// Background commands must never enter the global event path, even if the
// application happens to be frontmost.
pub(crate) fn command(mode: Mode, line: &str) -> Result<String> {
    match mode {
        Mode::Background => Ok(format!("bg {line}")),
        Mode::Control => Ok(line.to_owned()),
        Mode::Observe => anyhow::bail!("Observe mode cannot send input"),
    }
}
