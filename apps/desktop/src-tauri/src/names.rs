//! Tells a website that no longer exists from one that does not answer. The HTTP client says the same about both.

use std::net::ToSocketAddrs;

#[tauri::command(async)]
pub fn has_address(host: &str) -> bool {
    (host.trim_matches(['[', ']']), 443)
        .to_socket_addrs()
        .is_ok()
}
