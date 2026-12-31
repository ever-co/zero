//! FR-023/024. Byte parity, demand, cancellation and an optional browser check.
#![cfg(feature = "stream")]

use ever_zero_web::{
    application::{DocumentApplication, DocumentSource, LoadContext},
    plan::{Document, DocumentError},
    progressive::PageSection,
    routes::{DocumentMatch, DocumentTable},
};
use http::Request;
use http_body::Body;
use serde_json::Value;
use std::cell::Cell;
use std::future::{pending, ready};
use std::task::{Context, Poll, Waker};

struct Source(Vec<u8>);

impl DocumentSource for Source {
    type Principal = ();
    fn load(
        &self,
        _: &DocumentMatch<'_>,
        _: LoadContext<'_, ()>,
    ) -> Result<Document, DocumentError> {
        Document::from_json(&self.0)
    }
}

fn example() -> (DocumentApplication<Source>, PageSection) {
    let rendered: Value = serde_json::from_str(include_str!(
        "../../../packages/runtime/test/web/rendered-v1.json"
    ))
    .unwrap();
    let pages: Value = serde_json::from_str(include_str!(
        "../../../packages/runtime/test/web/site-v1.json"
    ))
    .unwrap();
    let data: Value = serde_json::from_str(include_str!(
        "../../../packages/runtime/test/web/progressive-v1.json"
    ))
    .unwrap();
    let app = DocumentApplication::new(
        DocumentTable::compile(serde_json::from_value(rendered["routes"].clone()).unwrap())
            .unwrap(),
        Source(serde_json::to_vec(&rendered["plan"]).unwrap()),
    )
    .with_site(serde_json::from_value(pages["site"].clone()).unwrap())
    .unwrap()
    .with_navigation(serde_json::from_value(data["navigation"].clone()).unwrap())
    .unwrap();
    (
        app,
        serde_json::from_value(data["section"].clone()).unwrap(),
    )
}

#[test]
fn first_frame_precedes_work_and_drop_cancels_the_single_pending_future() {
    struct Guard<'a>(&'a Cell<bool>);
    impl Drop for Guard<'_> {
        fn drop(&mut self) {
            self.0.set(true);
        }
    }
    let (app, _) = example();
    let req = Request::get("/").body(()).unwrap();
    let calls = Cell::new(0);
    let dropped = Cell::new(false);
    let response = app
        .handle_stream(&req, None, || {
            calls.set(calls.get() + 1);
            let guard = Guard(&dropped);
            async move {
                let _guard = guard;
                pending().await
            }
        })
        .unwrap();
    assert_eq!(response.headers()["cache-control"], "private, no-store");
    let mut body = Box::pin(response.into_body());
    let mut cx = Context::from_waker(Waker::noop());
    let Poll::Ready(Some(Ok(frame))) = body.as_mut().poll_frame(&mut cx) else {
        panic!("missing document");
    };
    let bytes = frame.into_data().unwrap();
    let first = std::str::from_utf8(&bytes).unwrap();
    assert!(first.contains("</article>"));
    assert!(!first.ends_with("</html>"));
    assert_eq!(calls.get(), 0);
    for _ in 0..3 {
        assert!(body.as_mut().poll_frame(&mut cx).is_pending());
        assert!(!body.is_end_stream());
        assert!(!dropped.get());
        assert_eq!(calls.get(), 1);
    }
    drop(body);
    assert!(dropped.get());
}

fn collect(body: impl Body<Data = bytes::Bytes, Error = std::convert::Infallible>) -> String {
    let mut body = Box::pin(body);
    let mut cx = Context::from_waker(Waker::noop());
    let mut text = String::new();
    while !body.is_end_stream() {
        let Poll::Ready(Some(Ok(frame))) = body.as_mut().poll_frame(&mut cx) else {
            panic!("missing frame");
        };
        text.push_str(std::str::from_utf8(&frame.into_data().unwrap()).unwrap());
    }
    assert!(matches!(
        body.as_mut().poll_frame(&mut cx),
        Poll::Ready(None)
    ));
    text
}

#[test]
fn async_source_preserves_the_iterator_limits_errors_and_end() {
    let (app, section) = example();
    let req = Request::get("/").body(()).unwrap();
    for count in [0usize, 1, 2, 16, 17, 100] {
        let generate = || {
            (0..count).map(|i| {
                if count == 1 && i == 0 {
                    Err(DocumentError::Unavailable)
                } else {
                    Ok(section.clone())
                }
            })
        };
        let expected = app
            .handle_progressive(&req, None, generate())
            .unwrap()
            .into_body()
            .collect::<String>();
        let mut source = generate();
        let body = app
            .handle_stream(&req, None, || ready(source.next()))
            .unwrap()
            .into_body();
        assert_eq!(collect(body), expected);
        assert_eq!(source.len(), count.saturating_sub(17));
    }
}

