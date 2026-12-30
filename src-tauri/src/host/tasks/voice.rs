//! Discord voice messages for the phone bot (Phase 7, C3; docs/p7-phone-bot-spec.md section 7; Linear IKE-188): the OGG Opus clip becomes
//! 16 kHz mono WAV, and the user's own whisper.cpp turns it into words. Nothing here sends anything anywhere.
//!
//! The decoder runs in a child process (`iketerm --decode-opus <in> <out>`): a release build aborts on a panic, and a codec reading a file
//! from the network must not take the host and its terminals with it. When it fails, the machine's ffmpeg is tried, if the user named one.
use crate::host_proto::PhoneVoice;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// The argument that makes ikeTerm's binary a decoder: `<exe> --decode-opus <in.ogg> <out.wav>`.
pub const FLAG: &str = "--decode-opus";
/// What whisper is given: 16 kHz, one channel.
const RATE: usize = 16_000;
/// The longest clip read, whatever Discord says its length is: 1 MiB of low-bitrate Opus can be many minutes.
pub(super) const SECS_MAX: u64 = 120;
/// The biggest file downloaded.
pub(super) const BYTES_MAX: u64 = 1024 * 1024;
const DECODE_TIME: Duration = Duration::from_secs(30);
const WHISPER_TIME: Duration = Duration::from_secs(120);

/// How a clip is decoded: the real one starts this binary with `FLAG`; a test passes its own.
pub(super) type Decode = std::sync::Arc<dyn Fn(&Path, &Path) -> Result<(), String> + Send + Sync>;

pub(super) fn child_decoder() -> Decode {
    std::sync::Arc::new(|input: &Path, output: &Path| {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let mut cmd = Command::new(exe);
        cmd.arg(FLAG).arg(input).arg(output);
        run(cmd, DECODE_TIME).map(|_| ())
    })
}

/// The decoder of the child process: its exit code.
pub fn decode_cli(input: Option<&str>, output: Option<&str>) -> i32 {
    let (Some(input), Some(output)) = (input, output) else {
        eprintln!("usage: {FLAG} <in.ogg> <out.wav>");
        return 2;
    };
    let mut bytes = vec![];
    let read = std::fs::File::open(input).and_then(|f| f.take(BYTES_MAX + 1).read_to_end(&mut bytes));
    if let Err(e) = read {
        eprintln!("{e}");
        return 1;
    }
    match decode(&bytes).and_then(|pcm| std::fs::write(output, wav(&pcm)).map_err(|e| e.to_string())) {
        Ok(()) => 0,
        Err(e) => {
            eprintln!("{e}");
            1
        }
    }
}

/// OGG Opus to 16 kHz mono samples, at most `SECS_MAX` seconds of them.
fn decode(bytes: &[u8]) -> Result<Vec<i16>, String> {
    use opus_pure::{OggOpusReader, Trim, MAX_PACKET_SAMPLES};
    let e = |e: opus_pure::Error| e.to_string();
    let mut reader = OggOpusReader::new(bytes).map_err(e)?;
    let channels = reader.head().channel_count as usize;
    let mut decoder = reader.head().decoder(RATE as i32).map_err(e)?;
    let mut trim = Trim::new(reader.head(), RATE as i32, channels).map_err(e)?;
    let mut block = vec![0i16; MAX_PACKET_SAMPLES * channels];
    let mut pcm = vec![];
    for packet in reader.packets() {
        let packet = packet.map_err(e)?;
        let n = decoder.decode_s16(&packet.data, MAX_PACKET_SAMPLES, &mut block).map_err(e)?;
        let kept = trim.keep(&packet, &block[..n * channels]);
        pcm.extend(kept.chunks_exact(channels).map(|f| (f.iter().map(|&s| i32::from(s)).sum::<i32>() / channels as i32) as i16));
        if pcm.len() >= RATE * SECS_MAX as usize {
            pcm.truncate(RATE * SECS_MAX as usize);
            break;
        }
    }
    if pcm.is_empty() {
        return Err("no audio".into());
    }
    Ok(pcm)
}

