//! Connections to mail servers, for the engine. It knows how to talk to them; this side only keeps the lines open and
//! encrypted. What is said on them is never written down anywhere.

use serde::Deserialize;
use std::{
    collections::HashMap,
    error::Error,
    io,
    net::SocketAddr,
    sync::{Arc, LazyLock, Mutex, MutexGuard, PoisonError},
    time::{Duration, Instant},
};
use tauri::ipc::Response;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpStream, lookup_host},
    sync::Mutex as Turn,
    time::timeout,
};
use tokio_rustls::{
    TlsConnector,
    client::TlsStream,
    rustls::{ClientConfig, RootCertStore, pki_types::ServerName},
};

/// Everything the engine can wish for, in one command.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Wish {
    /// Answers with the number of the line.
    Open {
        host: String,
        port: u16,
    },
    /// Says the text, if there is any, and answers with what comes next.
    Talk {
        line: u32,
        text: String,
    },
    Close {
        line: u32,
    },
}

struct Line {
    stream: Arc<Turn<TlsStream<TcpStream>>>,
    used: Instant,
}

#[derive(Default)]
struct Lines {
    open: HashMap<u32, Line>,
    last: u32,
}

static LINES: LazyLock<Mutex<Lines>> = LazyLock::new(Mutex::default);

fn lines() -> MutexGuard<'static, Lines> {
    LINES.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The same authorities that browsers trust.
static TRUSTED: LazyLock<Arc<ClientConfig>> = LazyLock::new(|| {
    let roots = RootCertStore::from_iter(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    // rustls prefers another library by now, but everything else in this app that is encrypted uses ring as well.
    #[expect(deprecated)]
    let config = ClientConfig::builder()
        .with_root_certificates(roots)
        .with_no_client_auth();
    Arc::new(config)
});

const PATIENCE: Duration = Duration::from_secs(30);
/// A page that was loaded anew forgets its lines.
const FORGOTTEN: Duration = Duration::from_secs(300);
/// What fits into one answer.
const MOST: usize = 1 << 20;

type Answer<T> = Result<T, Box<dyn Error + Send + Sync>>;

/// Some networks promise IPv6 and then lose everything that is sent there, so it gets only a moment where there is IPv4.
async fn reach(host: &str, port: u16) -> io::Result<TcpStream> {
    let (six, four): (Vec<_>, Vec<_>) = lookup_host((host, port))
        .await?
        .partition(SocketAddr::is_ipv6);
    if four.is_empty() {
        return TcpStream::connect(&six[..]).await;
    }
    if !six.is_empty()
        && let Ok(Ok(stream)) = timeout(Duration::from_secs(4), TcpStream::connect(&six[..])).await
    {
        return Ok(stream);
    }
    TcpStream::connect(&four[..]).await
}

async fn open(host: String, port: u16, trusted: Arc<ClientConfig>) -> Answer<u32> {
    let name = ServerName::try_from(host.clone())?;
    let connect = async {
        let stream = reach(&host, port).await?;
        // Commands are short, and each of them waits for an answer.
        stream.set_nodelay(true)?;
        TlsConnector::from(trusted).connect(name, stream).await
    };
    let stream = timeout(PATIENCE, connect).await??;
    let mut lines = lines();
    lines.open.retain(|_, line| line.used.elapsed() < FORGOTTEN);
    lines.last = lines.last.wrapping_add(1);
    let id = lines.last;
    let stream = Arc::new(Turn::new(stream));
    let used = Instant::now();
    lines.open.insert(id, Line { stream, used });
    Ok(id)
}

async fn talk(id: u32, text: &str) -> Answer<Vec<u8>> {
    let stream = {
        let mut lines = lines();
        let line = lines.open.get_mut(&id).ok_or("This line is closed.")?;
        line.used = Instant::now();
        line.stream.clone()
    };
    let mut stream = stream.lock().await;
    if !text.is_empty() {
        timeout(PATIENCE, async {
            stream.write_all(text.as_bytes()).await?;
            stream.flush().await
        })
        .await??;
    }
    let mut bytes = Vec::new();
    timeout(PATIENCE, stream.read_buf(&mut bytes)).await??;
    // Each answer takes a phone longer than what is in it, so what has arrived already comes along.
    while !bytes.is_empty()
        && bytes.len() < MOST
        && let Ok(more) = timeout(Duration::from_millis(3), stream.read_buf(&mut bytes)).await
        && more.is_ok_and(|size| size > 0)
    {}
    Ok(bytes)
}

pub async fn answer(wish: Wish) -> Answer<Vec<u8>> {
    match wish {
        Wish::Open { host, port } => {
            let id = open(host, port, TRUSTED.clone()).await?;
            Ok(id.to_string().into_bytes())
        }
        Wish::Talk { line, text } => talk(line, &text).await,
        Wish::Close { line } => {
            lines().open.remove(&line);
            Ok(Vec::new())
        }
    }
}

#[tauri::command]
pub async fn mail(wish: Wish) -> Result<Response, String> {
    let bytes = answer(wish).await.map_err(|error| error.to_string())?;
    Ok(Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::Write, net::TcpListener, thread};
    use tauri::async_runtime::block_on;

    #[test]
    fn says_nothing_to_a_server_that_does_not_encrypt() {
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = server.local_addr().unwrap().port();
        let visit = thread::spawn(move || {
            let (mut visitor, _) = server.accept().unwrap();
            let _ = visitor.write_all(b"* OK Hello.\r\n");
        });
        let host = "127.0.0.1".into();
        assert!(block_on(answer(Wish::Open { host, port })).is_err());
        visit.join().unwrap();
    }

    #[test]
    fn knows_no_line_that_was_not_opened() {
        let text = "a1 CAPABILITY\r\n".into();
        assert!(block_on(answer(Wish::Talk { line: 7, text })).is_err());
    }
}
