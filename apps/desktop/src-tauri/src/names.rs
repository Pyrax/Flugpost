//! Tells a website that no longer exists from one that does not answer. The HTTP client says the same about both.

use std::net::ToSocketAddrs;
use tokio::task::block_in_place;

#[tauri::command(async)]
pub fn has_address(host: &str) -> bool {
    let host = host.trim_matches(['[', ']']);
    // Without a network this can take long.
    block_in_place(|| (host, 443).to_socket_addrs()).is_ok()
}
