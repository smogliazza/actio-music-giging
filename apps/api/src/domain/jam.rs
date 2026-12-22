// SPDX-License-Identifier: Apache-2.0
//! Jam transport as a pure state machine: state + command -> new state.
//! It describes where the band is. It never describes sound (ADR-0005).
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use super::document::{Document, SectionPosition};

pub const PROTOCOL_VERSION: u32 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum TransportStatus {
    Stopped,
    Playing,
    Paused,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Position {
    pub step_index: usize,
    pub section_id: String,
    pub measure: i32,
    pub tick: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct LoopRange {
    pub from_step: usize,
    pub to_step: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct JamState {
    pub status: TransportStatus,
    pub path_id: String,
    pub position: Position,
    /// Server time at which `position` was true.
    pub anchor: DateTime<Utc>,
    #[serde(rename = "loop")]
    pub loop_range: Option<LoopRange>,
    pub tempo_scale: f64,
}

/// Everything a director may ask for. Unknown types and fields are rejected.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "type", deny_unknown_fields)]
pub enum Command {
    #[serde(rename = "transport.start")]
    Start { position: Position },
    #[serde(rename = "transport.pause")]
    Pause { position: Position },
    #[serde(rename = "transport.stop")]
    Stop {},
    #[serde(rename = "transport.seek")]
    Seek { position: Position },
    /// Periodic drift correction while playing.
    #[serde(rename = "transport.position")]
    Report { position: Position },
    #[serde(rename = "section.change")]
    ChangeSection { step_index: usize },
    #[serde(rename = "path.change")]
    ChangePath { path_id: String, position: Position },
    #[serde(rename = "loop.change")]
    ChangeLoop {
        #[serde(rename = "loop")]
        loop_range: Option<LoopRange>,
        position: Position,
    },
    #[serde(rename = "tempo.change")]
    ChangeTempo { tempo_scale: f64, position: Position },
    #[serde(rename = "revision.activate")]
    ActivateRevision { revision: i32, path_id: String, position: Position },
}

impl Command {
    pub const fn event_type(&self) -> &'static str {
        match self {
            Self::Start { .. } => "transport.start",
            Self::Pause { .. } => "transport.pause",
            Self::Stop {} => "transport.stop",
            Self::Seek { .. } => "transport.seek",
            Self::Report { .. } => "transport.position",
            Self::ChangeSection { .. } => "section.change",
            Self::ChangePath { .. } => "path.change",
            Self::ChangeLoop { .. } => "loop.change",
            Self::ChangeTempo { .. } => "tempo.change",
            Self::ActivateRevision { .. } => "revision.activate",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum JamError {
    #[error("the arrangement has no such path, or the path is empty")]
    UnknownPath,
    #[error("that position is not in the active arrangement")]
    InvalidPosition,
    #[error("that loop is not in the active path")]
    InvalidLoop,
    #[error("the tempo must stay between 25% and 200%")]
    InvalidTempo,
    #[error("the session is not playing")]
    NotPlaying,
}

impl JamError {
    pub const fn code(self) -> &'static str {
        match self {
            Self::UnknownPath => "unknown_path",
            Self::InvalidPosition => "invalid_position",
            Self::InvalidLoop => "invalid_loop",
            Self::InvalidTempo => "invalid_tempo",
            Self::NotPlaying => "not_playing",
        }
    }
}

fn step_start(document: &Document, path_id: &str, step_index: usize) -> Result<Position, JamError> {
    let path = document.path(path_id).ok_or(JamError::UnknownPath)?;
    let step = path.steps.get(step_index).ok_or(JamError::InvalidPosition)?;
    let section = document.section(&step.section_id).ok_or(JamError::InvalidPosition)?;
    let measure = if section.pickup_ticks > 0 { -1 } else { 0 };
    Ok(Position { step_index, section_id: section.id.clone(), measure, tick: 0 })
}

fn validate(document: &Document, path_id: &str, position: Position) -> Result<Position, JamError> {
    let path = document.path(path_id).ok_or(JamError::UnknownPath)?;
    let step = path.steps.get(position.step_index).ok_or(JamError::InvalidPosition)?;
    let section = document.section(&step.section_id).ok_or(JamError::InvalidPosition)?;
    let at = SectionPosition { measure: position.measure, tick: position.tick };
    if section.id != position.section_id || !document.contains_position(section, at) {
        return Err(JamError::InvalidPosition);
    }
    Ok(position)
}

impl JamState {
    pub fn initial(document: &Document, now: DateTime<Utc>) -> Result<Self, JamError> {
        let path_id = document.active_path_id.clone();
        let position = step_start(document, &path_id, 0).map_err(|_| JamError::UnknownPath)?;
        Ok(Self {
            status: TransportStatus::Stopped,
            path_id,
            position,
            anchor: now,
            loop_range: None,
            tempo_scale: 1.0,
        })
    }

    /// For `ActivateRevision`, `document` is the revision being activated.
    pub fn apply(&self, command: &Command, document: &Document, now: DateTime<Utc>) -> Result<Self, JamError> {
        let mut next = self.clone();
        next.anchor = now;
        match command.clone() {
            Command::Start { position } => {
                next.position = validate(document, &self.path_id, position)?;
                next.status = TransportStatus::Playing;
            }
            Command::Pause { position } => {
                next.position = validate(document, &self.path_id, position)?;
                next.status = TransportStatus::Paused;
            }
            Command::Stop {} => {
                next.position = step_start(document, &self.path_id, 0)?;
                next.status = TransportStatus::Stopped;
            }
            Command::Seek { position } => {
                next.position = validate(document, &self.path_id, position)?;
            }
            Command::Report { position } => {
                if self.status != TransportStatus::Playing {
                    return Err(JamError::NotPlaying);
                }
                next.position = validate(document, &self.path_id, position)?;
            }
            Command::ChangeSection { step_index } => {
                next.position = step_start(document, &self.path_id, step_index)?;
            }
            Command::ChangePath { path_id, position } => {
                next.position = validate(document, &path_id, position)?;
                next.path_id = path_id;
                next.loop_range = None;
            }
            Command::ChangeLoop { loop_range, position } => {
                next.position = validate(document, &self.path_id, position)?;
                let steps = document.path(&self.path_id).map_or(0, |p| p.steps.len());
                if loop_range.is_some_and(|l| l.from_step > l.to_step || l.to_step >= steps) {
                    return Err(JamError::InvalidLoop);
                }
                next.loop_range = loop_range;
            }
            Command::ChangeTempo { tempo_scale, position } => {
                if !(0.25..=2.0).contains(&tempo_scale) {
                    return Err(JamError::InvalidTempo);
                }
                next.position = validate(document, &self.path_id, position)?;
                next.tempo_scale = tempo_scale;
            }
            Command::ActivateRevision { path_id, position, .. } => {
                next.position = validate(document, &path_id, position)?;
                next.path_id = path_id;
                next.loop_range = None;
            }
        }
        Ok(next)
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use serde_json::json;

    fn document() -> Document {
        let text = include_str!("../../../../fixtures/valid/full-song.json");
        Document::from_value(serde_json::from_str(text).unwrap()).unwrap()
    }
    fn at(step_index: usize, section: &str, measure: i32, tick: i64) -> Position {
        Position { step_index, section_id: section.into(), measure, tick }
    }

    #[test]
    fn starts_at_the_pickup_of_the_active_path() {
        let state = JamState::initial(&document(), Utc::now()).unwrap();
        assert_eq!(state.position, at(0, "intro", -1, 0));
        assert_eq!(state.status, TransportStatus::Stopped);
    }

    #[test]
    fn transport_moves_through_its_states() {
        let (doc, now) = (document(), Utc::now());
        let state = JamState::initial(&doc, now).unwrap();
        let report = Command::Report { position: at(0, "intro", 0, 0) };
        assert_eq!(state.apply(&report, &doc, now), Err(JamError::NotPlaying));
        let state = state.apply(&Command::Start { position: at(0, "intro", 0, 0) }, &doc, now).unwrap();
        let state = state.apply(&report, &doc, now).unwrap();
        let state = state.apply(&Command::ChangeSection { step_index: 2 }, &doc, now).unwrap();
        assert_eq!((state.status, &state.position), (TransportStatus::Playing, &at(2, "chorus", 0, 0)));
        let state = state.apply(&Command::Pause { position: at(2, "chorus", 3, 960) }, &doc, now).unwrap();
        assert_eq!(state.status, TransportStatus::Paused);
        let state = state.apply(&Command::Stop {}, &doc, now).unwrap();
        assert_eq!(state.position, at(0, "intro", -1, 0));
    }

    #[test]
    fn refuses_places_that_do_not_exist() {
        let (doc, now) = (document(), Utc::now());
        let state = JamState::initial(&doc, now).unwrap();
        let try_seek = |position| state.apply(&Command::Seek { position }, &doc, now);
        assert_eq!(try_seek(at(99, "intro", 0, 0)), Err(JamError::InvalidPosition));
        assert_eq!(try_seek(at(0, "chorus", 0, 0)), Err(JamError::InvalidPosition));
        assert_eq!(try_seek(at(0, "intro", 4, 0)), Err(JamError::InvalidPosition));
        assert_eq!(try_seek(at(0, "intro", 0, 3840)), Err(JamError::InvalidPosition));
        let position = at(0, "intro", 0, 0);
        let looped = |from_step, to_step| {
            let loop_range = Some(LoopRange { from_step, to_step });
            state.apply(&Command::ChangeLoop { loop_range, position: position.clone() }, &doc, now)
        };
        assert!(looped(1, 2).is_ok());
        assert_eq!(looped(2, 1), Err(JamError::InvalidLoop));
        assert_eq!(looped(0, 6), Err(JamError::InvalidLoop));
        let tempo = Command::ChangeTempo { tempo_scale: f64::NAN, position };
        assert_eq!(state.apply(&tempo, &doc, now), Err(JamError::InvalidTempo));
    }

    #[test]
    fn changing_path_drops_a_loop_that_no_longer_applies() {
        let (doc, now) = (document(), Utc::now());
        let mut state = JamState::initial(&doc, now).unwrap();
        state.loop_range = Some(LoopRange { from_step: 0, to_step: 1 });
        let command = Command::ChangePath { path_id: "long".into(), position: at(5, "bridge", 0, 0) };
        let state = state.apply(&command, &doc, now).unwrap();
        assert_eq!((state.path_id.as_str(), state.loop_range), ("long", None));
    }

    #[test]
    fn commands_are_strictly_parsed() {
        let parse = |value| serde_json::from_value::<Command>(value);
        assert!(parse(json!({ "type": "transport.stop" })).is_ok());
        assert!(parse(json!({ "type": "transport.stop", "audio": "AAAA" })).is_err());
        assert!(parse(json!({ "type": "audio.chunk", "data": "AAAA" })).is_err());
        assert!(parse(json!({ "type": "transport.start" })).is_err());
    }
}
