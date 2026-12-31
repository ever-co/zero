//! 058 FR-024. An optional asynchronous response body for HTTP servers.
use super::{PageSection, SectionBody};
use crate::plan::DocumentError;
use bytes::Bytes;
use http_body::{Body, Frame};
use std::convert::Infallible;
use std::future::Future;
use std::pin::Pin;
use std::task::{Context, Poll};

/// The body owns both the source and its one outstanding read. Dropping the
/// response discards them, including when a client leaves mid-section.
pub struct SectionStream<Next, Read> {
    body: SectionBody<Box<Next>>,
    pending: Option<Pin<Box<Read>>>,
}

impl<Next, Read> SectionStream<Next, Read> {
    pub(crate) fn new(body: SectionBody<Box<Next>>) -> Self {
        Self {
            body,
            pending: None,
        }
    }
}

impl<Next, Read> Body for SectionStream<Next, Read>
where
    Next: FnMut() -> Read,
    Read: Future<Output = Option<Result<PageSection, DocumentError>>>,
{
    type Data = Bytes;
    type Error = Infallible;

    fn poll_frame(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, Infallible>>> {
        let this = self.get_mut();
        let chunk = if let Some(first) = this.body.first.take() {
            Some(first)
        } else if let Some(next) = &mut this.body.source {
            let read = this.pending.get_or_insert_with(|| Box::pin(next()));
            let result = std::task::ready!(read.as_mut().poll(cx));
            this.pending = None;
            this.body.accept(result)
        } else {
            this.body.end()
        };
        Poll::Ready(chunk.map(|text| Ok(Frame::data(Bytes::from(text)))))
    }

    fn is_end_stream(&self) -> bool {
        self.body.first.is_none() && !self.body.finish
    }
}
