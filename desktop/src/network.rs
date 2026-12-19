use crate::protocol::*;
use anyhow::{Context, Result, bail, ensure};
use serde_json::json;
use std::{
    io::ErrorKind,
    net::TcpStream,
    sync::{
        Arc, Mutex,
        mpsc::{self, Receiver, SyncSender},
    },
    thread,
    time::{Duration, Instant},
};
use tungstenite::{Error, Message, WebSocket, client};

#[derive(Default)]
struct State {
    active: Option<String>,
    preview: Option<Vec<u8>>,
    frames: u64,
    bytes: u64,
    captured: u64,
}
impl State {
    // Check both queues under one lock so a newer preview cannot overtake
    // a receipt queued between the priority check and the preview read.
    fn next_outgoing(&mut self, priority: &Receiver<Message>) -> Option<Message> {
        priority
            .try_recv()
            .ok()
            .or_else(|| self.preview.take().map(Message::binary))
    }
}
pub struct Link {
    pub sid: String,
    inbox: Receiver<Order>,
    priority: SyncSender<Message>,
    state: Arc<Mutex<State>>,
}
fn close_reason(code: u16) -> &'static str {
    match code {
        4400 => {
            "The backend rejected a message or image. Check that both components are up to date."
        }
        4401 => {
            "Incorrect Desktop pairing code. Use the Desktop code from the current backend terminal, not the Web code."
        }
        4408 => "The backend timed out waiting for desktop data.",
        4409 => "Another desktop client is connected. Stop it with Ctrl+C before pairing this one.",
        1009 => "Frame too large. Reduce CAPTURE_WIDTH.",
        1001 | 1012 => "The backend stopped or restarted. Use its new pairing codes.",
        _ => "The backend closed the connection. Check its terminal.",
    }
}

fn handshake(message: Message, sid: &str) -> Result<bool> {
    match message {
        Message::Text(data) => {
            ensure!(
                serde_json::from_str::<serde_json::Value>(&data).ok()
                    == Some(json!({"v":1,"type":"paired","session_id":sid})),
                "Invalid pairing confirmation. Restart the backend and desktop client."
            );
            Ok(true)
        }
        Message::Close(Some(frame)) => {
            let code = u16::from(frame.code);
            if code == 4401 {
                return Ok(false);
            }
            if code == 1000 {
                bail!(
                    "Pairing was not confirmed. Restart the backend and use its new Desktop code."
                );
            }
            bail!("{}", close_reason(code))
        }
        _ => bail!("Unexpected response during pairing."),
    }
}

fn pair(sid: &str, control: bool, apps: &[String]) -> Result<WebSocket<TcpStream>> {
    loop {
        let input = rpassword::prompt_password("Desktop pairing code: ")?;
        let secret = input.trim();
        if secret.is_empty() || secret.len() > 128 {
            eprintln!("Enter only the Desktop code printed by the backend.");
            continue;
        }
        let stream = TcpStream::connect_timeout(&"127.0.0.1:8765".parse()?, Duration::from_secs(3))
            .context("Cannot connect to 127.0.0.1:8765. Start the backend with python3 run.py.")?;
        stream.set_read_timeout(Some(Duration::from_secs(3)))?;
        stream.set_write_timeout(Some(Duration::from_millis(500)))?;
        stream.set_nodelay(true)?;
        let (mut socket, _) = client("ws://127.0.0.1:8765/api/desktop", stream)?;
        socket.set_config(|c| c.max_message_size = Some(8192));
        socket.send(Message::text(
            json!({"v":1,"type":"hello","session_id":sid,"secret":secret,"control":control,"background":control && cfg!(target_os="macos"),"apps":apps})
                .to_string(),
        ))?;
        // Never start capture until this session has been explicitly accepted.
        let reply = socket.read().map_err(|_| anyhow::anyhow!(
            "No pairing confirmation. Restart the backend with python3 run.py and use the new codes."
        ))?;
        if handshake(reply, sid)? {
            socket
                .get_mut()
                .set_read_timeout(Some(Duration::from_millis(10)))?;
            return Ok(socket);
        }
        eprintln!("{}", close_reason(4401));
    }
}

