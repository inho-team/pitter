use super::Config;
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    io::{self, BufRead, BufReader, Read, Write},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{
        Mutex,
        mpsc::{self, Receiver, RecvTimeoutError, SyncSender},
    },
    thread,
    time::Duration,
};
use tempfile::{NamedTempFile, TempDir};
use tiny_skia::Pixmap;

const SCRIPT: &str = include_str!("city.py");
pub(super) struct Session {
    dir: TempDir,
    child: Child,
    requests: SyncSender<(f32, f32)>,
    responses: Receiver<io::Result<()>>,
    job: Vec<u8>,
}

fn blender() -> PathBuf {
    let mac = PathBuf::from("/Applications/Blender.app/Contents/MacOS/Blender");
    env::var_os("BLENDER")
        .filter(|p| !p.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| if mac.is_file() { mac } else { "blender".into() })
}

impl Session {
    fn start(job: Vec<u8>) -> io::Result<Self> {
        let dir = tempfile::tempdir()?;
        let script = dir.path().join("city.py");
        fs::write(&script, SCRIPT)?;
        fs::write(dir.path().join("job.json"), &job)?;
        let child = Command::new(blender())
            .args([
                "-b",
                "--factory-startup",
                "--disable-autoexec",
                "--python-exit-code",
                "1",
                "--python",
            ])
            .arg(script)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .map_err(|e| {
                io::Error::other(format!(
                    "check the path of the Blender 5.3 executable (BLENDER). {e}"
                ))
            })?;
        Self::connect(dir, child, job)
    }

    fn connect(dir: TempDir, child: Child, job: Vec<u8>) -> io::Result<Self> {
        let (requests, incoming) = mpsc::sync_channel(1);
        let (outgoing, responses) = mpsc::sync_channel(1);
        let mut session = Self {
            dir,
            child,
            requests,
            responses,
            job,
        };
        let mut input = session
            .child
            .stdin
            .take()
            .ok_or_else(|| io::Error::other("missing Blender stdin"))?;
        let mut output = BufReader::new(
            session
                .child
                .stdout
                .take()
                .ok_or_else(|| io::Error::other("missing Blender stdout"))?,
        );
        // The caller can enforce the deadline and stop the child even if I/O stalls.
        thread::Builder::new()
            .name("blender-frames".into())
            .spawn(move || {
                while let Ok((elapsed, duration)) = incoming.recv() {
                    let result = writeln!(input, "[{elapsed},{duration}]")
                        .map_err(|e| {
                            io::Error::new(e.kind(), format!("writing Blender frame request: {e}"))
                        })
                        .and_then(|_| wait_for_frame(&mut output));
                    let failed = result.is_err();
                    if outgoing.send(result).is_err() || failed {
                        break;
                    }
                }
            })?;
        Ok(session)
    }

    fn render(&mut self, elapsed: f32, duration: f32, timeout: Duration) -> io::Result<Vec<u8>> {
        self.requests
            .try_send((elapsed, duration))
            .map_err(|_| io::Error::other("Blender worker unavailable"))?;
        match self.responses.recv_timeout(timeout) {
            Ok(result) => result?,
            Err(RecvTimeoutError::Disconnected) => {
                return Err(io::Error::other("Blender worker stopped"));
            }
            Err(RecvTimeoutError::Timeout) => {
                return Err(io::Error::new(
                    io::ErrorKind::TimedOut,
                    format!("Blender frame timed out after {timeout:?}"),
                ));
            }
        }
        let file = self.dir.path().join("render.png");
        let bytes = fs::read(&file)?;
        fs::remove_file(file)?;
        Ok(bytes)
    }
}
impl Drop for Session {
    fn drop(&mut self) {
        // Do not wait for EOF on pipes still held by descendants.
        if let Err(error) = self.child.kill() {
            eprintln!("Cannot stop Blender: {error}");
            return;
        }
        if let Err(error) = self.child.wait() {
            eprintln!("Cannot reap Blender: {error}");
        }
    }
}

