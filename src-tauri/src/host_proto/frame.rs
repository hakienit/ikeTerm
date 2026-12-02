use super::msg::{Event, Frame};
use std::io::{Read, Write};

/// A frame is at most 1 MiB of JSON, so a client cannot make the host buffer without bound.
pub const MAX_FRAME: usize = 1 << 20;
/// Output is split into events of at most this many bytes of text. JSON may spell a control byte in six (`\u00XX`), so 128 KiB of
/// text stays under `MAX_FRAME` in the worst case.
pub const OUTPUT_CHUNK: usize = 128 * 1024;

#[derive(Debug, PartialEq, Eq)]
pub enum FrameError {
    /// The announced or produced length is over `MAX_FRAME`.
    TooLarge(usize),
    /// The bytes are not a frame of this protocol (bad JSON, unknown command or type, missing field).
    Invalid(String),
    Io(String),
}

impl std::fmt::Display for FrameError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            FrameError::TooLarge(n) => write!(f, "frame of {n} bytes is over the {MAX_FRAME} byte limit"),
            FrameError::Invalid(m) => write!(f, "invalid frame: {m}"),
            FrameError::Io(m) => write!(f, "i/o error: {m}"),
        }
    }
}

/// 4 bytes of length (big endian) then that many bytes of JSON.
pub fn encode(frame: &Frame) -> Result<Vec<u8>, FrameError> {
    let body = serde_json::to_vec(frame).map_err(|e| FrameError::Invalid(e.to_string()))?;
    if body.len() > MAX_FRAME {
        return Err(FrameError::TooLarge(body.len()));
    }
    let mut out = Vec::with_capacity(4 + body.len());
    out.extend_from_slice(&(body.len() as u32).to_be_bytes());
    out.extend_from_slice(&body);
    Ok(out)
}

fn decode(body: &[u8]) -> Result<Frame, FrameError> {
    serde_json::from_slice(body).map_err(|e| FrameError::Invalid(e.to_string()))
}

/// Collects bytes as they arrive (a read may hold half a frame or three) and hands out whole frames.
#[derive(Default)]
pub struct FrameReader {
    buf: Vec<u8>,
}

impl FrameReader {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn push(&mut self, bytes: &[u8]) {
        self.buf.extend_from_slice(bytes);
    }

    /// The next whole frame, or `None` when more bytes are needed. A length over `MAX_FRAME` is refused from the header alone,
    /// before any of its body is kept; after an error the connection should be dropped.
    pub fn next_frame(&mut self) -> Result<Option<Frame>, FrameError> {
        if self.buf.len() < 4 {
            return Ok(None);
        }
        let len = u32::from_be_bytes([self.buf[0], self.buf[1], self.buf[2], self.buf[3]]) as usize;
        if len > MAX_FRAME {
            return Err(FrameError::TooLarge(len));
        }
        if self.buf.len() < 4 + len {
            return Ok(None);
        }
        let frame = decode(&self.buf[4..4 + len]);
        self.buf.drain(..4 + len);
        frame.map(Some)
    }
}

pub fn write_frame<W: Write>(w: &mut W, frame: &Frame) -> Result<(), FrameError> {
    let bytes = encode(frame)?;
    w.write_all(&bytes).and_then(|_| w.flush()).map_err(|e| FrameError::Io(e.to_string()))
}

/// Reads one frame, blocking. `None` is a clean end of the stream between frames; an end inside a frame is an error.
pub fn read_frame<R: Read>(r: &mut R) -> Result<Option<Frame>, FrameError> {
    let mut head = [0u8; 4];
    match r.read(&mut head) {
        Ok(0) => return Ok(None),
        Ok(n) => r.read_exact(&mut head[n..]).map_err(|e| FrameError::Io(e.to_string()))?,
        Err(e) => return Err(FrameError::Io(e.to_string())),
    }
    let len = u32::from_be_bytes(head) as usize;
    if len > MAX_FRAME {
        return Err(FrameError::TooLarge(len));
    }
    let mut body = vec![0u8; len];
    r.read_exact(&mut body).map_err(|e| FrameError::Io(e.to_string()))?;
    decode(&body).map(Some)
}

/// Output text as `output` events of at most `max` bytes, cut only between characters, with `seq` advancing by the bytes of each.
pub fn split_output(session: &str, seq: u64, text: &str, max: usize) -> Vec<Event> {
    let mut events = Vec::new();
    let (mut at, mut seq) = (0, seq);
    while at < text.len() {
        let mut end = (at + max.max(4)).min(text.len());
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        let next = seq + (end - at) as u64;
        events.push(Event::Output { session: session.to_string(), seq, end: next, text: text[at..end].to_string() });
        seq = next;
        at = end;
    }
    events
}
