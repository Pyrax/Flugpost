//! Connections to mail servers, for the engine. It knows how to talk to them; this side only keeps the lines open and
//! encrypted. What is said on them is never written down anywhere.

use serde::Deserialize;
use std::{
    collections::HashMap,
    error::Error,
    io,
    net::{IpAddr, SocketAddr},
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
    rustls::{
        ClientConfig, DigitallySignedStruct, Error as TlsError, RootCertStore, SignatureScheme,
        client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier},
        pki_types::{CertificateDer, ServerName, UnixTime},
    },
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

/// For a mail server on this computer.
static AT_HOME: LazyLock<Arc<ClientConfig>> = LazyLock::new(|| {
    let mut config = ClientConfig::clone(&TRUSTED);
    config
        .dangerous()
        .set_certificate_verifier(Arc::new(Anyone));
    Arc::new(config)
});

/// Programs such as Proton Mail Bridge make their certificate themselves, so nobody else can vouch for it.
#[derive(Debug)]
struct Anyone;

impl ServerCertVerifier for Anyone {
    fn verify_server_cert(
        &self,
        _: &CertificateDer<'_>,
        _: &[CertificateDer<'_>],
        _: &ServerName<'_>,
        _: &[u8],
        _: UnixTime,
    ) -> Result<ServerCertVerified, TlsError> {
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        _: &[u8],
        _: &CertificateDer<'_>,
        _: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, TlsError> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn verify_tls13_signature(
        &self,
        _: &[u8],
        _: &CertificateDer<'_>,
        _: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, TlsError> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        let known = TRUSTED.crypto_provider().signature_verification_algorithms;
        known.supported_schemes()
    }
}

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

/// Nothing that is said to this computer itself ever leaves it, so nobody can listen or answer in the place of the server.
/// Another name that leads here proves itself like all others.
fn is_at_home(host: &str, stream: &TcpStream) -> bool {
    let is_named = host
        .parse()
        .map_or(host == "localhost", |ip: IpAddr| ip.is_loopback());
    cfg!(desktop) && is_named && stream.peer_addr().is_ok_and(|peer| peer.ip().is_loopback())
}

async fn encrypt(host: &str, stream: TcpStream) -> Answer<TlsStream<TcpStream>> {
    let trusted = if is_at_home(host, &stream) {
        &AT_HOME
    } else {
        &TRUSTED
    };
    let name = ServerName::try_from(host.to_owned())?;
    let connector = TlsConnector::from(Arc::clone(trusted));
    Ok(connector.connect(name, stream).await?)
}

async fn open(host: &str, port: u16) -> Answer<u32> {
    let connect = async {
        let stream = reach(host, port).await?;
        // Commands are short, and each of them waits for an answer.
        stream.set_nodelay(true)?;
        encrypt(host, stream).await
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
            let id = open(&host, port).await?;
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
    use tokio_rustls::rustls::{
        ServerConfig, ServerConnection, Stream,
        pki_types::{PrivatePkcs8KeyDer, pem::PemObject},
    };

    const HOMEMADE: &[u8] = b"-----BEGIN CERTIFICATE-----
MIHrMIGeoAMCAQICAQcwBQYDK2VwMBQxEjAQBgNVBAMMCTEyNy4wLjAuMTAgFw0y
NjAxMDEwMDAwMDBaGA8yMTI2MDEwMTAwMDAwMFowFDESMBAGA1UEAwwJMTI3LjAu
MC4xMCowBQYDK2VwAyEA6kpsY+KcUgq+9VB7Ey7F+ZVHdq6+vnuSQh7qaRRG0iyj
EzARMA8GA1UdEwEB/wQFMAMBAf8wBQYDK2VwA0EAx/QRxeY39yyG6X2Hae2Z7tOQ
C1zOgOGJrpFGJQTk9AG8oElf1LmX+/IbrUWFSkFfi5CeAJTQgSGrSSLq/TNFCQ==
-----END CERTIFICATE-----";

    /// A mail server that made its certificate itself, with a key of only sevens.
    fn homemade_server() -> u16 {
        let frame = b"\x30\x2e\x02\x01\x00\x30\x05\x06\x03\x2b\x65\x70\x04\x22\x04\x20";
        let key = PrivatePkcs8KeyDer::from([&frame[..], &[7; 32]].concat());
        let cert = CertificateDer::from_pem_slice(HOMEMADE).unwrap();
        #[expect(deprecated)]
        let config = ServerConfig::builder()
            .with_no_client_auth()
            .with_single_cert(vec![cert], key.into())
            .unwrap();
        let config = Arc::new(config);
        let server = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = server.local_addr().unwrap().port();
        thread::spawn(move || {
            for visitor in server.incoming() {
                let mut line = ServerConnection::new(config.clone()).unwrap();
                let _ = Stream::new(&mut line, &mut visitor.unwrap()).write_all(b"* OK Hello.\r\n");
            }
        });
        port
    }

    #[test]
    fn takes_a_homemade_certificate_only_from_this_computer() {
        let port = homemade_server();
        for host in ["127.0.0.1", "localhost"] {
            let host = host.into();
            assert!(block_on(answer(Wish::Open { host, port })).is_ok());
        }
        for host in ["mail.example", "192.168.1.2"] {
            let elsewhere = async { encrypt(host, reach("127.0.0.1", port).await?).await };
            let problem = block_on(elsewhere).unwrap_err().to_string();
            assert!(problem.contains("invalid peer certificate"), "{problem}");
        }
    }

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
