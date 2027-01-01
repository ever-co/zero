//! Run with cargo run --locked --example documents [-- export] from rust/web.
use ever_zero_web::{
    application::{DocumentApplication, DocumentSource, LoadContext},
    plan::{Document, DocumentError},
    routes::{Access, DocumentMatch, DocumentRoute, DocumentTable},
};
use std::io;
use tiny_http::{Header, Request, Response, Server};

struct Notes;

impl DocumentSource for Notes {
    type Principal = ();

    fn load(
        &self,
        matched: &DocumentMatch<'_>,
        _: LoadContext<'_, Self::Principal>,
    ) -> Result<Document, DocumentError> {
        match matched.params.get("slug").map(String::as_str) {
            None => Document::article("Field notes", &["Read the latest entry at /notes/coast."]),
            Some("coast") => Document::article(
                "Coast & estuary",
                &["Herons at low tide.", "Rain after dusk."],
            ),
            _ => Err(DocumentError::NotFound),
        }
    }
}

fn application() -> DocumentApplication<Notes> {
    let routes = ["/", "/notes/:slug"]
        .into_iter()
        .map(|pattern| DocumentRoute {
            pattern: pattern.into(),
            access: Access::Public,
            layouts: vec!["Main".into()],
        })
        .collect();
    DocumentApplication::new(DocumentTable::compile(routes).expect("fixed routes"), Notes)
}

fn serve(app: &DocumentApplication<Notes>, incoming: Request) -> io::Result<()> {
    let mut request = http::Request::builder()
        .method(incoming.method().as_str())
        .uri(incoming.url());
    for header in incoming.headers() {
        request = request.header(header.field.as_str().as_str(), header.value.as_str());
    }
    let Ok(request) = request.body(()) else {
        return incoming.respond(
            Response::empty(400)
                .with_header(Header::from_bytes("cache-control", "private, no-store").unwrap()),
        );
    };
    // This example has no identity provider. A private route would stay closed.
    let (parts, body) = app.handle(&request, None).into_parts();
    let mut response =
        Response::from_data(body.into_bytes()).with_status_code(parts.status.as_u16());
    for (name, value) in &parts.headers {
        response.add_header(
            Header::from_bytes(name.as_str(), value.as_bytes()).expect("ASCII response headers"),
        );
    }
    incoming.respond(response)
}

fn main() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let app = application();
    if std::env::args().nth(1).as_deref() == Some("export") {
        let artifact = app
            .export_static(&["/", "/notes/coast"])
            .map_err(|error| io::Error::other(format!("export failed: {error:?}")))?;
        serde_json::to_writer_pretty(io::stdout(), &artifact)?;
        return Ok(());
    }
    let server = Server::http("127.0.0.1:8080")?;
    eprintln!("Serving http://{} (Ctrl+C to stop)", server.server_addr());
    for request in server.incoming_requests() {
        if let Err(error) = serve(&app, request) {
            eprintln!("Response failed: {error}");
        }
    }
    Ok(())
}

#[test]
fn loopback_http() {
    use std::{
        io::{Read, Write},
        net::TcpStream,
        time::Duration,
    };

    let server = Server::http("127.0.0.1:0").unwrap();
    let timeout = Duration::from_secs(10);
    let mut client = TcpStream::connect(server.server_addr().to_ip().unwrap()).unwrap();
    client.set_read_timeout(Some(timeout)).unwrap();
    client.write_all(b"GET /notes/coast HTTP/1.1\r\nHost: localhost\r\nAccept: text/html\r\nConnection: close\r\n\r\n").unwrap();
    let incoming = server.recv_timeout(timeout).unwrap().unwrap();
    serve(&application(), incoming).unwrap();
    let mut wire = String::new();
    client.read_to_string(&mut wire).unwrap();
    assert!(wire.starts_with("HTTP/1.1 200"));
    assert!(
        wire.to_ascii_lowercase()
            .contains("content-type: text/html; charset=utf-8")
    );
    assert!(wire.contains("Coast &amp; estuary"));
}
