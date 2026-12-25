//! Loads pages for the engine. A whole page is one question, because each one has to go through the window, and that
//! takes a phone longer than the page itself.

use serde::{Deserialize, Serialize};
use std::{error::Error, str::FromStr, sync::LazyLock, time::Duration};
use tauri::ipc::Response;
use tauri_plugin_http::reqwest::{
    self, Client, Method,
    header::{CONTENT_LENGTH, HeaderValue},
    redirect::Policy,
};

/// One for all pages, because getting ready for encryption takes a while too.
static CLIENT: LazyLock<Client> = LazyLock::new(|| {
    // The engine follows redirects itself, because a key must not go to another website.
    let client = Client::builder()
        .redirect(Policy::none())
        // An AI may think for minutes, but a connection is there soon or never.
        .connect_timeout(Duration::from_secs(20));
    #[cfg(target_os = "linux")]
    let client = if knows_proxy() {
        client
    } else {
        client.proxy(reqwest::Proxy::custom(|url| find_proxy(url.as_str())))
    };
    client.build().expect("the network could not be prepared")
});

/// The HTTP client takes a proxy from the environment by itself, and that one comes first.
#[cfg(target_os = "linux")]
fn knows_proxy() -> bool {
    ["http_proxy", "https_proxy", "all_proxy"]
        .iter()
        .flat_map(|name| [name.to_string(), name.to_uppercase()])
        .any(|name| std::env::var(name).is_ok_and(|proxy| !proxy.is_empty()))
}

/// The proxy that the settings of the desktop name for this address, with their exceptions. WebKit asks them by itself.
#[cfg(target_os = "linux")]
#[tauri::command(async)]
pub fn find_proxy(url: &str) -> Option<String> {
    use gio::{Cancellable, ProxyResolver, prelude::ProxyResolverExt};
    if knows_proxy() {
        return None;
    }
    // Some networks have a script for this, which has to be loaded first.
    let find = || ProxyResolver::default().lookup(url, Cancellable::NONE);
    let first = tokio::task::block_in_place(find).ok()?.into_iter().next()?;
    // "direct://" stands for none.
    first.starts_with("http").then(|| first.into())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    url: String,
    method: String,
    headers: Vec<(String, String)>,
    body: Option<String>,
    max_bytes: usize,
    /// Leaves the rest of a page that is larger. Otherwise nothing of it is of use.
    only_start: bool,
    /// In milliseconds.
    timeout: u64,
}

#[derive(Serialize)]
struct Head {
    status: u16,
    headers: Vec<(String, String)>,
}

/// The answer is the length of the head in four bytes, the head as JSON, and the body as it came.
pub async fn load(request: Request) -> Result<Vec<u8>, String> {
    fetch(request).await.map_err(|error| {
        let Some(problem) = error.downcast_ref::<reqwest::Error>() else {
            return error.to_string();
        };
        if problem.is_timeout() {
            return "The request timed out.".into();
        }
        let mut reason: &dyn Error = problem;
        while let Some(source) = reason.source() {
            reason = source;
        }
        // Of the last reasons, only this one helps someone. Another one is "connection abort", which sounds like a
        // timeout to the engine.
        let reason = reason.to_string();
        if reason.starts_with("invalid peer certificate") {
            return format!("error sending request: {reason}");
        }
        problem.to_string()
    })
}

