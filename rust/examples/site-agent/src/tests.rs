//! End-to-end requests against the same adapter used by the executable.
use super::{serve, site::Site};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::Duration;
use tiny_http::Server;
use uuid::Uuid;

const FIRST: &str =
    r#"{"message":"When does the reading room open? <script>private-marker</script>"}"#;
const SECOND: &str = r#"{"message":"When does the garden close?"}"#;

struct Reply {
    status: u16,
    headers: String,
    body: String,
}

impl Reply {
    fn private(&self, status: u16) {
        assert_eq!(self.status, status);
        assert!(self.headers.contains("cache-control: private, no-store"));
    }

    fn csrf(&self) -> &str {
        self.headers
            .lines()
            .find_map(|line| line.strip_prefix("x-csrf-token: "))
            .unwrap()
    }
}

struct Fixture {
    server: Server,
    site: Site,
    address: SocketAddr,
    credentials: [String; 2],
}

impl Fixture {
    fn start() -> Self {
        let server = Server::http("127.0.0.1:0").unwrap();
        let address = server.server_addr().to_ip().unwrap();
        let credentials = std::array::from_fn(|_| Uuid::new_v4().simple().to_string());
        let site = Site::new(address, credentials.clone().map(Some)).unwrap();
        Self {
            server,
            site,
            address,
            credentials,
        }
    }

    fn request(
        &self,
        method: &str,
        path: &str,
        actor: Option<usize>,
        headers: &str,
        body: &str,
    ) -> Reply {
        let timeout = Duration::from_secs(10);
        let mut client = TcpStream::connect_timeout(&self.address, timeout).unwrap();
        client.set_read_timeout(Some(timeout)).unwrap();
        client.set_write_timeout(Some(timeout)).unwrap();
        let auth = actor
            .map(|i| format!("Authorization: Bearer {}\r\n", self.credentials[i]))
            .unwrap_or_default();
        write!(client,
            "{method} {path} HTTP/1.1\r\nHost: {}\r\n{auth}{headers}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
            self.address, body.len(),
        ).unwrap();
        let incoming = self.server.recv_timeout(timeout).unwrap().unwrap();
        serve(&self.site, incoming).unwrap();
        let mut wire = String::new();
        client.read_to_string(&mut wire).unwrap();
        let (headers, body) = wire.split_once("\r\n\r\n").unwrap();
        let status = headers.split_whitespace().nth(1).unwrap().parse().unwrap();
        Reply {
            status,
            headers: headers.to_ascii_lowercase(),
            body: body.to_owned(),
        }
    }

    fn desk(&self, reader: usize) -> Reply {
        let response = self.request("GET", "/desk", Some(reader), "", "");
        response.private(200);
        response
    }

    fn headers(&self, csrf: &str) -> String {
        format!(
            "Origin: http://{}\r\nContent-Type: application/json\r\nX-CSRF-Token: {csrf}\r\nIdempotency-Key: k1\r\n",
            self.address
        )
    }
}

#[test]
fn public_and_personal_documents_have_different_cache_and_export_boundaries() {
    let host = Fixture::start();
    let page = host.request("GET", "/", None, "", "");
    assert_eq!(page.status, 200);
    assert!(page.body.contains("Central Library"));
    assert!(page.headers.contains("cache-control: no-cache"));
    assert!(!page.headers.contains("csrf"));
    let head = host.request("HEAD", "/", None, "", "");
    assert_eq!(head.status, 200);
    assert!(head.body.is_empty());
    host.request("GET", "/", None, "Cookie: seen=yes\r\n", "")
        .private(200);
    host.request("GET", "/", Some(0), "", "").private(200);
    host.request("GET", "/desk", None, "X-Ever-Role: reader\r\n", "")
        .private(403);
    let desk = host.desk(0);
    assert!(desk.body.contains("Reading desk for alice"));
    assert!(desk.body.contains("Questions submitted: 0"));
    assert!(host.site.documents.export_static(&["/", "/desk"]).is_err());
}

#[test]
fn action_admission_and_schema_reject_forged_or_ambiguous_requests_before_generation() {
    let host = Fixture::start();
    let desk = host.desk(0);
    let headers = host.headers(desk.csrf());
    host.request("GET", "/ask", Some(0), &headers, "")
        .private(405);
    host.request("POST", "/ask", None, &headers, FIRST)
        .private(401);
    host.request("POST", "/ask", Some(1), &headers, FIRST)
        .private(403);
    let cross_origin =
        headers.replace(&format!("http://{}", host.address), "https://other.invalid");
    host.request("POST", "/ask", Some(0), &cross_origin, FIRST)
        .private(403);
    host.request(
        "POST",
        "/ask",
        Some(0),
        &headers.replace("Idempotency-Key: k1\r\n", ""),
        FIRST,
    )
    .private(400);
    host.request(
        "POST",
        "/ask",
        Some(0),
        &headers.replace("application/json", "text/plain"),
        FIRST,
    )
    .private(415);
    host.request(
        "POST",
        "/ask",
        Some(0),
        &(headers.clone() + "Idempotency-Key: k2\r\n"),
        FIRST,
    )
    .private(400);
    host.request("POST", "/ask?principal=bob", Some(0), &headers, FIRST)
        .private(400);
    for forged in [
        r#"{"message":"hello","principal":"bob"}"#,
        r#"{"message":"hello","tenant":"other"}"#,
        r#"{"message":"hello","session":"other"}"#,
        r#"{"message":"hello","provider":"remote"}"#,
        r#"{"message":"hi","message":"bye"}"#,
        r#"{"message":"  "}"#,
        r#"["hello"]"#,
    ] {
        host.request("POST", "/ask", Some(0), &headers, forged)
            .private(422);
    }
    assert!(host.desk(0).body.contains("Questions submitted: 0"));
    assert!(host.desk(1).body.contains("Questions submitted: 0"));
}

