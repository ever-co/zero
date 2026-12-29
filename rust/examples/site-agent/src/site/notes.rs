//! 058 FR-010–012. Accept one source of action proofs per endpoint.
use super::{Member, SESSION, Site, TENANT, one, private, reject};
use ever_zero_web::{
    actions::{ActionAuthorization, ActionIdentity},
    conversation::ConversationAction,
    uploads::parse_conversation_form,
};
use http::{Request, Response, header};
use std::io::Read;
use uuid::Uuid;

pub(super) fn multipart(request: &Request<()>) -> bool {
    one(request, "content-type").is_some_and(|media| {
        media
            .split(';')
            .next()
            .is_some_and(|m| m.eq_ignore_ascii_case("multipart/form-data"))
    })
}

impl Site {
    // Both routes verify the exact target, method, origin and membership first.
    pub(super) fn upload(
        &self,
        req: &Request<()>,
        body: &mut dyn Read,
        member: &Member,
        header_auth: Option<&ActionAuthorization<'_>>,
    ) -> Response<String> {
        if req.headers().contains_key(header::CONTENT_ENCODING) {
            return reject(415);
        }
        let mut bytes = Vec::new();
        if body.take(98_305).read_to_end(&mut bytes).is_err() {
            return reject(400);
        }
        if bytes.len() > 98_304 {
            return reject(413);
        }
        let Some(form) =
            parse_conversation_form(one(req, "content-type").unwrap_or_default(), &bytes)
        else {
            return reject(422);
        };
        let html_auth;
        let auth = match (header_auth, &form.proof) {
            (Some(auth), None) => auth,
            (None, Some(proof))
                if !req.headers().contains_key("x-csrf-token")
                    && !req.headers().contains_key("idempotency-key")
                    && Uuid::try_parse(proof.key).is_ok() =>
            {
                html_auth = ActionAuthorization {
                    method: req.method().as_str(),
                    expected_origin: &self.origin,
                    origin: one(req, "origin"),
                    action: ConversationAction::Send.grant(),
                    identity: Some(ActionIdentity {
                        tenant_id: TENANT,
                        principal_id: member.reader.name,
                        grants: member.reader.grants,
                    }),
                    csrf_verified: proof.csrf == member.csrf,
                    idempotency_key: Some(proof.key),
                };
                &html_auth
            }
            _ => return reject(400),
        };
        let verified = ConversationAction::submit_form(
            auth,
            &self.conversations,
            &member.reader.scope,
            SESSION,
            &form,
            |files| {
                files.iter().all(|f| {
                    f.media_type == "text/plain"
                        && f.filename.to_ascii_lowercase().ends_with(".txt")
                        && !f
                            .data
                            .iter()
                            .any(|b| matches!(b, 0..=8 | 11..=12 | 14..=31))
                })
            },
        );
        match (verified, form.proof) {
            (Ok(_), Some(proof)) => self.redirect_after(member, proof.key, false),
            (Ok(view), None) => private(200, view.to_string()),
            (Err(status), _) => reject(status),
        }
    }
}
