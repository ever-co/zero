//! 058 FR-023. HTTP/1 serving for a host-owned Tokio socket.
use http::{Request, Response};
use http_body::Body;
use hyper::{body::Incoming, server::conn::http1, service::service_fn};
use hyper_util::rt::{TokioIo, TokioTimer};
use std::{convert::Infallible, error::Error, future::Future, time::Duration};
use tokio::net::TcpStream;

/// Serve a single accepted HTTP/1 connection. The host chooses the listener,
/// concurrency limit, identity checks and request deadlines. This adapter does
/// not infer identity from headers or prefetch any request or response body.
pub async fn serve_http1<Handler, Reply, B>(
    socket: TcpStream,
    handle: Handler,
) -> Result<(), hyper::Error>
where
    Handler: Fn(Request<Incoming>) -> Reply,
    Reply: Future<Output = Response<B>>,
    B: Body + 'static,
    B::Error: Into<Box<dyn Error + Send + Sync>>,
{
    let service = service_fn(|request| {
        let reply = handle(request);
        async move { Ok::<_, Infallible>(reply.await) }
    });
    http1::Builder::new()
        .timer(TokioTimer::new())
        .header_read_timeout(Duration::from_secs(10))
        .max_buf_size(64 * 1024)
        .serve_connection(TokioIo::new(socket), service)
        .await
}
