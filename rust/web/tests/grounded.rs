//! One shared input, its approved order, and malformed decisions from both hosts.
use ever_zero_web::{Representation::*, grounded::*, plan::DocumentError};
use serde_json::{Value, json};

fn fixture() -> (PageBrief, PageLayout, Vec<Value>) {
    let source: Value = serde_json::from_str(include_str!(
        "../../../packages/runtime/test/web/grounded-v1.json"
    ))
    .unwrap();
    (
        serde_json::from_value(source["brief"].clone()).unwrap(),
        serde_json::from_value(source["layout"].clone()).unwrap(),
        serde_json::from_value(source["bad"].clone()).unwrap(),
    )
}

#[test]
fn materializes_only_granted_references() {
    let (mut brief, layout, invalid) = fixture();
    let page = brief
        .plan(|r| {
            assert!(!r.prompt.contains("R-7819"));
            assert!(!r.prompt.contains("At the desk"));
            assert_eq!(r.schema["properties"]["sections"]["maxItems"], 3);
            Ok(json!(layout))
        })
        .unwrap();
    assert_eq!(page.layout, layout);
    let html = page.document.project(Html).unwrap();
    assert_eq!(html.matches("<li data-ever-item>").count(), 4);
    assert!(html.contains("&lt;script&gt;") && !html.contains("<script>"));
    assert!(html.find("R-7819").unwrap() < html.find("At the desk").unwrap());
    assert_eq!(
        html,
        brief
            .resolve(layout.clone())
            .unwrap()
            .document
            .project(Html)
            .unwrap()
    );
    for bad in invalid {
        assert_eq!(
            brief.plan(|_| Ok(bad)).unwrap_err(),
            DocumentError::InvalidPlan
        );
    }
    brief.sections[0].formats = vec![PageFormat::Paragraphs];
    assert_eq!(
        brief.resolve(layout).unwrap_err(),
        DocumentError::InvalidPlan
    );
}

#[test]
fn checks_the_input_before_consulting_a_planner() {
    let (brief, _, _) = fixture();
    let invalid = |b: PageBrief| {
        assert_eq!(
            b.plan(|_| panic!("invalid brief dispatched")).unwrap_err(),
            DocumentError::InvalidPlan
        )
    };
    for title in [" ".into(), "é".repeat(129), "x\r".into()] {
        invalid(PageBrief {
            title,
            ..brief.clone()
        });
    }
    let mut bad = brief.clone();
    bad.sections[0].id = "pickup".into();
    invalid(bad);
    let mut bad = brief.clone();
    bad.sections[0].formats.push(PageFormat::Bullets);
    invalid(bad);
    let mut bad = brief.clone();
    bad.sections[0].items = vec!["a".repeat(4096); 8];
    bad.sections[1].items = bad.sections[0].items.clone();
    invalid(bad);
    let mut bad = json!(brief);
    bad["extra"] = json!(true);
    assert!(serde_json::from_value::<PageBrief>(bad).is_err());
}

#[test]
#[ignore = "requires Node, tsx and built TypeScript packages"]
fn one_decision_projects_identically_in_both_languages() {
    let (brief, expected, _) = fixture();
    let result = std::process::Command::new("node")
        .current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/../.."))
        .args([
            "--import",
            "tsx",
            "packages/runtime/test/web/grounded-host.mjs",
        ])
        .output()
        .unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    let ts: Value = serde_json::from_slice(&result.stdout).unwrap();
    let page = brief
        .plan(|request| {
            assert_eq!(request.prompt, ts["prompt"]);
            assert_eq!(request.schema, ts["schema"]);
            Ok(ts["layout"].clone())
        })
        .unwrap();
    assert_eq!(page.layout, expected);
    for (name, media) in [("html", Html), ("markdown", Markdown), ("json", Json)] {
        assert_eq!(page.document.project(media).unwrap(), ts[name], "{name}");
    }
    if let Some(path) = std::env::var_os("EVER_ZERO_TEST_PAGE_LAYOUT") {
        let saved: PageLayout = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        assert_eq!(saved, expected);
        let replay = brief.resolve(saved).unwrap();
        assert_eq!(replay.document.project(Json).unwrap(), ts["json"]);
    }
}