fn wait_for_frame(output: &mut impl BufRead) -> io::Result<()> {
    let mut line = Vec::new();
    loop {
        line.clear();
        let count = output
            .by_ref()
            .take(1024 * 1024)
            .read_until(b'\n', &mut line)?;
        if count == 0 {
            return Err(io::Error::new(
                io::ErrorKind::UnexpectedEof,
                "Blender closed its output",
            ));
        }
        if line.last() != Some(&b'\n') {
            return Err(io::Error::other(
                "Incomplete or oversized Blender output line",
            ));
        }
        if line.trim_ascii() == b"PITTER_FRAME_READY" {
            return Ok(());
        }
    }
}

fn render_frame(
    worker: &mut Option<Session>,
    elapsed: f32,
    duration: f32,
    timeout: Duration,
) -> io::Result<Vec<u8>> {
    let session = worker
        .as_mut()
        .ok_or_else(|| io::Error::other("no Blender session"))?;
    let result = session.render(elapsed, duration, timeout);
    if result.is_err() {
        worker.take();
    }
    result
}

fn frame_timeout() -> Duration {
    let seconds = env::var("VENGINE_BLENDER_TIMEOUT_SECS")
        .ok()
        .and_then(|s| s.parse::<u32>().ok())
        .filter(|v| *v > 0)
        .unwrap_or(120);
    Duration::from_secs(seconds.into())
}

fn cache(job: &[u8], elapsed: f32, duration: f32) -> Option<PathBuf> {
    let base = env::var_os("VENGINE_CACHE_DIR")
        .filter(|p| !p.is_empty())
        .map(PathBuf::from)
        .or_else(|| env::var_os("HOME").map(|p| PathBuf::from(p).join(".cache/video-engine")))?;
    let mut hash = Sha256::new();
    hash.update(SCRIPT);
    hash.update(job);
    hash.update(duration.to_le_bytes());
    let exe = blender();
    hash.update(exe.as_os_str().as_encoded_bytes());
    if let Ok(modified) = fs::metadata(exe).and_then(|m| m.modified()) {
        hash.update(format!("{modified:?}"))
    }
    Some(
        base.join("cinematic")
            .join(format!("{:x}", hash.finalize()))
            .join(format!("{:08x}.png", elapsed.to_bits())),
    )
}

fn decode(bytes: &[u8], pm: &mut Pixmap) -> io::Result<()> {
    let img = Pixmap::decode_png(bytes).map_err(io::Error::other)?;
    if img.width() != pm.width() || img.height() != pm.height() {
        return Err(io::Error::other(
            "Blender's output has a different resolution",
        ));
    }
    pm.data_mut().copy_from_slice(img.data());
    Ok(())
}

pub(super) fn frame(
    worker: &Mutex<Option<Session>>,
    config: &Config,
    pm: &mut Pixmap,
    elapsed: f32,
    duration: f32,
) -> io::Result<()> {
    let mut settings = serde_json::to_value(config)?;
    settings["size"] = serde_json::json!([pm.width(), pm.height()]);
    let job = serde_json::to_vec(&settings)?;
    let path = cache(&job, elapsed, duration);
    let mut guard = worker
        .lock()
        .map_err(|_| io::Error::other("Blender session error"))?;
    if let Some(ref file) = path
        && let Ok(data) = fs::read(file)
        && decode(&data, pm).is_ok()
    {
        return Ok(());
    }
    if guard.as_ref().is_none_or(|s| s.job != job) {
        *guard = Some(Session::start(job)?);
    }
    let bytes = render_frame(&mut guard, elapsed, duration, frame_timeout())?;
    decode(&bytes, pm)?;
    save_frame(path, &bytes)
}

