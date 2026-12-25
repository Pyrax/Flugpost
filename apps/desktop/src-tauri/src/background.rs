//! Android wakes the app without a window to look for news. Engine.kt calls this then, in place of the commands that
//! Tauri would answer.

use crate::{db, mail, network, phone::context};
use jni::{
    JNIEnv,
    objects::{JByteArray, JClass, JString},
    sys::jstring,
};
use std::{path::Path, ptr::null_mut, sync::OnceLock};
use tauri::async_runtime::block_on;

static DB: OnceLock<db::Db> = OnceLock::new();

type Answer<T> = Result<T, Box<dyn std::error::Error + Send + Sync>>;

fn database() -> Answer<&'static db::Db> {
    DB.get().ok_or("The database is not open.".into())
}

/// Hands a problem to Kotlin as an exception.
fn hand_over<T>(env: &mut JNIEnv<'_>, answer: Answer<T>) -> Option<T> {
    answer
        .map_err(|problem| env.throw_new("java/lang/RuntimeException", problem.to_string()))
        .ok()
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
            let _ = DB.set(db::Db::beside(Path::new(&file)));
        }
        Ok(())
    };
    let answer = open();
    hand_over(&mut env, answer);
}

#[unsafe(no_mangle)]
extern "system" fn Java_io_github_pyrax_flugpost_Engine_read(
    mut env: JNIEnv<'_>,
    _: JClass<'_>,
    queries: JString<'_>,
) -> jstring {
    let mut read = || -> Answer<jstring> {
        let queries: String = env.get_string(&queries)?.into();
        let answers = database()?.read(serde_json::from_str(&queries)?);
        Ok(env.new_string(serde_json::to_string(&answers)?)?.into_raw())
    };
    let answer = read();
    hand_over(&mut env, answer).unwrap_or(null_mut())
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
    let answer = write();
    hand_over(&mut env, answer);
}

#[unsafe(no_mangle)]
extern "system" fn Java_io_github_pyrax_flugpost_Engine_load<'a>(
    mut env: JNIEnv<'a>,
    _: JClass<'a>,
    request: JString<'a>,
) -> JByteArray<'a> {
    let mut load = || -> Answer<JByteArray<'a>> {
        let request: String = env.get_string(&request)?.into();
        let page = block_on(network::load(serde_json::from_str(&request)?))?;
        Ok(env.byte_array_from_slice(&page)?)
    };
    let answer = load();
    hand_over(&mut env, answer).unwrap_or_default()
}

#[unsafe(no_mangle)]
extern "system" fn Java_io_github_pyrax_flugpost_Engine_mail<'a>(
    mut env: JNIEnv<'a>,
    _: JClass<'a>,
    wish: JString<'a>,
) -> JByteArray<'a> {
    let mut ask = || -> Answer<JByteArray<'a>> {
        let wish: String = env.get_string(&wish)?.into();
        let bytes = block_on(mail::answer(serde_json::from_str(&wish)?))?;
        Ok(env.byte_array_from_slice(&bytes)?)
    };
    let answer = ask();
    hand_over(&mut env, answer).unwrap_or_default()
}