#[test]
fn replay_and_distinct_readers_preserve_private_history_and_public_export() {
    let host = Fixture::start();
    let alice = host.headers(host.desk(0).csrf());
    let bob = host.headers(host.desk(1).csrf());
    let first = host.request("POST", "/ask", Some(0), &alice, FIRST);
    first.private(200);
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&first.body).unwrap(),
        serde_json::json!({"status":"completed","text":"The reading room opens at nine."})
    );
    let replay = host.request("POST", "/ask", Some(0), &alice, FIRST);
    replay.private(200);
    assert_eq!(replay.body, first.body);
    host.request("POST", "/ask", Some(0), &alice, SECOND)
        .private(409);
    host.request("POST", "/ask", Some(0), &bob, FIRST)
        .private(403);
    let desk = host.desk(0);
    assert!(desk.body.contains("Questions submitted: 1"));
    assert!(desk.body.contains("&lt;script&gt;private-marker"));
    assert!(!desk.body.contains("<script>"));
    assert!(host.desk(1).body.contains("Questions submitted: 0"));
    let second = host.request("POST", "/ask", Some(1), &bob, SECOND);
    second.private(200);
    assert!(second.body.contains("The garden closes at sunset."));
    assert!(!host.desk(1).body.contains("private-marker"));
    assert!(host.desk(0).body.contains("private-marker"));

    let export = host.site.documents.export_static(&["/"]).unwrap();
    assert_eq!(export.tier0_routes.len(), 1);
    assert_eq!(export.tier0_routes[0].route, "/");
    assert_eq!(export.surfaces.len(), 2);
    assert!(
        export.tier0_routes[0]
            .html
            .contains("The reading room opens at nine.")
    );
    let json = serde_json::to_string(&export).unwrap();
    for private in ["private-marker", "/desk", "alice", "bob", desk.csrf()] {
        assert!(!json.contains(private));
    }
    assert!(
        !host
            .request("GET", "/", None, "", "")
            .body
            .contains("private-marker")
    );
}

#[test]
fn no_listener_outside_loopback_or_shared_credentials() {
    assert!(Site::new("0.0.0.0:8081".parse().unwrap(), [None, None]).is_err());
    let repeated = Uuid::new_v4().simple().to_string();
    assert!(
        Site::new(
            "127.0.0.1:8081".parse().unwrap(),
            [Some(repeated.clone()), Some(repeated)]
        )
        .is_err()
    );
}

// 059 T005. These requests are also executed by the TypeScript application
// against the native session store and a separately running service.
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Step {
    path: String,
    reader: Option<String>,
    accept: Option<String>,
    csrf: Option<String>,
    message: Option<String>,
    status: u16,
    answer: Option<String>,
    #[serde(default)]
    include: Vec<String>,
    #[serde(default)]
    exclude: Vec<String>,
}

fn index(name: &str) -> usize {
    match name {
        "alice" => 0,
        "bob" => 1,
        _ => panic!("unknown reader"),
    }
}