#[cfg(feature = "planning")]
mod chat {
    use super::*;
    use ever_zero_agent::chat::ChatCompletions;

    #[test]
    fn only_a_complete_bounded_model_response_can_create_a_page() {
        let (brief, layout, _) = fixture();
        let reply = json!({"choices":[{"finish_reason":"stop","message":{"role":"assistant","content":json!(layout).to_string()}}],"usage":{"completion_tokens":54}});
        for (path, bad) in [
            ("", Value::Null),
            ("/choices/0/finish_reason", json!("length")),
            ("/choices/0/message/content", json!("[]")),
            ("/choices/0/message/content", json!("incomplete")),
            ("/choices/0/message/refusal", json!("no")),
            ("/usage/completion_tokens", json!(513)),
        ] {
            let mut response = reply.clone();
            if !path.is_empty() {
                if path.ends_with("refusal") {
                    response["choices"][0]["message"]["refusal"] = bad;
                } else {
                    *response.pointer_mut(path).unwrap() = bad;
                }
            }
            let model = ChatCompletions::new("local", 512, |request| {
                let body: Value = serde_json::from_slice(request.body).unwrap();
                assert_eq!(body["max_completion_tokens"], 512);
                assert!(body.get("tools").is_none());
                assert_eq!(body["messages"].as_array().unwrap().len(), 1);
                assert!(!body.to_string().contains("R-7819"));
                assert_eq!(body["response_format"]["type"], "json_schema");
                let format = &body["response_format"]["json_schema"];
                assert_eq!(format["name"], "ever_page_layout");
                assert_eq!(format["strict"], true);
                assert_eq!(format["schema"]["properties"]["sections"]["minItems"], 3);
                Ok(response.to_string().into_bytes())
            })
            .unwrap();
            let result = brief.plan_with_chat(&model);
            if path.is_empty() {
                assert_eq!(result.unwrap().layout, layout);
            } else {
                assert_eq!(result.unwrap_err(), DocumentError::Unavailable);
            }
        }
    }
}

#[test]
fn a_private_page_stays_out_of_public_files() {
    use ever_zero_web::{
        application::{DocumentApplication, DocumentSource, ExportError, LoadContext},
        plan::Document,
        routes::{DocumentMatch, DocumentTable},
    };
    use http::Request;

    struct Library(PageBrief, PageLayout);
    impl DocumentSource for Library {
        type Principal = String;
        fn authorize(&self, actor: &String, matched: &DocumentMatch<'_>) -> bool {
            matched.params.get("team") == Some(actor)
        }
        fn load(
            &self,
            _: &DocumentMatch<'_>,
            context: LoadContext<'_, String>,
        ) -> Result<Document, DocumentError> {
            let mut brief = self.0.clone();
            if matches!(context, LoadContext::Public) {
                brief.sections[1].items = vec!["Show your card.".into()];
            }
            Ok(brief.resolve(self.1.clone())?.document)
        }
    }
    let (brief, layout, _) = fixture();
    let routes = serde_json::from_value(json!([
        {"pattern":"/","access":"public","layouts":[]},
        {"pattern":"/workspace/:team","access":"private","layouts":[]}
    ]))
    .unwrap();
    let app = DocumentApplication::new(
        DocumentTable::compile(routes).unwrap(),
        Library(brief, layout),
    );
    let req = Request::builder().uri("/workspace/blue").body(()).unwrap();
    assert_eq!(app.handle(&req, Some(&"red".into())).status(), 403);
    let response = app.handle(&req, Some(&"blue".into()));
    assert!(response.body().contains("R-7819"));
    assert!(
        response.headers()["cache-control"]
            .to_str()
            .unwrap()
            .contains("no-store")
    );
    assert_eq!(
        app.export_static_files(&["/workspace/blue"]).unwrap_err(),
        ExportError::Path(403)
    );
    let files = app.export_static_files(&["/"]).unwrap();
    assert_eq!(files.len(), 3);
    for body in files.values() {
        assert!(body.contains("Show your card.") && !body.contains("R-7819"));
    }
}
