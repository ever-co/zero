//! A bounded, private snapshot for hosts that do not send queries to an external index.
use super::{Evidence, Failure, Source, namespace, valid};
use crate::Scope;
use std::collections::{BTreeMap, BTreeSet};
use unicode_normalization::UnicodeNormalization;
use unicode_properties::{GeneralCategoryGroup, UnicodeGeneralCategory};

pub struct Note<'a> {
    pub owner: &'a Scope,
    pub id: &'a str,
    pub text: &'a str,
}

struct Indexed {
    text: String,
    words: BTreeSet<String>,
}

pub struct LocalIndex {
    partition: String,
    notes: BTreeMap<String, Indexed>,
}

fn words(text: &str) -> BTreeSet<String> {
    text.nfkc()
        .collect::<String>()
        .to_lowercase()
        .split(|c: char| {
            !matches!(
                c.general_category_group(),
                GeneralCategoryGroup::Letter | GeneralCategoryGroup::Number
            )
        })
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .collect()
}

impl LocalIndex {
    /// Build from a trusted host snapshot. The application owns invalidation and refresh.
    pub fn new(scope: &Scope, notes: &[Note<'_>]) -> Result<Self, Failure> {
        if notes.len() > 1024 {
            return Err(Failure::Configuration);
        }
        let partition = namespace(scope)?;
        let mut selected = BTreeMap::new();
        for note in notes {
            if namespace(note.owner)? != partition {
                continue;
            }
            if !valid(note.id, 256) || !valid(note.text, 4096) || selected.contains_key(note.id) {
                return Err(Failure::Configuration);
            }
            selected.insert(
                note.id.to_owned(),
                Indexed {
                    text: note.text.to_owned(),
                    words: words(note.text),
                },
            );
        }
        Ok(Self {
            partition,
            notes: selected,
        })
    }

    /// Check current access to this query before examining notes and again before disclosure.
    pub fn search(
        &self,
        scope: &Scope,
        query: &str,
        limit: usize,
        mut allow: impl FnMut(&Scope, &str, usize) -> bool,
    ) -> Result<Vec<Evidence>, Failure> {
        if !valid(query, 2048) || !(1..=20).contains(&limit) {
            return Err(Failure::Request);
        }
        if namespace(scope)? != self.partition || !allow(scope, query, limit) {
            return Err(Failure::Denied);
        }
        let terms = words(query);
        let mut hits = vec![];
        for (id, note) in &self.notes {
            let count = terms.intersection(&note.words).count();
            if count > 0 {
                hits.push((count, id, &note.text));
            }
        }
        // JS string comparison orders UTF-16 code units, including surrogate pairs.
        hits.sort_by(|a, b| {
            b.0.cmp(&a.0)
                .then_with(|| a.1.encode_utf16().cmp(b.1.encode_utf16()))
        });
        if !allow(scope, query, limit) {
            return Err(Failure::Denied);
        }
        Ok(hits
            .into_iter()
            .take(limit)
            .map(|(count, id, text)| Evidence {
                source: Source::Lexical,
                id: id.clone(),
                text: text.clone(),
                score: count as f64 / terms.len() as f64,
            })
            .collect())
    }
}