/// 16-bit PCM WAV, one channel at `RATE`.
fn wav(pcm: &[i16]) -> Vec<u8> {
    let data = (pcm.len() * 2) as u32;
    let mut out = Vec::with_capacity(44 + data as usize);
    for part in [&b"RIFF"[..], &(36 + data).to_le_bytes(), b"WAVEfmt ", &16u32.to_le_bytes(), &1u16.to_le_bytes(), &1u16.to_le_bytes()] {
        out.extend_from_slice(part);
    }
    out.extend_from_slice(&(RATE as u32).to_le_bytes());
    out.extend_from_slice(&(RATE as u32 * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data.to_le_bytes());
    for s in pcm {
        out.extend_from_slice(&s.to_le_bytes());
    }
    out
}

/// Starts `cmd` with no input and waits at most `wait`: its stdout when it ends well, else what it said.
fn run(mut cmd: Command, wait: Duration) -> Result<String, String> {
    crate::platform::hide_window(&mut cmd);
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    let read = |r: Option<Box<dyn Read + Send>>| {
        std::thread::spawn(move || {
            let mut buf = vec![];
            if let Some(r) = r {
                let _ = r.take(64 * 1024).read_to_end(&mut buf);
            }
            // one bad byte (a character cut between two segments) must not lose the rest
            String::from_utf8_lossy(&buf).into_owned()
        })
    };
    let out = read(child.stdout.take().map(|r| Box::new(r) as Box<dyn Read + Send>));
    let err = read(child.stderr.take().map(|r| Box::new(r) as Box<dyn Read + Send>));
    let end = Instant::now() + wait;
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break s,
            Ok(None) if Instant::now() < end => std::thread::sleep(Duration::from_millis(50)),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("timed out after {} s", wait.as_secs()));
            }
            Err(e) => return Err(e.to_string()),
        }
    };
    let (out, said) = (out.join().unwrap_or_default(), err.join().unwrap_or_default());
    if status.success() {
        Ok(out)
    } else {
        let said = if said.trim().is_empty() { out } else { said };
        Err(format!("exit {}: {}", status.code().unwrap_or(-1), said.trim().chars().take(300).collect::<String>()))
    }
}

/// A folder of one clip's files, gone with it on every path.
struct Scratch(PathBuf);

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// What came of a clip.
#[derive(Debug, PartialEq)]
pub(super) enum Heard {
    Words(String),
    /// whisper heard nothing it could write (`[BLANK_AUDIO]`, silence).
    Nothing,
}

/// The words of an OGG Opus clip. `root` is a folder of the host's own: the clip's files go in a new folder there.
pub(super) fn transcribe(v: &PhoneVoice, decode: &Decode, root: &Path, clip: &[u8]) -> Result<Heard, String> {
    let mut b = [0u8; 8];
    getrandom::fill(&mut b).map_err(|e| e.to_string())?;
    let dir = root.join(b.iter().map(|x| format!("{x:02x}")).collect::<String>());
    std::fs::create_dir_all(root).map_err(|e| e.to_string())?;
    crate::host::owner_only::dir(root);
    std::fs::create_dir(&dir).map_err(|e| e.to_string())?;
    let scratch = Scratch(dir);
    let (ogg, wav) = (scratch.0.join("in.ogg"), scratch.0.join("in.wav"));
    std::fs::write(&ogg, clip).map_err(|e| e.to_string())?;
    if let Err(first) = decode(&ogg, &wav) {
        let Some(ffmpeg) = v.ffmpeg.as_deref() else { return Err(format!("decode: {first}")) };
        let mut cmd = Command::new(ffmpeg);
        cmd.args(["-nostdin", "-loglevel", "error", "-y", "-i"]).arg(&ogg).args(["-ar", "16000", "-ac", "1", "-t", &SECS_MAX.to_string()]).arg(&wav);
        run(cmd, DECODE_TIME).map_err(|e| format!("decode: {first}; ffmpeg: {e}"))?;
    }
    let mut cmd = Command::new(&v.whisper);
    cmd.arg("-m").arg(&v.model).arg("-f").arg(&wav).args(["-l", &v.language, "-nt", "-np"]);
    let said = run(cmd, WHISPER_TIME).map_err(|e| format!("whisper: {e}"))?;
    Ok(words(&said))
}

