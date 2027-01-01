//! 058 T015. Signature-only byte fixtures, shared with the TypeScript web application.
#![cfg(feature = "page")]
use ever_zero_web::assets::*;
use http::Request;
use serde::Deserialize;

#[derive(Deserialize)]
struct Fixture {
    inputs: Vec<PublicAsset>,
    urls: Vec<String>,
    image: String,
    font: String,
    alt: String,
    cases: Vec<Case>,
}
#[derive(Deserialize)]
struct Case {
    method: String,
    validator: Option<String>,
    credentials: bool,
    status: u16,
    cache: bool,
}
fn fixture() -> Fixture {
    serde_json::from_str(include_str!(
        "../../../packages/runtime/test/web/assets-v1.json"
    ))
    .unwrap()
}

#[test]
fn shared_addresses_and_http_contract() {
    let f = fixture();
    let catalog = AssetCatalog::compile(f.inputs.clone()).unwrap();
    for (input, url) in f.inputs.iter().zip(&f.urls) {
        assert_eq!(&catalog.address(&input.id).unwrap().url, url);
        assert!(
            catalog
                .files()
                .any(|(path, data)| path == &url[1..] && data == input.bytes)
        );
    }
    let file = catalog.address("cover").unwrap();
    for case in f.cases {
        let mut builder = Request::builder()
            .uri(&file.url)
            .method(case.method.as_str());
        if let Some(tag) = case.validator {
            builder = builder.header("if-none-match", tag);
        }
        if case.credentials {
            builder = builder.header("cookie", "test=1");
        }
        let res = catalog.serve(&builder.body(()).unwrap(), false).unwrap();
        assert_eq!(res.status().as_u16(), case.status);
        assert_eq!(
            res.headers()["cache-control"],
            if case.cache {
                "public, max-age=31536000, immutable"
            } else {
                "private, no-store"
            }
        );
        if case.status != 405 {
            assert_eq!(res.headers()["etag"], file.etag);
        }
        if case.status == 200 {
            assert_eq!(res.headers()["content-length"], "9");
        }
        if case.method == "GET" && case.status == 200 {
            assert_eq!(res.body(), &f.inputs[0].bytes);
        } else {
            assert!(res.body().is_empty());
        }
    }
    for path in [
        format!("{}?v=1", file.url),
        format!("{}.png", file.url),
        "/_zero/assets/missing".into(),
    ] {
        assert_eq!(
            catalog
                .serve(&Request::builder().uri(path).body(()).unwrap(), false)
                .unwrap()
                .status(),
            404
        );
    }
    assert!(catalog.serve(&Request::new(()), false).is_none());
}

struct Local(&'static str);
impl ImageProvider for Local {
    fn widths(&self) -> &[u32] {
        &[320]
    }
    fn url(&self, _: &AssetAddress, _: u32) -> Result<String, InvalidAsset> {
        Ok(self.0.into())
    }
}

#[test]
fn shared_markup_and_custom_transform() {
    let f = fixture();
    let catalog = AssetCatalog::compile(f.inputs.clone()).unwrap();
    assert_eq!(catalog.image("cover", &f.alt, &["small"]).unwrap(), f.image);
    assert_eq!(catalog.preload_font("body").unwrap(), f.font);
    assert!(catalog.image("cover", "", &["small", "small"]).is_err());
    assert!(catalog.image("body", "", &[]).is_err());
    assert!(catalog.preload_font("cover").is_err());
    assert!(catalog.transformed("cover", "", &Local("//other")).is_err());
    assert!(
        catalog
            .transformed("cover", "", &Local("/render?w=320&q=75"))
            .unwrap()
            .contains("/render?w=320&amp;q=75 320w")
    );
    let mut mismatch = f.inputs;
    mismatch[1].height = Some(200);
    assert!(
        AssetCatalog::compile(mismatch)
            .unwrap()
            .image("cover", "", &["small"])
            .is_err()
    );
}

#[test]
fn rejects_duplicate_ids_inconsistent_signatures_and_unsafe_paths() {
    let mut f = fixture();
    let item = f.inputs.remove(0);
    for id in ["../path", "", "UPPER", &"a".repeat(65)] {
        assert!(
            AssetCatalog::compile(vec![PublicAsset {
                id: id.into(),
                ..item.clone()
            }])
            .is_err()
        );
    }
    assert!(AssetCatalog::compile(vec![item.clone(), item.clone()]).is_err());
    assert!(
        AssetCatalog::compile(vec![PublicAsset {
            width: Some(0),
            ..item.clone()
        }])
        .is_err()
    );
    assert!(
        AssetCatalog::compile(vec![PublicAsset {
            media_type: "image/jpeg".into(),
            ..item.clone()
        }])
        .is_err()
    );
    assert!(
        AssetCatalog::compile(vec![PublicAsset {
            bytes: vec![0; 8388609],
            ..item.clone()
        }])
        .is_err()
    );
    let mut next = item;
    next.bytes[8] = 2;
    assert_ne!(
        AssetCatalog::compile(vec![next])
            .unwrap()
            .address("cover")
            .unwrap()
            .url,
        f.urls[0]
    );
}
