//! The document source receives only a verified identity. Its public input
//! doubles as the local agent's corpus. Private turns never enter that corpus.
use ever_zero_agent::{
    AgentProvider, ExtractiveAgent, GenerationFailed, MemoryStore, Runtime, Scope, Turn,
};
use ever_zero_web::{
    application::{DocumentApplication, DocumentSource, LoadContext},
    plan::{Document, DocumentError},
    routes::{Access, DocumentMatch, DocumentRoute, DocumentTable},
};
use std::sync::Arc;

pub const SESSION: &str = "reading-desk";
pub const ARTICLE: [&str; 3] = [
    "The reading room opens at nine.",
    "Library cards are available from reception.",
    "The garden closes at sunset.",
];

pub type Conversations = Runtime<LibraryAgent, MemoryStore>;

pub struct LibraryAgent;

impl AgentProvider for LibraryAgent {
    fn accepts_files(&self) -> bool {
        true
    }

    fn generate(&self, turn: Turn<'_>) -> Result<String, GenerationFailed> {
        if turn.files.is_empty() {
            return ExtractiveAgent::new(ARTICLE).generate(turn);
        }
        let notes = ExtractiveAgent::new(turn.files.iter().map(|file| file.text.as_str()));
        notes.generate(turn)
    }
}

pub struct Reader {
    pub name: &'static str,
    pub scope: Scope,
    pub grants: &'static [&'static str],
}

pub struct Library(Arc<Conversations>);

pub fn documents(agent: Arc<Conversations>) -> DocumentApplication<Library> {
    let routes = [("/", Access::Public), ("/desk", Access::Private)]
        .into_iter()
        .map(|(pattern, access)| DocumentRoute {
            pattern: pattern.into(),
            access,
            layouts: vec!["Main".into()],
        })
        .collect();
    DocumentApplication::new(
        DocumentTable::compile(routes).expect("fixed routes"),
        Library(agent),
    )
    .with_site(
        serde_json::from_str(include_str!(
            "../../../../docs/specs/058-portable-web/library-site-v1.json"
        ))
        .expect("library site"),
    )
    .expect("configured pages")
}

impl DocumentSource for Library {
    type Principal = Reader;

    fn authorize(&self, reader: &Reader, matched: &DocumentMatch<'_>) -> bool {
        matched.route.pattern == "/desk" && reader.grants.contains(&"desk")
    }

    fn load(
        &self,
        matched: &DocumentMatch<'_>,
        context: LoadContext<'_, Reader>,
    ) -> Result<Document, DocumentError> {
        match (matched.route.pattern.as_str(), context) {
            ("/", _) => Document::article("Central Library", &ARTICLE),
            ("/desk", LoadContext::Isolated(Some(reader))) => {
                let view = self
                    .0
                    .inspect(&reader.scope, SESSION)
                    .map_err(|_| DocumentError::Unavailable)?;
                let count = format!("Questions submitted: {}", view.cursor);
                let mut lines = vec![count.as_str()];
                if let Some(last) = view.turns.last() {
                    lines.push(&last.message);
                    lines.push(last.reply.text.as_deref().unwrap_or("Answer unavailable."));
                }
                Document::article(&format!("Reading desk for {}", reader.name), &lines)
            }
            _ => Err(DocumentError::NotFound),
        }
    }
}
