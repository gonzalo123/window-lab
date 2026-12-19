use crate::protocol::{Frame, Receipt, Reference};
use anyhow::{Result, ensure};
use image::{RgbImage, codecs::jpeg::JpegEncoder};
use std::ops::Range;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Bounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub pixels: (u32, u32),
}
pub struct ImagePoint(pub u16, pub u16);
struct WindowPoint(i32, i32);
pub struct ScreenPoint(pub i32, pub i32);
impl Bounds {
    pub fn project(self, p: ImagePoint) -> Option<ScreenPoint> {
        if p.0 > 1000 || p.1 > 1000 {
            return None;
        }
        // Coordinates are fractions of the entire image. Map directly to logical
        // points on macOS and physical pixels on Windows, rounding only once.
        let axis = |v: u16, n: u32| ((u64::from(v) * u64::from(n - 1) + 500) / 1000) as i32;
        let offset = WindowPoint(axis(p.0, self.width), axis(p.1, self.height));
        Some(ScreenPoint(
            self.x.checked_add(offset.0)?,
            self.y.checked_add(offset.1)?,
        ))
    }
}
pub struct Sample {
    pub bounds: Bounds,
    pub rgb: RgbImage,
    pub focused: bool,
}

// Compare against transmitted pixels before JPEG. Suppress isolated noise
// and very thin vertical carets, while retaining compact digit changes.
pub fn different(a: &RgbImage, b: &RgbImage) -> bool {
    if a.dimensions() != b.dimensions() {
        return true;
    }
    different_in(a, b, 0..a.width(), 0..a.height())
}

fn different_in(a: &RgbImage, b: &RgbImage, xs: Range<u32>, ys: Range<u32>) -> bool {
    let (w, h) = (xs.end, ys.end);
    let changed = |x, y| {
        a[(x, y)]
            .0
            .iter()
            .zip(b[(x, y)].0)
            .any(|(l, r)| l.abs_diff(r) > 20)
    };
    let mut count = 0;
    let (mut left, mut right, mut top, mut bottom) = (w, 0, h, 0);
    let mut significant = false;
    for y in ys.step_by(12) {
        for x in xs.clone().step_by(12) {
            let mut block = 0;
            for j in y..h.min(y + 12) {
                for i in x..w.min(x + 12) {
                    if changed(i, j) {
                        left = left.min(i);
                        right = right.max(i);
                        top = top.min(j);
                        bottom = bottom.max(j);
                        block += 1;
                        count += 1;
                        significant |= block >= 4 || count >= 10;
                        if significant && right - left >= 4 {
                            return true;
                        }
                    }
                }
            }
        }
    }
    if !significant {
        return false;
    }
    let width = right - left + 1;
    if width <= 2 {
        return count > 96;
    }
    // Retina downsampling can spread Safari's blinking caret across 3–4
    // columns. During a fade the outer pixels cross the threshold at
    // different times. Require a dense strip with a solid vertical core
    // so a narrow glyph with a stem and serifs still counts as a change.
    let height = bottom - top + 1;
    let caret = (3 * width..=48).contains(&height)
        && count >= (width - 1) * (height - 2)
        && (top + 1..bottom).all(|y| (left + 1..right).all(|x| changed(x, y)));
    !caret
}
// Find a large square panel by its four straight edges. A responsive layout
// can put an animated sidebar well inside the middle half of the window.
// This only scopes pixel comparison. No tile values or moves are inferred.
fn square_panel(image: &RgbImage) -> Option<(Range<u32>, Range<u32>)> {
    let (w, h) = image.dimensions();
    let min_edge = w.min(h) / 3;
    let contrast = |a, b| {
        image[a]
            .0
            .iter()
            .zip(image[b].0)
            .any(|(l, r)| l.abs_diff(r) > 40)
    };
    // Sample across a two-pixel gap so downsampling doesn't erase the edge.
    let mut tops: Vec<(u32, u32, u32)> = Vec::new();
    for y in h / 10..h - 2 {
        let edge = |&x: &u32| contrast((x, y - 1), (x, y + 1));
        if !edge(&(w / 2)) {
            continue;
        }
        let left = (0..w / 2).rev().take_while(edge).count() as u32;
        let right = (w / 2..w).take_while(edge).count() as u32;
        let length = left + right;
        if length < min_edge {
            continue;
        }
        let mid = w / 2 - left + length / 2;
        // Rounded corners shorten the horizontal runs at both ends.
        for &(top, center, width) in &tops {
            let side = y - top;
            if mid.abs_diff(center) > 3
                || width.abs_diff(length) > 6
                || side < length
                || side > length * 6 / 5
                || mid < side / 2 + 4
                || mid + side.div_ceil(2) + 4 >= w
            {
                continue;
            }
            let x = mid - side / 2;
            let vertical = |at| {
                (2..=8).all(|i| {
                    let row = top + side * i / 10;
                    contrast((at - 4, row), (at + 4, row))
                })
            };
            if vertical(x) && vertical(x + side) {
                return Some((x - 3..x + side + 3, top - 2..(y + 3).min(h)));
            }
        }
        if y < h / 2 {
            tops.push((y, mid, length));
        }
    }
    None
}

// Use the earlier image so a moving or disappearing panel invalidates the
// observation. Keep Safari's top strip protected independently of the panel.
fn page_changed(a: &RgbImage, b: &RgbImage) -> bool {
    let (w, h) = a.dimensions();
    if b.dimensions() != (w, h) || w < 320 || h < 240 {
        return true;
    }
    if different_in(a, b, 0..w, 0..h / 10) {
        return true;
    }
    if let Some((xs, ys)) = square_panel(a) {
        return different_in(a, b, xs, ys);
    }
    if w < h {
        return true;
    }
    let margin = (w / 4).min((w - h * 4 / 5) / 2);
    different_in(a, b, margin..w - margin, h / 10..h * 85 / 100)
}

#[derive(Default)]
pub struct Capture {
    pub last: Option<Sample>,
    pub version: Reference,
    // Full-frame content version of the last change in the protected area.
    pub page_content: u64,
}
impl Capture {
    pub fn invalidate(&mut self) {
        // Even a return to the same bounds needs a fresh geometry version.
        self.last = None;
    }

    pub fn update(&mut self, s: Sample) -> bool {
        self.version.sample += 1;
        let moved = self.last.as_ref().is_none_or(|a| a.bounds != s.bounds);
        if moved {
            self.version.geometry += 1;
        }
        if moved || self.last.as_ref().is_none_or(|a| different(&a.rgb, &s.rgb)) {
            self.version.content += 1;
            if moved
                || self
                    .last
                    .as_ref()
                    .is_none_or(|a| page_changed(&a.rgb, &s.rgb))
            {
                self.page_content = self.version.content;
            }
            self.last = Some(s);
            true
        } else {
            false
        }
    }
    pub fn packet(&self, sid: &str, receipt: Option<Receipt>, quality: u8) -> Result<Vec<u8>> {
        let rgb = &self.last.as_ref().unwrap().rgb;
        let head = serde_json::to_vec(&Frame {
            v: 1,
            session_id: sid,
            kind: "frame",
            width: rgb.width(),
            height: rgb.height(),
            reference: self.version,
            receipt,
        })?;
        let mut data = (head.len() as u32).to_be_bytes().to_vec();
        data.extend(head);
        JpegEncoder::new_with_quality(&mut data, quality).encode_image(rgb)?;
        ensure!(
            data.len() <= 4_000_000,
            "Reduce capture width or JPEG quality."
        );
        Ok(data)
    }
}
