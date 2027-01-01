//! 058 FR-009. The HTML client uses the same grants and conversation actions as the JSON client.
use super::{Member, SESSION, Site, one, reject};
use ever_zero_web::{
    conversation::ConversationAction, forms::parse_action_form, plan::escape_html,
};
use http::{Method, Request, Response, header};
use std::io::Read;
use uuid::Uuid;

fn page(status: u16, html: String) -> Response<String> {
    Response::builder()
        .status(status)
        .header(header::CACHE_CONTROL, "private, no-store")
        .header(header::VARY, "Origin, Cookie, Authorization")
        .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::REFERRER_POLICY, "same-origin")
        .header(header::CONTENT_SECURITY_POLICY, "default-src 'none'; style-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
        .body(html).expect("fixed HTML headers")
}

impl Site {
    pub(super) fn questions(
        &self,
        req: &Request<()>,
        body: &mut dyn Read,
        member: Option<&Member>,
    ) -> Response<String> {
        if req.uri().path() == "/questions.css" {
            if req.method() != Method::GET {
                return reject(405);
            }
            return Response::builder()
                .header(header::CONTENT_TYPE, "text/css; charset=utf-8")
                .header(header::CACHE_CONTROL, "private, no-store")
                .body(include_str!("questions.css").to_owned())
                .expect("fixed stylesheet");
        }
        let Some(member) = member.filter(|m| m.reader.grants.contains(&"desk")) else {
            return reject(403);
        };
        let decision = req.uri().path() == "/questions/decision";
        if req.method() == Method::GET && !decision {
            return self.form(member).unwrap_or_else(|| reject(503));
        }
        if req.method() != Method::POST {
            return reject(405);
        }
        if one(req, "origin") != Some(self.origin.as_str()) {
            return reject(403);
        }
        if !decision && super::notes::multipart(req) {
            return self.upload(req, body, member, None);
        }
        if req.headers().contains_key(header::CONTENT_ENCODING)
            || !one(req, "content-type").is_some_and(|media| {
                media.eq_ignore_ascii_case("application/x-www-form-urlencoded")
                    || media
                        .eq_ignore_ascii_case("application/x-www-form-urlencoded; charset=utf-8")
            })
        {
            return reject(415);
        }
        let mut bytes = Vec::new();
        if body.take(32_769).read_to_end(&mut bytes).is_err() {
            return reject(400);
        }
        if bytes.len() > 32_768 {
            return reject(413);
        }
        let fields: &[&str] = if decision {
            &["csrf", "key", "prompt", "choice"]
        } else {
            &["csrf", "key", "message"]
        };
        let Some(values) = parse_action_form(&bytes, fields) else {
            return reject(400);
        };
        if values["csrf"] != member.csrf {
            return reject(403);
        }
        let key = &values["key"];
        if Uuid::try_parse(key).is_err() {
            return reject(400);
        }
        let (action, json) = if decision {
            let Ok(saved) = member.question_key.lock() else {
                return reject(503);
            };
            let Some(operation) = saved.as_ref() else {
                return reject(409);
            };
            (
                ConversationAction::Respond,
                serde_json::json!({
                    "operation":operation, "interactionId":values["prompt"], "optionId":values["choice"]
                }),
            )
        } else {
            (
                ConversationAction::Send,
                serde_json::json!({"message":values["message"]}),
            )
        };
        let Ok(request) = Request::post("/ask")
            .header(header::ORIGIN, &self.origin)
            .header(header::CONTENT_TYPE, "application/json")
            .header("x-csrf-token", &values["csrf"])
            .header("idempotency-key", key)
            .body(())
        else {
            return reject(400);
        };
        let response = self.ask(
            &request,
            &mut json.to_string().as_bytes(),
            Some(member),
            action,
        );
        if !response.status().is_success() {
            return response;
        }
        self.redirect_after(member, key, decision)
    }

