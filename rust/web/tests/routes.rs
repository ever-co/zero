//! Contract v1 for route matching and layout composition, 058 FR-005.
use ever_zero_web::routes::*;

fn routes() -> Vec<DocumentRoute> {
    let source = include_str!("../../../packages/runtime/test/fixtures/document-routes-v1.tsv");
    source
        .lines()
        .skip(1)
        .map(|row| {
            let fields = row.split('\t').collect::<Vec<_>>();
            let [pattern, access, layouts] = fields[..] else {
                panic!("bad route {row}")
            };
            DocumentRoute {
                pattern: pattern.into(),
                access: match access {
                    "public" => Access::Public,
                    "private" => Access::Private,
                    _ => panic!("bad access"),
                },
                layouts: layouts
                    .split(',')
                    .filter(|v| *v != "-")
                    .map(String::from)
                    .collect(),
            }
        })
        .collect()
}

#[test]
fn routes_v1() {
    let table = DocumentTable::compile(routes()).unwrap();
    let source = include_str!("../../../packages/runtime/test/fixtures/document-v1.tsv");
    let mut count = 0;
    for row in source.lines().skip(1) {
        let fields = row.split('\t').collect::<Vec<_>>();
        let [path, status, pattern, access, params, layout] = fields[..] else {
            panic!("bad fixture {row}")
        };
        let result = table.resolve(path);
        assert_eq!(
            result
                .as_ref()
                .map(|_| 200)
                .unwrap_or_else(|e| *e)
                .to_string(),
            status,
            "{path}"
        );
        if let Ok(doc) = result {
            assert_eq!(doc.route.pattern, pattern);
            assert_eq!(doc.route.access == Access::Private, access == "private");
            let values = doc
                .params
                .iter()
                .map(|(k, v)| format!("{k}={v}"))
                .collect::<Vec<_>>()
                .join(",");
            assert_eq!(if values.is_empty() { "-" } else { &values }, params);
            assert_eq!(
                doc.compose("page".to_owned(), |name, child| format!("{name}({child})")),
                layout
            );
        }
        count += 1;
    }
    assert!(count >= 32);
}

#[test]
fn reject_ambiguous_routes_and_private_exports() {
    let mut definitions = routes();
    definitions.push(DocumentRoute {
        pattern: "/jobs/:name".into(),
        access: Access::Public,
        layouts: vec![],
    });
    assert!(DocumentTable::compile(definitions).is_err());
    let table = DocumentTable::compile(routes()).unwrap();
    assert_eq!(
        table.public_paths(&["/jobs/1", "/docs", "/jobs/1"]),
        Ok(vec!["/docs", "/jobs/1"])
    );
    assert_eq!(table.public_paths(&["/jobs/new", "/docs"]), Err(403));
    assert_eq!(table.public_paths(&["/docs/%2F"]), Err(400));
}
