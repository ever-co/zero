//! 035 FR-007, 059 FR-004. Portable instants and calendar expressions.
use super::{Error, Result};
use jiff::{
    Timestamp,
    tz::{AmbiguousOffset, TimeZone},
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

const DAY: u64 = 86_400_000;
pub(super) fn instant(time: u64) -> Result<u64> {
    (time <= 8_640_000_000_000_000)
        .then_some(time)
        .ok_or(Error::Invalid)
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "lowercase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Cadence {
    Once {
        at: u64,
    },
    Interval {
        start_at: u64,
        every_ms: u64,
    },
    Cron {
        start_at: u64,
        cron: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        timezone: Option<String>,
    },
}

impl Cadence {
    /// Normalize before writing a definition shared with a TypeScript worker.
    pub fn normalized(&self) -> Result<Self> {
        let mut result = self.clone();
        if let Self::Cron { cron, timezone, .. } = &mut result {
            *cron = cron
                .split(|c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}')
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join(" ");
            if timezone.as_deref() == Some("UTC") {
                *timezone = None;
            }
        }
        result.due(None)?;
        Ok(result)
    }

    /// The first due instant, or the next one after a successful completion.
    pub fn due(&self, completed: Option<u64>) -> Result<Option<u64>> {
        let completed = completed.map(instant).transpose()?;
        match self {
            Self::Once { at } => {
                instant(*at)?;
                Ok(completed.is_none().then_some(*at))
            }
            Self::Interval { start_at, every_ms } => {
                if *every_ms < 1000 {
                    return Err(Error::Invalid);
                }
                instant(start_at.checked_add(*every_ms).ok_or(Error::Invalid)?)?;
                let count = completed
                    .filter(|t| t >= start_at)
                    .map_or(0, |time| (time - start_at) / every_ms + 1);
                instant(start_at + count * every_ms).map(Some)
            }
            Self::Cron {
                start_at,
                cron,
                timezone,
            } => {
                let first = instant(*start_at)?;
                let time = completed.map_or(first, |v| first.max(v + 1));
                next(cron, timezone.as_deref(), instant(time)?).map(Some)
            }
        }
    }
}

fn number(text: &str) -> Result<u8> {
    if text.len() > 2 || !text.bytes().all(|c| c.is_ascii_digit()) {
        return Err(Error::Invalid);
    }
    text.parse().map_err(|_| Error::Invalid)
}

fn field(text: &str, low: u8, high: u8) -> Result<BTreeSet<u8>> {
    let mut values = BTreeSet::new();
    for item in text.split(',') {
        let (range, step) = match item.split_once('/') {
            Some((range, step)) if range == "*" || range.contains('-') => (range, number(step)?),
            Some(_) => return Err(Error::Invalid),
            None => (item, 1),
        };
        let (start, end) = if range == "*" {
            (low, high)
        } else if let Some((a, b)) = range.split_once('-') {
            (number(a)?, number(b)?)
        } else {
            let n = number(range)?;
            (n, n)
        };
        if start < low || end > high || start > end || step == 0 {
            return Err(Error::Invalid);
        }
        values.extend((start..=end).step_by(step.into()));
    }
    Ok(values)
}

fn zone(name: &str) -> Result<TimeZone> {
    if name.len() > 128
        || !name.contains('/')
        || !name.starts_with(|c: char| c.is_ascii_alphabetic())
        || name.split('/').any(|s| {
            s.is_empty()
                || !s
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"._+-".contains(&c))
        })
    {
        return Err(Error::Invalid);
    }
    let tz = TimeZone::get(name).map_err(|_| Error::Invalid)?;
    if tz.iana_name() != Some(name) {
        return Err(Error::Invalid);
    }
    Ok(tz)
}

fn next(expression: &str, timezone: Option<&str>, time: u64) -> Result<u64> {
    if expression.len() > 256 {
        return Err(Error::Invalid);
    }
    let parts: Vec<_> = expression.split(' ').collect();
    let [minute, hour, dom, month, dow] = parts.as_slice() else {
        return Err(Error::Invalid);
    };
    let minutes = field(minute, 0, 59)?;
    let hours = field(hour, 0, 23)?;
    let dates = field(dom, 1, 31)?;
    let months = field(month, 1, 12)?;
    let weekdays = field(dow, 0, 7)?;
    let either = *dom != "*" && *dow != "*";

    // UTC calendars repeat every 400 years. Project into a supported civil year
    // without reducing the instant range of an existing UTC schedule.
    let cycle = 146_097 * DAY;
    let (tz, shift) = match timezone {
        None | Some("UTC") => (TimeZone::UTC, time / cycle * cycle),
        Some(name) => (zone(name)?, 0),
    };
    let stamp = Timestamp::from_millisecond((time - shift) as i64).map_err(|_| Error::Invalid)?;
    let local = tz.to_datetime(stamp);
    let mut date = local.date();
    for offset in 0..=8 * 366 {
        if offset > 0 {
            date = date.tomorrow().map_err(|_| Error::Invalid)?;
        }
        if !months.contains(&(date.month() as u8)) {
            continue;
        }
        let weekday = date.weekday().to_sunday_zero_offset() as u8;
        let day_match = dates.contains(&(date.day() as u8));
        let week_match = weekdays.contains(&weekday) || (weekday == 0 && weekdays.contains(&7));
        if !(if either {
            day_match || week_match
        } else {
            day_match && week_match
        }) {
            continue;
        }
        for &hour in &hours {
            for &minute in &minutes {
                if offset == 0 && (hour, minute) < (local.hour() as u8, local.minute() as u8) {
                    continue;
                }
                let candidate = tz.to_ambiguous_timestamp(date.at(hour as i8, minute as i8, 0, 0));
                if matches!(candidate.offset(), AmbiguousOffset::Gap { .. }) {
                    continue;
                }
                let at = candidate.earlier().map_err(|_| Error::Invalid)?;
                if at >= stamp {
                    return instant(at.as_millisecond() as u64 + shift);
                }
            }
        }
    }
    Err(Error::Invalid)
}
