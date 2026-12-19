use serde::{Deserialize, Serialize};
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    Observe,
    Control,
    Background,
}
#[derive(Debug, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Key {
    Left,
    Right,
    Up,
    Down,
    Backspace,
    Enter,
    Delete,
}
impl Key {
    pub fn is_arrow(&self) -> bool {
        matches!(self, Self::Left | Self::Right | Self::Up | Self::Down)
    }
}
#[derive(Debug, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Action {
    Observe {},
    Click { x: u16, y: u16 },
    TypeText { text: String },
    PressKey { key: Key },
    Scroll { amount: i16 },
    OpenApp { app: String },
}
#[derive(Debug, Clone, Copy, Default, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Reference {
    pub sample: u64,
    pub content: u64,
    pub geometry: u64,
}
#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum Command {
    Start {
        mode: Mode,
    },
    Finish {},
    Action {
        action_id: String,
        reference: Option<Reference>,
        action: Action,
    },
}
#[derive(Debug, Deserialize)]
pub struct Order {
    pub v: u8,
    pub session_id: String,
    pub run_id: String,
    #[serde(flatten)]
    pub cmd: Command,
}
#[derive(Serialize)]
pub struct Receipt<'a> {
    pub run_id: &'a str,
    pub action_id: &'a str,
    pub outcome: &'a str,
    pub elapsed_ms: u128,
}
#[derive(Serialize)]
pub struct Frame<'a> {
    pub v: u8,
    pub session_id: &'a str,
    #[serde(rename = "type")]
    pub kind: &'static str,
    pub width: u32,
    pub height: u32,
    #[serde(flatten)]
    pub reference: Reference,
    pub receipt: Option<Receipt<'a>>,
}
pub fn id_ok(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
}