/// whisper's text: its lines joined, what it writes in brackets (`[BLANK_AUDIO]`, `[Music]`) left out.
fn words(said: &str) -> Heard {
    let mut out = String::new();
    let mut depth = 0u32;
    for c in said.chars() {
        match c {
            '[' => depth += 1,
            ']' if depth > 0 => depth -= 1,
            _ if depth > 0 => {}
            c if c.is_whitespace() => {
                if !out.is_empty() && !out.ends_with(' ') {
                    out.push(' ');
                }
            }
            c => out.push(c),
        }
    }
    let out = out.trim().to_string();
    if out.is_empty() { Heard::Nothing } else { Heard::Words(out) }
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;

    /// A clip of `secs` seconds of a tone, encoded by the same crate as a Discord client sends it: mono 48 kHz Opus in OGG.
    pub(in crate::host::tasks) fn clip(secs: f32) -> Vec<u8> {
        use opus_pure::{Application, OggOpusWriter, OpusEncoder, OpusHead, MAX_PACKET_BYTES};
        let rate = 48_000;
        let frame = 960;
        let mut enc = OpusEncoder::new(rate, 1, Application::Voip).unwrap();
        let head = OpusHead::for_encoder(&enc, rate as u32);
        let mut w = OggOpusWriter::new(Vec::new(), head).unwrap();
        let mut packet = vec![0u8; MAX_PACKET_BYTES];
        let total = (secs * rate as f32) as usize;
        let pcm: Vec<f32> = (0..total.div_ceil(frame) * frame).map(|i| 0.3 * (i as f32 * 440.0 * std::f32::consts::TAU / rate as f32).sin()).collect();
        for block in pcm.chunks_exact(frame) {
            let n = enc.encode(block, frame, &mut packet).unwrap();
            w.write_packet(&packet[..n]).unwrap();
        }
        w.finish().unwrap()
    }

    #[test]
    fn a_clip_becomes_16k_mono_wav_cut_at_two_minutes() {
        let pcm = decode(&clip(1.0)).unwrap();
        assert!((15_000..=17_000).contains(&pcm.len()), "about one second at 16 kHz: {}", pcm.len());
        assert!(pcm.iter().any(|&s| s.abs() > 1000), "a tone, not silence");
        let w = wav(&pcm);
        assert_eq!((&w[..4], &w[8..16], w.len()), (&b"RIFF"[..], &b"WAVEfmt "[..], 44 + pcm.len() * 2));
        assert_eq!(u32::from_le_bytes(w[24..28].try_into().unwrap()), 16_000);
        let long = decode(&clip(SECS_MAX as f32 + 3.0)).unwrap();
        assert_eq!(long.len(), RATE * SECS_MAX as usize);
        assert!(decode(b"OggS not really").is_err());
        assert!(decode(&[]).is_err());
    }

    #[test]
    fn the_child_decoder_reads_and_writes_files() {
        let d = std::env::temp_dir().join(format!("ikv-cli-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let (i, o) = (d.join("a.ogg"), d.join("a.wav"));
        std::fs::write(&i, clip(0.5)).unwrap();
        assert_eq!(decode_cli(i.to_str(), o.to_str()), 0);
        assert!(std::fs::read(&o).unwrap().starts_with(b"RIFF"));
        std::fs::write(&i, b"junk").unwrap();
        assert_eq!(decode_cli(i.to_str(), o.to_str()), 1);
        assert_eq!(decode_cli(None, None), 2);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// node on every OS (gap 3d, IKE-229).
    #[test]
    fn a_program_that_hangs_is_killed() {
        let node = |js: &str| {
            let mut c = Command::new(crate::platform::program("node"));
            c.args(["-e", js]);
            c
        };
        let t = Instant::now();
        assert!(run(node("setTimeout(() => {}, 5000)"), Duration::from_millis(200)).unwrap_err().contains("timed out"));
        assert!(t.elapsed() < Duration::from_secs(3));
        assert!(run(node("process.exitCode = 1"), Duration::from_secs(5)).unwrap_err().starts_with("exit 1"));
    }

    #[test]
    fn whispers_text_drops_what_is_in_brackets() {
        assert_eq!(words("\n [BLANK_AUDIO]\n"), Heard::Nothing);
        assert_eq!(words(""), Heard::Nothing);
        assert_eq!(words(" Xin chào.\n  [Music] Có gì chạy?\n"), Heard::Words("Xin chào. Có gì chạy?".into()));
    }
}