#[test]
fn shared_reading_desk_scenario() {
    let host = Fixture::start();
    let export =
        || serde_json::to_string(&host.site.documents.export_static(&["/"]).unwrap()).unwrap();
    let before = export();
    let mut tokens = [None, None];
    let steps: Vec<Step> = serde_json::from_str(include_str!(
        "../../../../docs/specs/059-agent-operations/reading-desk-v1.json"
    ))
    .unwrap();
    assert_eq!(steps.len(), 17);
    for step in steps {
        let actor = step.reader.as_deref().map(index);
        let reply = if step.path == "/ask" {
            let csrf = tokens[index(step.csrf.as_deref().unwrap())]
                .as_deref()
                .unwrap();
            let body = serde_json::json!({"message":step.message.unwrap()});
            host.request(
                "POST",
                "/ask",
                actor,
                &host.headers(csrf),
                &body.to_string(),
            )
        } else {
            let headers = format!("Accept: {}\r\n", step.accept.as_deref().unwrap());
            host.request("GET", &step.path, actor, &headers, "")
        };
        if step.path == "/" {
            assert_eq!(reply.status, step.status);
            assert!(reply.headers.contains("cache-control: no-cache"));
            assert!(!reply.headers.contains("x-csrf-token:"));
        } else {
            reply.private(step.status);
        }
        if reply.status == 200 && step.path == "/desk" {
            tokens[actor.unwrap()] = Some(reply.csrf().to_owned());
        }
        if let Some(media) = step.accept
            && reply.status == 200
        {
            assert!(reply.headers.contains(&format!("content-type: {media}")));
        }
        if let Some(answer) = step.answer {
            assert_eq!(
                serde_json::from_str::<serde_json::Value>(&reply.body).unwrap(),
                serde_json::json!({"status":"completed","text":answer})
            );
        }
        for item in step.include {
            assert!(reply.body.contains(&item), "missing {item}");
        }
        for item in step.exclude {
            assert!(!reply.body.contains(&item), "unexpected {item}");
        }
    }
    assert!(host.site.documents.export_static(&["/", "/desk"]).is_err());
    let after = export();
    assert_eq!(before, after);
    for forbidden in ["private-marker", "/desk", "alice", "bob"]
        .into_iter()
        .chain(tokens.iter().map(|t| t.as_deref().unwrap()))
    {
        assert!(!after.contains(forbidden));
    }
}

/// 067 FR-006. Use fresh loopback credentials for this process only.
#[test]
#[ignore = "requires Node and the built conversation client"]
fn browser_transport_replays_against_rust() {
    let host = Fixture::start();
    let mut child = std::process::Command::new("node")
        .arg(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/conversation-client.mjs"
        ))
        .arg(format!("http://{}", host.address))
        .env("TEST_READER", &host.credentials[0])
        .spawn()
        .unwrap();
    let start = std::time::Instant::now();
    loop {
        if let Some(status) = child.try_wait().unwrap() {
            assert!(status.success());
            break;
        }
        assert!(start.elapsed() < Duration::from_secs(40));
        if let Some(request) = host
            .server
            .recv_timeout(Duration::from_millis(100))
            .unwrap()
        {
            serve(&host.site, request).unwrap();
        }
    }
}

#[test]
fn private_browser_forms_reuse_the_authorized_conversation_action() {
    let host = Fixture::start();
    let form = |reader| host.request("GET", "/questions", reader, "", "");
    form(None).private(403);
    let initial = form(Some(0));
    initial.private(200);
    assert!(initial.body.contains("Ask the library"));
    assert!(initial.headers.contains("form-action 'self'"));
    let csrf = host.desk(0).csrf().to_owned();
    let key = Uuid::new_v4().to_string();
    let headers = format!(
        "Origin: http://{}\r\nContent-Type: application/x-www-form-urlencoded\r\n",
        host.address
    );
    let data = format!("message=When+does+the+garden+close%3F%20%3Cmark%3E&key={key}&csrf={csrf}");
    let post = |reader, headers: &str, body: &str| {
        host.request("POST", "/questions", reader, headers, body)
    };
    post(Some(0), "Origin: https://other.example.org\r\n", &data).private(403);
    post(Some(0), &headers, &data.replace(&csrf, "other")).private(403);
    post(Some(1), &headers, &data).private(403);
    post(Some(0), &headers, &format!("{data}&%6Bey=dup")).private(400);
    post(Some(0), &headers, &format!("{data}&role=user")).private(400);
    post(Some(0), &headers, &data.replace("garden", "%FF")).private(400);
    for _ in 0..2 {
        let reply = post(Some(0), &headers, &data);
        reply.private(303);
        assert!(reply.headers.contains("location: /questions"));
    }
    post(Some(0), &headers, &data.replace("garden", "desk")).private(409);
    let before = form(Some(0));
    assert!(before.body.contains("&lt;mark&gt;"));
    assert!(!before.body.contains("<mark>"));
    assert_eq!(before.body.matches("garden closes at sunset").count(), 1);
    assert!(!form(Some(1)).body.contains("garden closes at sunset"));
    assert!(host.desk(0).body.contains("Questions submitted: 1"));
    assert!(!before.body.contains(&host.credentials[0]));
}

#[test]
#[ignore = "requires Playwright Chromium and built workspace libraries"]
fn chromium_private_forms() {
    let host = Fixture::start();
    let mut child = std::process::Command::new("node")
        .args(["--import", "tsx"])
        .arg(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../../packages/plugins/conversation-client/test/browser/forms.mjs"
        ))
        .arg(format!("http://{}", host.address))
        .env("TEST_READER", &host.credentials[0])
        .env("TEST_OTHER", &host.credentials[1])
        .spawn()
        .unwrap();
    let start = std::time::Instant::now();
    loop {
        if let Some(status) = child.try_wait().unwrap() {
            assert!(status.success());
            break;
        }
        assert!(start.elapsed() < Duration::from_secs(110));
        if let Some(request) = host
            .server
            .recv_timeout(Duration::from_millis(100))
            .unwrap()
        {
            serve(&host.site, request).unwrap();
        }
    }
}