    pub(super) fn redirect_after(
        &self,
        member: &Member,
        key: &str,
        decision: bool,
    ) -> Response<String> {
        if !decision
            && let Ok(Some(prompt)) = self.conversations.pending(&member.reader.scope, SESSION)
            && self
                .conversations
                .receipt_for(&member.reader.scope, SESSION, key)
                .ok()
                .flatten()
                .as_ref()
                == Some(&prompt.receipt)
        {
            let Ok(mut saved) = member.question_key.lock() else {
                return reject(503);
            };
            *saved = Some(key.to_owned());
        }
        let mut redirect = page(303, String::new());
        redirect.headers_mut().insert(
            header::LOCATION,
            http::HeaderValue::from_static("/questions"),
        );
        redirect
    }

    fn form(&self, member: &Member) -> Option<Response<String>> {
        let view = self
            .conversations
            .inspect(&member.reader.scope, SESSION)
            .ok()?;
        let current = self
            .conversations
            .pending(&member.reader.scope, SESSION)
            .ok()?;
        let state = format!(
            r#"<input type="hidden" name="csrf" value="{}"><input type="hidden" name="key" value="{}">"#,
            escape_html(&member.csrf),
            Uuid::new_v4()
        );
        let form = if let Some(prompt) = &current {
            let saved = member.question_key.lock().ok()?;
            if saved.as_deref().is_some_and(|k| {
                self.conversations
                    .receipt_for(&member.reader.scope, SESSION, k)
                    .ok()
                    .flatten()
                    .as_ref()
                    == Some(&prompt.receipt)
            }) {
                format!(
                    r#"<form method="post" action="/questions/decision">{state}
<input type="hidden" name="prompt" value="{}"><fieldset><legend>{}</legend>
<button name="choice" value="approve">Approve</button>
<button class="secondary" name="choice" value="deny">Decline</button></fieldset></form>"#,
                    escape_html(&prompt.id),
                    escape_html(&prompt.request.prompt)
                )
            } else {
                "<p>Continue the pending question in the client that submitted it.</p>".into()
            }
        } else {
            format!(
                r#"<form method="post" action="/questions" enctype="multipart/form-data">{state}
<label for="question">Ask the library</label>
<textarea name="message" id="question" rows="3" maxlength="1600" required aria-describedby="hint"
 placeholder="When does the reading room open?"></textarea>
<p id="hint">Ask about opening times, library cards or the garden.</p>
<label for="notes">Reading notes <span id="note-hint">Optional · .txt files, 64 KiB total</span></label>
<input id="notes" type="file" name="file" multiple accept=".txt,text/plain" aria-describedby="note-hint">
<button type="submit">Ask a question</button></form>"#
            )
        };
        let mut history = String::new();
        for turn in view.turns.iter().rev().take(8) {
            let answer = match turn.reply.status {
                ever_zero_agent::Status::AwaitingInput => "Awaiting your decision.",
                ever_zero_agent::Status::Cancelled => "Question cancelled.",
                _ => turn.reply.text.as_deref().unwrap_or("Answer unavailable."),
            };
            history.push_str(&format!(
                "<li><h3>{}</h3><p>{}</p></li>",
                escape_html(&turn.message),
                escape_html(answer)
            ));
        }
        let transcript = if history.is_empty() {
            String::new()
        } else {
            format!(
                r#"<section aria-labelledby="recent"><h2 id="recent">Recent questions</h2><ol>{history}</ol></section>"#
            )
        };
        Some(page(
            200,
            format!(
                r#"<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Reading desk · Central Library</title><link rel="stylesheet" href="/questions.css"></head>
<body><header><a href="/">Central Library</a><span>Private desk</span></header>
<main><h1>Reading desk</h1>{form}{transcript}</main>
<footer>Local session · Signed in as {}</footer></body></html>"#,
                escape_html(member.reader.name)
            ),
        ))
    }
}