fn save_frame(path: Option<PathBuf>, bytes: &[u8]) -> io::Result<()> {
    if let Some(file) = path {
        let dir = file
            .parent()
            .ok_or_else(|| io::Error::other("missing frame cache directory"))?;
        fs::create_dir_all(dir)?;
        let mut tmp = NamedTempFile::new_in(dir)?;
        tmp.write_all(bytes)?;
        tmp.persist(file).map_err(|e| e.error)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cache_write_reports_persist_failure_and_cleans_up() -> io::Result<()> {
        let dir = tempfile::tempdir()?;
        let file = dir.path().join("frame.png");
        fs::create_dir(&file)?;
        assert!(save_frame(Some(file.clone()), b"frame").is_err());
        assert_eq!(fs::read_dir(dir.path())?.count(), 1);
        fs::remove_dir(&file)?;
        save_frame(Some(file.clone()), b"frame")?;
        assert_eq!(fs::read(file)?, b"frame");
        Ok(())
    }

    #[cfg(unix)]
    fn fixture(script: &str) -> io::Result<Session> {
        let dir = tempfile::tempdir()?;
        let child = Command::new("sh")
            .args(["-c", script])
            .current_dir(dir.path())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()?;
        Session::connect(dir, child, Vec::new())
    }

    #[cfg(unix)]
    #[test]
    fn stalled_session_is_reaped_and_replaced() -> io::Result<()> {
        let stalled = fixture("exec sleep 60")?;
        let pid = stalled.child.id();
        let mut worker = Some(stalled);
        let start = std::time::Instant::now();
        let result = render_frame(&mut worker, 0., 1., Duration::from_millis(50));
        assert!(matches!(result,Err(e) if e.kind()==io::ErrorKind::TimedOut));
        assert!(start.elapsed() < Duration::from_secs(5));
        assert!(worker.is_none());
        let status = Command::new("ps")
            .args(["-p", &pid.to_string()])
            .stdout(Stdio::null())
            .status()?;
        assert!(!status.success());
        worker = Some(fixture(
            r#"while read -r frame; do echo log; printf '%s' "$frame" > render.png; echo PITTER_FRAME_READY; done"#,
        )?);
        for elapsed in [1., 2.] {
            let bytes = render_frame(&mut worker, elapsed, 4., Duration::from_secs(5))?;
            assert_eq!(bytes, format!("[{elapsed},4]").as_bytes());
        }
        Ok(())
    }

    #[cfg(unix)]
    #[test]
    fn child_exiting_before_request_reports_blender_write_error() -> io::Result<()> {
        let mut session = fixture("exit 3")?;
        assert_eq!(session.child.wait()?.code(), Some(3));
        let mut worker = Some(session);
        let error = render_frame(&mut worker, 1., 2., Duration::from_secs(5)).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::BrokenPipe);
        assert!(error.to_string().contains("Blender"), "{error}");
        assert!(worker.is_none());
        Ok(())
    }

    #[cfg(unix)]
    #[test]
    fn closed_stdout_does_not_wait_for_a_live_child() -> io::Result<()> {
        let mut worker = Some(fixture("read -r frame; exec 1>&-; exec sleep 60")?);
        let result = render_frame(&mut worker, 1., 2., Duration::from_secs(5));
        assert!(matches!(result,Err(e) if e.kind()==io::ErrorKind::UnexpectedEof));
        assert!(worker.is_none());
        Ok(())
    }

    #[test]
    fn frame_marker_is_an_entire_line() -> io::Result<()> {
        let mut logs = &b"noise PITTER_FRAME_READY\nPITTER_FRAME_READY\r\nnext\n"[..];
        wait_for_frame(&mut logs)?;
        assert_eq!(logs, b"next\n");
        assert!(wait_for_frame(&mut &b"PITTER_FRAME_READY"[..]).is_err());
        assert!(wait_for_frame(&mut &vec![0; 1024 * 1024][..]).is_err());
        Ok(())
    }
}
