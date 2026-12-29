//! Offline example. The listener and canonical origin are always IPv4 loopback.
#![forbid(unsafe_code)]
mod library;
mod site;
#[cfg(test)]
mod tests;

use http::Request;
use site::Site;
use std::io;
use tiny_http::{Header, Response, Server};

/// Convert an actual HTTP request without projecting any identity headers
/// into document facts or generation prompts.
fn serve(site: &Site, mut incoming: tiny_http::Request) -> io::Result<()> {
    let mut request = Request::builder()
        .method(incoming.method().as_str())
        .uri(incoming.url());
    for header in incoming.headers() {
        request = request.header(header.field.as_str().as_str(), header.value.as_str());
    }
    let result = match request.body(()) {
        Ok(request) => site.handle(&request, incoming.as_reader()),
        Err(_) => site::reject(400),
    };
    let (parts, body) = result.into_parts();
    let mut response =
        Response::from_data(body.into_bytes()).with_status_code(parts.status.as_u16());
    for (name, value) in &parts.headers {
        response.add_header(
            Header::from_bytes(name.as_str(), value.as_bytes()).expect("ASCII headers"),
        );
    }
    incoming.respond(response)
}

fn main() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    match std::env::args().nth(1).as_deref() {
        Some("files") => {
            serde_json::to_writer(io::stdout(), &site::public_files()?)?;
            return Ok(());
        }
        Some("export") => {
            serde_json::to_writer_pretty(io::stdout(), &site::public_export()?)?;
            return Ok(());
        }
        None => (),
        _ => return Err(io::Error::other("expected no arguments, export or files").into()),
    }
    let server = Server::http("127.0.0.1:8081")?;
    let address = server.server_addr().to_ip().expect("TCP listener");
    let site = Site::new(
        address,
        [
            std::env::var("SITE_AGENT_ALICE").ok(),
            std::env::var("SITE_AGENT_BOB").ok(),
        ],
    )?;
    eprintln!("Library at http://{address}/ (Ctrl+C to stop)");
    for request in server.incoming_requests() {
        if serve(&site, request).is_err() {
            eprintln!("Response failed");
        }
    }
    Ok(())
}
