//! 063 FR-023–025. Reuse reviewed tool packages without transferring grants between mounts.
use crate::{
    GenerationFailed, Scope,
    catalog::{Caller, Entry, Grant, Plan, Policy, segment},
    selection::{digest, selection_prefix},
};
use std::{collections::BTreeSet, sync::Arc};

type ResultOf<T> = Result<T, GenerationFailed>;
type Enabled = dyn Fn(Caller<'_>, &ToolMountId) -> bool + Send + Sync;
type Loader = dyn Fn(&MountedToolContext) -> ResultOf<Vec<Entry>> + Send + Sync;

#[derive(Clone)]
pub struct ToolMountId {
    pub name: String,
    pub extension: String,
    pub revision: String,
}

impl ToolMountId {
    fn check(&self) -> ResultOf<()> {
        if !segment(&self.name)
            || !segment(&self.extension)
            || !(1..=64).contains(&self.revision.len())
            || !self
                .revision
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        {
            return Err(GenerationFailed);
        }
        Ok(())
    }

    pub fn state_prefix(&self, scope: &Scope, session: &str) -> ResultOf<String> {
        self.check()?;
        let key = digest(&[
            &selection_prefix(scope, session)?,
            &self.extension,
            &self.name,
            &self.revision,
        ])?;
        Ok(format!("extension:v1:{key}:"))
    }
}

pub struct MountedToolContext {
    pub id: ToolMountId,
    pub state_prefix: String,
}

pub struct ToolMount {
    id: ToolMountId,
    enabled: Arc<Enabled>,
    load: Box<Loader>,
}

impl ToolMount {
    /// Return entries with local names only. The host claims the entire namespace.
    pub fn new(
        id: ToolMountId,
        enabled: impl Fn(Caller<'_>, &ToolMountId) -> bool + Send + Sync + 'static,
        load: impl Fn(&MountedToolContext) -> ResultOf<Vec<Entry>> + Send + Sync + 'static,
    ) -> Self {
        Self {
            id,
            enabled: Arc::new(enabled),
            load: Box::new(load),
        }
    }

    fn extend(&self, caller: Caller<'_>, catalog: &mut Vec<Entry>) -> ResultOf<()> {
        if !(self.enabled)(caller, &self.id) {
            return Ok(());
        }
        let context = MountedToolContext {
            id: self.id.clone(),
            state_prefix: self.id.state_prefix(caller.scope, caller.session)?,
        };
        let entries = (self.load)(&context)?;
        if !(self.enabled)(caller, &self.id) {
            return Ok(());
        }
        if entries.len() > 128 - catalog.len() {
            return Err(GenerationFailed);
        }
        let mut names = BTreeSet::new();
        for mut entry in entries {
            if !segment(&entry.name) || !names.insert(entry.name.clone()) {
                return Err(GenerationFailed);
            }
            entry.name = format!("{}.{}", self.id.name, entry.name);
            let enabled = self.enabled.clone();
            let id = self.id.clone();
            let scope = caller.scope.clone();
            let session = caller.session.to_owned();
            let receipt = caller.receipt.to_owned();
            let execute = entry.execute;
            entry.execute = Box::new(move |args| {
                let value = execute(args)?;
                let caller = Caller {
                    scope: &scope,
                    session: &session,
                    receipt: &receipt,
                };
                enabled(caller, &id)
                    .then_some(value)
                    .ok_or(GenerationFailed)
            });
            catalog.push(entry);
        }
        Ok(())
    }
}

/// Wrap a host policy. The base policy still decides discovery, execution and each model step.
pub struct MountedPolicy {
    base: Box<dyn Policy>,
    mounts: Vec<ToolMount>,
}

impl MountedPolicy {
    pub fn new(base: impl Policy + 'static, mounts: Vec<ToolMount>) -> ResultOf<Self> {
        if mounts.len() > 32 {
            return Err(GenerationFailed);
        }
        let mut names = BTreeSet::new();
        for mount in &mounts {
            mount.id.check()?;
            if !names.insert(&mount.id.name) {
                return Err(GenerationFailed);
            }
        }
        Ok(Self {
            base: Box::new(base),
            mounts,
        })
    }
}

impl Policy for MountedPolicy {
    fn select(&self, caller: Caller<'_>) -> ResultOf<Vec<Entry>> {
        let mut entries = self.base.select(caller)?;
        if entries.len() > 128
            || entries.iter().any(|entry| {
                let namespace = entry.name.split('.').next().unwrap_or_default();
                self.mounts.iter().any(|mount| mount.id.name == namespace)
            })
        {
            return Err(GenerationFailed);
        }
        for mount in &self.mounts {
            mount.extend(caller, &mut entries)?;
        }
        Ok(entries)
    }

    fn authorize(&self, caller: Caller<'_>, grant: Grant<'_>) -> bool {
        let name = match &grant {
            Grant::Discover(name) | Grant::Invoke(name, _) => name,
        };
        let namespace = name.split('.').next().unwrap_or_default();
        let Some(mount) = self.mounts.iter().find(|m| m.id.name == namespace) else {
            return self.base.authorize(caller, grant);
        };
        (mount.enabled)(caller, &mount.id)
            && self.base.authorize(caller, grant)
            && (mount.enabled)(caller, &mount.id)
    }

    fn plan(&self, caller: Caller<'_>, step: usize, retained: usize) -> ResultOf<Plan> {
        self.base.plan(caller, step, retained)
    }
}
