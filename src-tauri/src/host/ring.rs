use std::collections::VecDeque;

/// The last `cap` bytes of a session's output, each byte numbered from the start of the session (`seq`).
pub struct Ring {
    buf: VecDeque<u8>,
    /// Number of the first byte still held.
    start: u64,
    cap: usize,
}

/// What a client gets when it attaches. `truncated` is true when it asked for bytes already dropped.
#[derive(Debug, PartialEq, Eq)]
pub struct Replay {
    pub from_seq: u64,
    pub truncated: bool,
    pub next_seq: u64,
    pub text: String,
}

impl Ring {
    pub fn new(cap: usize) -> Ring {
        Ring { buf: VecDeque::new(), start: 0, cap: cap.max(16) }
    }

    pub fn next_seq(&self) -> u64 {
        self.start + self.buf.len() as u64
    }

    pub fn len(&self) -> usize {
        self.buf.len()
    }

    pub fn is_empty(&self) -> bool {
        self.buf.is_empty()
    }

    /// Appends whole characters (the reader hands over only complete UTF-8). Over `cap`, the oldest bytes go.
    pub fn append(&mut self, text: &str) {
        self.buf.extend(text.as_bytes());
        if self.buf.len() > self.cap {
            let drop = self.buf.len() - self.cap;
            self.buf.drain(..drop);
            self.start += drop as u64;
        }
    }

    /// The text from `since` on. A start that falls inside a character, or that the ring has already dropped, moves forward to the
    /// next character, so the text always begins on one.
    pub fn read_from(&self, since: u64) -> Replay {
        let next = self.next_seq();
        if since >= next {
            return Replay { from_seq: next, truncated: false, next_seq: next, text: String::new() };
        }
        let truncated = since < self.start;
        let mut from = since.max(self.start);
        let mut offset = (from - self.start) as usize;
        while offset < self.buf.len() && self.buf[offset] & 0xC0 == 0x80 {
            offset += 1;
            from += 1;
        }
        let bytes: Vec<u8> = self.buf.iter().skip(offset).copied().collect();
        let text = String::from_utf8(bytes).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned());
        Replay { from_seq: from, truncated, next_seq: next, text }
    }
}