async fn fetch(request: Request) -> Result<Vec<u8>, Box<dyn Error + Send + Sync>> {
    let method = Method::from_str(&request.method)?;
    let mut call = CLIENT
        .request(method.clone(), request.url)
        .timeout(Duration::from_millis(request.timeout));
    for (name, value) in request.headers {
        call = call.header(name, value);
    }
    if let Some(body) = request.body {
        call = call.body(body);
    } else if matches!(method, Method::POST | Method::PUT) {
        // Some servers insist on it.
        call = call.header(CONTENT_LENGTH, HeaderValue::from_static("0"));
    }
    let mut answer = call.send().await?;
    let head = serde_json::to_vec(&Head {
        status: answer.status().as_u16(),
        headers: answer
            .headers()
            .iter()
            .map(|(name, value)| {
                let value = String::from_utf8_lossy(value.as_bytes());
                (name.to_string(), value.into())
            })
            .collect(),
    })?;
    let mut bytes = u32::try_from(head.len())?.to_le_bytes().to_vec();
    bytes.extend(head);
    let is_useless = !request.only_start
        && answer
            .content_length()
            .is_some_and(|size| size > request.max_bytes as u64);
    let mut left = if is_useless { 0 } else { request.max_bytes + 1 };
    while left > 0
        && let Some(part) = answer.chunk().await?
    {
        bytes.extend_from_slice(&part);
        left = left.saturating_sub(part.len());
    }
    Ok(bytes)
}

#[tauri::command]
pub async fn load_page(request: Request) -> Result<Response, String> {
    load(request).await.map(Response::new)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpListener,
        thread,
    };
    use tauri::async_runtime::block_on;

    /// Asks a website that says `answer` once.
    fn ask(answer: &'static [u8], max_bytes: usize, only_start: bool) -> (String, Vec<u8>) {
        let website = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/", website.local_addr().unwrap());
        let visit = thread::spawn(move || {
            let (mut visitor, _) = website.accept().unwrap();
            let _ = visitor.read(&mut [0; 2000]).unwrap();
            let _ = visitor.write_all(answer);
        });
        let bytes = block_on(load(Request {
            url,
            method: "GET".into(),
            headers: vec![("X-Name".into(), "Ada".into())],
            body: None,
            max_bytes,
            only_start,
            timeout: 5000,
        }))
        .unwrap();
        visit.join().unwrap();
        let (size, rest) = bytes.split_at(4);
        let size = u32::from_le_bytes(size.try_into().unwrap()) as usize;
        let head = String::from_utf8(rest[..size].to_vec()).unwrap();
        (head, rest[size..].to_vec())
    }

    #[test]
    fn says_that_there_is_no_answer() {
        let nobody = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("https://{}/", nobody.local_addr().unwrap());
        // Not a word of this is encrypted.
        let visit = thread::spawn(move || {
            let (mut visitor, _) = nobody.accept().unwrap();
            let _ = visitor.read(&mut [0; 2000]).unwrap();
            let _ = visitor.write_all(b"HTTP/1.1 200 OK\r\n\r\n");
        });
        let request = r#"{"url":"URL","method":"GET","headers":[],"body":null,"maxBytes":9,"onlyStart":false,"timeout":5000}"#;
        let request = serde_json::from_str(&request.replace("URL", &url)).unwrap();
        let problem = block_on(load(request)).unwrap_err();
        visit.join().unwrap();
        assert!(problem.starts_with("error sending request"), "{problem}");
    }

    #[test]
    fn hands_over_the_head_and_the_body() {
        let (head, body) = ask(
            b"HTTP/1.1 302 Found\r\nLocation: /next\r\nContent-Length: 5\r\n\r\nh\xffllo",
            100,
            false,
        );
        assert_eq!(
            head,
            r#"{"status":302,"headers":[["location","/next"],["content-length","5"]]}"#
        );
        assert_eq!(body, b"h\xffllo");
    }

    #[test]
    fn leaves_what_is_too_large() {
        let large = b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhello";
        assert_eq!(ask(large, 3, false).1, b"");
        assert_eq!(ask(large, 3, true).1.len(), 5);
    }

    #[test]
    fn takes_compressed_pages() {
        // "hello", as gzip writes it.
        let packed = b"HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nConnection: close\r\n\r\n\
            \x1f\x8b\x08\x00\x00\x00\x00\x00\x02\x03\xcb\x48\xcd\xc9\xc9\x07\x00\x86\xa6\x10\x36\x05\x00\x00\x00";
        assert_eq!(ask(packed, 100, false).1, b"hello");
    }
}