impl Link {
    pub fn start(control: bool, apps: &[String]) -> Result<Self> {
        let sid = uuid::Uuid::new_v4().simple().to_string();
        let mut socket = pair(&sid, control, apps)?;
        let (tx, inbox) = mpsc::sync_channel(4);
        let (priority, rx) = mpsc::sync_channel(8);
        let state = Arc::new(Mutex::new(State::default()));
        let link = Self {
            sid: sid.clone(),
            inbox,
            priority,
            state: state.clone(),
        };
        thread::spawn(move || {
            let mut work = || -> Result<()> {
                // The main loop can block for seconds while an app launches. Keep
                // the backend's silence timeout from ending a healthy session.
                let mut last = Instant::now();
                loop {
                    if last.elapsed() > Duration::from_secs(2) {
                        let s = state.lock().unwrap();
                        let beat = json!({"v":1,"type":"stats","session_id":sid,"captured":s.captured,"transmitted":s.frames,"bytes":s.bytes});
                        drop(s);
                        socket.send(Message::text(beat.to_string())).map_err(|_| {
                            anyhow::anyhow!("Unable to send desktop data to backend.")
                        })?;
                        last = Instant::now();
                    }
                    match socket.read() {
                        Ok(Message::Text(data)) => {
                            let order: Order = serde_json::from_str(&data)
                                .map_err(|_| anyhow::anyhow!("Invalid command from backend."))?;
                            ensure!(
                                order.session_id == sid && order.v == 1 && id_ok(&order.run_id),
                                "Invalid envelope"
                            );
                            match order.cmd {
                                Command::Finish {} => state.lock().unwrap().active = None,
                                Command::Start { .. } => {
                                    state.lock().unwrap().active = Some(order.run_id.clone())
                                }
                                _ => {}
                            }
                            tx.try_send(order)
                                .map_err(|_| anyhow::anyhow!("Command overflow"))?;
                        }
                        Ok(Message::Ping(_) | Message::Pong(_)) => {}
                        Err(Error::Io(e))
                            if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {}
                        Ok(Message::Close(Some(frame))) => {
                            bail!("{}", close_reason(frame.code.into()))
                        }
                        Err(Error::Io(e)) => bail!("Connection lost ({})", e.kind()),
                        _ => bail!("Desktop connection interrupted. Check the backend terminal."),
                    }
                    let next = state.lock().unwrap().next_outgoing(&rx);
                    if let Some(msg) = next {
                        let len = if msg.is_binary() { msg.len() } else { 0 };
                        socket.send(msg).map_err(|_| {
                            anyhow::anyhow!("Unable to send desktop data to backend.")
                        })?;
                        last = Instant::now();
                        if len > 0 {
                            let mut s = state.lock().unwrap();
                            s.frames += 1;
                            s.bytes += len as u64;
                        }
                    }
                }
            };
            let result = work();
            state.lock().unwrap().active = None;
            if let Err(error) = result {
                eprintln!("{error}");
            }
            std::process::exit(1)
        });
        Ok(link)
    }
    pub fn active(&self, id: &str) -> bool {
        self.state.lock().unwrap().active.as_deref() == Some(id)
    }
    pub fn next(&self) -> Option<Order> {
        self.inbox.try_recv().ok()
    }
    fn send(&self, msg: Message) -> Result<()> {
        self.priority
            .try_send(msg)
            .map_err(|_| anyhow::anyhow!("Connection congested"))
    }
    pub fn status(&self, id: &str, state: &str) -> Result<()> {
        self.send(Message::text(
            json!({"v":1,"session_id":self.sid,"type":"status","run_id":id,"state":state})
                .to_string(),
        ))
    }
    pub fn frame(&self, data: Vec<u8>, receipt: bool) -> Result<()> {
        let mut state = self.state.lock().unwrap();
        if receipt {
            state.preview = None;
            self.send(Message::binary(data))
        } else {
            state.preview = Some(data);
            Ok(())
        }
    }
    pub fn stats(&self, captured: u64) -> Result<()> {
        let mut s = self.state.lock().unwrap();
        s.captured = captured;
        self.send(Message::text(json!({"v":1,"type":"stats","session_id":self.sid,"captured":captured,"transmitted":s.frames,"bytes":s.bytes}).to_string()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tungstenite::protocol::CloseFrame;

    #[test]
    fn receipts_discard_older_previews_and_precede_newer_ones() {
        let (priority, rx) = mpsc::sync_channel(8);
        let link = Link {
            sid: "s".into(),
            inbox: mpsc::sync_channel(4).1,
            priority,
            state: Arc::default(),
        };
        let next = || link.state.lock().unwrap().next_outgoing(&rx);
        link.frame(vec![82], false).unwrap();
        link.frame(vec![83], true).unwrap();
        assert_eq!(next(), Some(Message::binary(vec![83])));
        assert_eq!(next(), None);

        link.frame(vec![84], true).unwrap();
        link.frame(vec![85], false).unwrap();
        link.frame(vec![86], false).unwrap();
        assert_eq!(next(), Some(Message::binary(vec![84])));
        assert_eq!(next(), Some(Message::binary(vec![86])));
        assert_eq!(next(), None);
    }

    #[test]
    fn only_a_matching_confirmation_starts_capture() {
        let reply = Message::text(include_str!("../../protocol/fixtures/paired.json"));
        assert!(handshake(reply.clone(), "s").unwrap());
        assert!(handshake(reply, "other").is_err());
        assert!(handshake(Message::text("{}"), "s").is_err());
    }

    #[test]
    fn only_invalid_codes_offer_a_retry() {
        let close = |code: u16| {
            Message::Close(Some(CloseFrame {
                code: code.into(),
                reason: Default::default(),
            }))
        };
        assert!(!handshake(close(4401), "s").unwrap());
        for code in [4409, 4408, 4400, 1000] {
            assert!(handshake(close(code), "s").is_err());
        }
    }
}
