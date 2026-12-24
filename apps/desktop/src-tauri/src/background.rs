//! Android wakes the app without a window to look for news. Engine.kt calls this then, in place of the commands that
//! Tauri would answer.

use crate::{db, phone::context};
use base64::{Engine, prelude::BASE64_STANDARD};
use jni::{
    JNIEnv,
    objects::{JByteArray, JClass, JString},
    sys::jstring,
};
use serde::{Deserialize, Serialize};
use std::{
    path::Path,
    ptr::null_mut,
    str::FromStr,
    sync::{LazyLock, OnceLock},
    time::Duration,
};
use tauri::async_runtime::block_on;
use tauri_plugin_http::reqwest::{Client, Method, redirect::Policy};

/// A little more than the engine reads of any answer.
const MOST_BYTES: usize = 13_000_000;

static DB: OnceLock<db::Db> = OnceLock::new();
static CLIENT: LazyLock<Client> = LazyLock::new(|| {
    Client::builder()
        // The engine follows redirects itself, because a key must not go to another website.
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(120))
        .build()
        .expect("the network could not be prepared")
});

type Answer<T> = Result<T, Box<dyn std::error::Error>>;

#[derive(Deserialize)]
struct Request {
    url: String,
    method: String,
    headers: Vec<(String, String)>,
    body: Option<String>,
}

#[derive(Serialize)]
struct Response {
    status: u16,
    headers: Vec<(String, String)>,
    body: String,
}

async fn send(request: Request) -> Answer<Response> {
    let mut call = CLIENT.request(Method::from_str(&request.method)?, request.url);
    for (name, value) in request.headers {
        call = call.header(name, value);
    }
    if let Some(body) = request.body {
        call = call.body(body);
    }
    let mut answer = call.send().await?;
    let mut bytes = Vec::new();
    while let Some(part) = answer.chunk().await? {
        bytes.extend_from_slice(&part);
        if bytes.len() > MOST_BYTES {
            break;
        }
    }
    let headers = answer.headers().iter();
    Ok(Response {
        status: answer.status().as_u16(),
        headers: headers
            .map(|(name, value)| {
                (
                    name.to_string(),
                    String::from_utf8_lossy(value.as_bytes()).into(),
                )
            })
            .collect(),
        body: BASE64_STANDARD.encode(&bytes),
    })
}

fn database() -> Answer<&'static db::Db> {
    DB.get().ok_or("The database is not open.".into())
}

/// Hands an answer to Kotlin, and a problem as an exception.
fn hand_over(env: &mut JNIEnv<'_>, answer: Answer<String>) -> jstring {
    let problem = match answer.and_then(|text| Ok(env.new_string(text)?)) {
        Ok(text) => return text.into_raw(),
        Err(problem) => problem.to_string(),
    };
    let _ = env.throw_new("java/lang/RuntimeException", problem);
    null_mut()
}

#[unsafe(no_mangle)]
extern "system" fn Java_io_github_pyrax_flugpost_Engine_asset<'a>(
    mut env: JNIEnv<'a>,
    _: JClass<'a>,
    path: JString<'a>,
) -> JByteArray<'a> {
    let mut find = || -> Option<JByteArray<'a>> {
        let path: String = env.get_string(&path).ok()?.into();
        let file = context().assets().get(&path.into())?.into_owned();
        env.byte_array_from_slice(&file).ok()
    };
    find().unwrap_or_default()
}

#[unsafe(no_mangle)]
extern "system" fn Java_io_github_pyrax_flugpost_Engine_open(
    mut env: JNIEnv<'_>,
    _: JClass<'_>,
    file: JString<'_>,
) {
    let mut open = || -> Answer<()> {
        if DB.get().is_none() {
            let file: String = env.get_string(&file)?.into();
            let _ = DB.set(db::Db::open(Path::new(&file))?);
        }
        Ok(())
    };
    if let Err(problem) = open() {
        let _ = env.throw_new("java/lang/RuntimeException", problem.to_string());
    }
}

#[unsafe(no_mangle)]
extern "system" fn Java_io_github_pyrax_flugpost_Engine_all(
    mut env: JNIEnv<'_>,
    _: JClass<'_>,
    sql: JString<'_>,
    params: JString<'_>,
) -> jstring {
    let mut read = || -> Answer<String> {
        let sql: String = env.get_string(&sql)?.into();
        let params: String = env.get_string(&params)?.into();
        let rows = database()?.all(&sql, serde_json::from_str(&params)?)?;
        Ok(serde_json::to_string(&rows)?)
    };
    let answer = read();
    hand_over(&mut env, answer)
}

#[unsafe(no_mangle)]
extern "system" fn Java_io_github_pyrax_flugpost_Engine_batch(
    mut env: JNIEnv<'_>,
    _: JClass<'_>,
    statements: JString<'_>,
) {
    let mut write = || -> Answer<()> {
        let statements: String = env.get_string(&statements)?.into();
        Ok(database()?.batch(serde_json::from_str(&statements)?)?)
    };
    if let Err(problem) = write() {
        let _ = env.throw_new("java/lang/RuntimeException", problem.to_string());
    }
}

#[unsafe(no_mangle)]
extern "system" fn Java_io_github_pyrax_flugpost_Engine_fetch(
    mut env: JNIEnv<'_>,
    _: JClass<'_>,
    request: JString<'_>,
) -> jstring {
    let mut fetch = || -> Answer<String> {
        let request: String = env.get_string(&request)?.into();
        let response = block_on(send(serde_json::from_str(&request)?))?;
        Ok(serde_json::to_string(&response)?)
    };
    let answer = fetch();
    hand_over(&mut env, answer)
}