#[test]
fn non_html_head_errors_and_redirects_do_not_start_the_source() {
    let (app, _) = example();
    for (path, method, accept) in [
        ("/", "HEAD", "text/html"),
        ("/", "GET", "application/json"),
        ("/", "GET", "text/markdown"),
        ("/workspace/blue", "GET", "text/html"),
        ("/old", "GET", "text/html"),
        ("/missing", "GET", "text/html"),
        ("/broken", "GET", "text/html"),
        ("/", "POST", "text/html"),
    ] {
        let req = Request::builder()
            .method(method)
            .uri(path)
            .header("accept", accept)
            .body(())
            .unwrap();
        let expected = app.handle(&req, None);
        let response = app
            .handle_stream(
                &req,
                None,
                || -> std::future::Ready<Option<Result<PageSection, DocumentError>>> {
                    panic!("unexpected read")
                },
            )
            .unwrap();
        assert_eq!(response.status(), expected.status());
        assert_eq!(collect(response.into_body()), expected.into_body());
    }
}

#[cfg(feature = "http1")]
mod live {
    use super::*;
    use ever_zero_web::http1::serve_http1;
    use std::{
        process::Command,
        sync::{
            Arc,
            atomic::{AtomicUsize, Ordering::SeqCst},
        },
        time::{Duration, Instant},
    };
    use tokio::{net::TcpListener, sync::Notify, time::timeout};

    #[derive(Default)]
    struct Observations {
        release: Notify,
        reads: AtomicUsize,
        drops: AtomicUsize,
    }

    struct PendingRead(Arc<Observations>);
    impl Drop for PendingRead {
        fn drop(&mut self) {
            self.0.drops.fetch_add(1, SeqCst);
        }
    }

    #[test]
    #[ignore = "requires the built Node adapter, tsx and Playwright Chromium"]
    fn chromium_streams_through_both_hosts() {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
            .block_on(run());
    }

    async fn run() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let state = Arc::new(Observations::default());
        let (app, section) = example();
        let app = Arc::new(app);
        let mut browser = Command::new("node")
            .current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/../.."))
            .args([
                "--import",
                "tsx",
                "packages/plugins/conversation-client/test/browser/stream-http.mjs",
            ])
            .arg(format!("http://{}", listener.local_addr().unwrap()))
            .spawn()
            .unwrap();
        let start = Instant::now();
        loop {
            if let Some(status) = browser.try_wait().unwrap() {
                assert!(status.success(), "browser contract failed: {status}");
                return;
            }
            if start.elapsed() > Duration::from_secs(90) {
                let _ = browser.kill();
                let _ = browser.wait();
                panic!("browser did not finish");
            }
            let Ok(socket) = timeout(Duration::from_millis(50), listener.accept()).await else {
                continue;
            };
            let (socket, _) = socket.unwrap();
            let state = state.clone();
            let app = app.clone();
            let section = section.clone();
            tokio::spawn(async move {
                // A reader intentionally leaves one response unfinished.
                let _ = serve_http1(socket, move |request| {
                    let path = request.uri().path();
                    let head = request.method() == http::Method::HEAD;
                    if head && path == "/articles/%C3%A9" {
                        state.release.notify_one();
                    }
                    let mut item = Some(section.clone());
                    let source = state.clone();
                    let wait = path == "/";
                    let fail = path == "/articles/failure";
                    let disconnect = path == "/articles/drop";
                    let mut response = app
                        .handle_stream(&request, None, move || {
                            let item = item.take();
                            let source = source.clone();
                            async move {
                                let section = item?;
                                source.reads.fetch_add(1, SeqCst);
                                if disconnect {
                                    let _pending = PendingRead(source);
                                    return pending().await;
                                }
                                if fail
                                    || (wait
                                        && timeout(
                                            Duration::from_secs(15),
                                            source.release.notified(),
                                        )
                                        .await
                                        .is_err())
                                {
                                    return Some(Err(DocumentError::Unavailable));
                                }
                                Some(Ok(section))
                            }
                        })
                        .unwrap();
                    if head && path == "/articles/watch" {
                        response
                            .headers_mut()
                            .insert("x-test-reads", state.reads.load(SeqCst).into());
                        response
                            .headers_mut()
                            .insert("x-test-drops", state.drops.load(SeqCst).into());
                    }
                    ready(response)
                })
                .await;
            });
        }
    }
}
