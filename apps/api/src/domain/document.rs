// SPDX-License-Identifier: Apache-2.0
//! The portable diagram document and its rules.
//!
//! Mirrors `packages/shared-types` and `packages/arrangement-engine/src/validate.ts`.
//! Both are tested against the same files in `fixtures/`.
use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub const SCHEMA_VERSION: u32 = 1;
pub const MAX_BYTES: usize = 1_048_576;
const TICKS_PER_QUARTER: i64 = 960;
const MAX_MEASURES: i32 = 256;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Letter {
    C,
    D,
    E,
    F,
    G,
    A,
    B,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Pitch {
    pub letter: Letter,
    pub accidental: i8,
}

impl std::fmt::Display for Pitch {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let sign = if self.accidental < 0 { "b" } else { "#" };
        let count = usize::from(self.accidental.unsigned_abs());
        write!(f, "{:?}{}", self.letter, sign.repeat(count))
    }
}

macro_rules! string_enum {
    ($name:ident { $($variant:ident = $text:literal),+ $(,)? }) => {
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
        pub enum $name { $(#[serde(rename = $text)] $variant),+ }
        impl $name {
            pub const fn as_str(self) -> &'static str {
                match self { $(Self::$variant => $text),+ }
            }
        }
    };
}

string_enum!(KeyMode {
    Major = "major", Minor = "minor", Dorian = "dorian", Phrygian = "phrygian",
    Lydian = "lydian", Mixolydian = "mixolydian", Locrian = "locrian",
});
string_enum!(ChordQuality {
    Major = "major", Minor = "minor", Diminished = "diminished", Augmented = "augmented",
    Sus2 = "sus2", Sus4 = "sus4", Power = "power",
});
string_enum!(Seventh { Major = "major", Minor = "minor", Diminished = "diminished" });
string_enum!(Alteration {
    FlatFive = "b5", SharpFive = "#5", FlatNine = "b9", SharpNine = "#9",
    SharpEleven = "#11", FlatThirteen = "b13",
});
string_enum!(ScaleId {
    Major = "major", Minor = "minor", HarmonicMinor = "harmonic-minor",
    MelodicMinor = "melodic-minor", MajorPentatonic = "major-pentatonic",
    MinorPentatonic = "minor-pentatonic", Blues = "blues", Dorian = "dorian",
    Phrygian = "phrygian", Lydian = "lydian", Mixolydian = "mixolydian", Locrian = "locrian",
    LydianDominant = "lydian-dominant", PhrygianDominant = "phrygian-dominant",
    Altered = "altered", WholeTone = "whole-tone", DiminishedWholeHalf = "diminished-whole-half",
    DiminishedHalfWhole = "diminished-half-whole", Augmented = "augmented", Chromatic = "chromatic",
});
string_enum!(TempoUnit {
    Half = "half", DottedQuarter = "dotted-quarter", Quarter = "quarter", Eighth = "eighth",
});
string_enum!(SwingUnit { Eighth = "eighth", Sixteenth = "sixteenth" });
string_enum!(MarkerType { Stop = "stop", Hit = "hit", Cue = "cue", Rehearsal = "rehearsal" });
string_enum!(SectionKind {
    Intro = "intro", Verse = "verse", Chorus = "chorus", Bridge = "bridge",
    Interlude = "interlude", Instrumental = "instrumental", Outro = "outro", Custom = "custom",
});
string_enum!(ConnectionKind {
    Next = "next", Branch = "branch", Repeat = "repeat", Return = "return",
});
string_enum!(Difficulty {
    Beginner = "beginner", Intermediate = "intermediate", Advanced = "advanced",
});
string_enum!(FormatName { MusicalSketch = "musical-sketch" });

impl ConnectionKind {
    fn is_forward(self) -> bool {
        matches!(self, Self::Next | Self::Branch)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Key {
    pub tonic: Pitch,
    pub mode: KeyMode,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Chord {
    pub root: Pitch,
    pub quality: ChordQuality,
    pub sixth: bool,
    pub seventh: Option<Seventh>,
    pub extension: Option<u8>,
    pub alterations: Vec<Alteration>,
    pub additions: Vec<u8>,
    pub omissions: Vec<u8>,
    pub bass: Option<Pitch>,
    pub function: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum ScaleRef {
    Library { tonic: Pitch, scale_id: ScaleId },
    Custom { tonic: Pitch, custom_scale_id: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CustomScale {
    pub id: String,
    pub name: String,
    pub degrees: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Meter {
    pub numerator: u8,
    pub denominator: u8,
    pub grouping: Option<Vec<u8>>,
}

impl Meter {
    fn bar_ticks(&self) -> i64 {
        i64::from(self.numerator) * TICKS_PER_QUARTER * 4 / i64::from(self.denominator.max(1))
    }
}

impl std::fmt::Display for Meter {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}/{}", self.numerator, self.denominator)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Tempo {
    pub bpm: f64,
    pub unit: TempoUnit,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Swing {
    pub unit: SwingUnit,
    pub percent: u8,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SectionPosition {
    pub measure: i32,
    pub tick: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ChordScales {
    pub primary: Option<ScaleRef>,
    pub alternatives: Vec<ScaleRef>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum MusicalEvent {
    Chord { id: String, at: SectionPosition, chord: Chord, duration_ticks: Option<i64>, scales: ChordScales },
    Marker { id: String, at: SectionPosition, marker: MarkerType, label: String },
    Phrase { id: String, at: SectionPosition, name: String, detail: String, duration_ticks: Option<i64> },
    Instruction { id: String, at: SectionPosition, text: String },
    Tempo { id: String, at: SectionPosition, tempo: Tempo },
    Meter { id: String, at: SectionPosition, meter: Meter },
}

impl MusicalEvent {
    fn id(&self) -> &str {
        match self {
            Self::Chord { id, .. }
            | Self::Marker { id, .. }
            | Self::Phrase { id, .. }
            | Self::Instruction { id, .. }
            | Self::Tempo { id, .. }
            | Self::Meter { id, .. } => id,
        }
    }
    fn at(&self) -> SectionPosition {
        match self {
            Self::Chord { at, .. }
            | Self::Marker { at, .. }
            | Self::Phrase { at, .. }
            | Self::Instruction { at, .. }
            | Self::Tempo { at, .. }
            | Self::Meter { at, .. } => *at,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Layout {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Section {
    pub id: String,
    pub name: String,
    pub kind: SectionKind,
    pub measures: i32,
    pub pickup_ticks: i64,
    pub key: Option<Key>,
    pub tempo: Option<Tempo>,
    pub meter: Option<Meter>,
    pub scale: Option<ScaleRef>,
    pub notes: String,
    pub group_id: Option<String>,
    pub layout: Layout,
    pub events: Vec<MusicalEvent>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Connection {
    pub id: String,
    pub from: String,
    pub to: String,
    pub kind: ConnectionKind,
    pub label: String,
    pub times: Option<u32>,
    pub condition: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PathStep {
    pub id: String,
    pub section_id: String,
    pub via: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ArrangementPath {
    pub id: String,
    pub name: String,
    pub steps: Vec<PathStep>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Provenance {
    pub source_diagram_id: Uuid,
    pub source_revision: i32,
    pub source_title: String,
    pub source_creator: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Group {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Metadata {
    pub genre: String,
    pub style: String,
    pub instruments: Vec<String>,
    pub difficulty: Option<Difficulty>,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Document {
    pub format: FormatName,
    pub schema_version: u32,
    pub id: Uuid,
    pub revision: i32,
    pub title: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub key: Key,
    pub tempo: Tempo,
    pub meter: Meter,
    pub swing: Option<Swing>,
    pub notes: String,
    pub metadata: Metadata,
    pub provenance: Option<Provenance>,
    pub groups: Vec<Group>,
    pub sections: Vec<Section>,
    pub connections: Vec<Connection>,
    pub paths: Vec<ArrangementPath>,
    pub active_path_id: String,
    pub custom_scales: Vec<CustomScale>,
}

#[derive(Debug, thiserror::Error)]
pub enum DocumentError {
    #[error("the document does not match the format: {0}")]
    Shape(#[from] serde_json::Error),
    #[error("schema version {0} is not supported")]
    Version(u32),
    #[error("the document breaks these rules: {}", .0.join("; "))]
    Rules(Vec<String>),
}

struct Checker(Vec<String>);

impl Checker {
    fn check(&mut self, ok: bool, at: impl std::fmt::Display, rule: &str) {
        // Enough to explain the problem without echoing a hostile document.
        if !ok && self.0.len() < 10 {
            self.0.push(format!("{at}: {rule}"));
        }
    }
    fn text(&mut self, text: &str, min: usize, max: usize, at: impl std::fmt::Display) {
        // JavaScript measures strings in UTF-16 units; use the same measure.
        let length = text.encode_utf16().count();
        self.check(length <= max && (min == 0 || text.trim().chars().count() >= min), at, "length");
    }
    fn count(&mut self, len: usize, max: usize, at: &str) {
        self.check(len <= max, at, "too many entries");
    }
    fn unique<'a>(&mut self, ids: impl Iterator<Item = &'a str>, at: &str) {
        let mut seen = HashSet::new();
        for id in ids {
            let valid =
                (1..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
            self.check(valid, at, "malformed id");
            self.check(seen.insert(id), at, "duplicate id");
        }
    }
    fn pitch(&mut self, pitch: Pitch, at: &str) {
        self.check((-2..=2).contains(&pitch.accidental), at, "accidental");
    }
    fn meter(&mut self, meter: &Meter, at: &str) {
        self.check((1..=32).contains(&meter.numerator), at, "numerator");
        self.check([1, 2, 4, 8, 16, 32].contains(&meter.denominator), at, "denominator");
        if let Some(grouping) = &meter.grouping {
            let sum: u32 = grouping.iter().map(|n| u32::from(*n)).sum();
            let ok = !grouping.contains(&0) && sum == u32::from(meter.numerator);
            self.check(ok, at, "grouping does not fill the bar");
        }
    }
    fn tempo(&mut self, tempo: &Tempo, at: &str) {
        self.check((20.0..=400.0).contains(&tempo.bpm), at, "tempo");
    }
    fn scale(&mut self, scale: Option<&ScaleRef>, known: &HashSet<&str>, at: &str) {
        match scale {
            Some(ScaleRef::Library { tonic, .. }) => self.pitch(*tonic, at),
            Some(ScaleRef::Custom { tonic, custom_scale_id }) => {
                self.pitch(*tonic, at);
                self.check(known.contains(custom_scale_id.as_str()), at, "unknown scale");
            }
            None => {}
        }
    }
    fn chord(&mut self, chord: &Chord, at: &str) {
        fn distinct<T: PartialEq>(list: &[T]) -> bool {
            list.iter().enumerate().all(|(i, a)| !list[..i].contains(a))
        }
        self.pitch(chord.root, at);
        if let Some(bass) = chord.bass {
            self.pitch(bass, at);
        }
        self.text(chord.function.as_deref().unwrap_or(""), 0, 40, at);
        let plain = !chord.sixth
            && chord.seventh.is_none()
            && chord.alterations.is_empty()
            && chord.additions.is_empty()
            && chord.omissions.is_empty();
        let coherent = distinct(&chord.alterations)
            && distinct(&chord.additions)
            && distinct(&chord.omissions)
            && chord.additions.iter().all(|n| [2, 4, 9, 11, 13].contains(n))
            && chord.omissions.iter().all(|n| [3, 5].contains(n))
            && chord.extension.is_none_or(|n| [9, 11, 13].contains(&n) && chord.seventh.is_some())
            && !(chord.sixth && chord.seventh.is_some())
            && (chord.seventh != Some(Seventh::Diminished) || chord.quality == ChordQuality::Diminished)
            && (chord.quality != ChordQuality::Power || plain);
        self.check(coherent, at, "contradictory chord");
    }
}

fn is_degree(text: &str) -> bool {
    let digits = text.trim_start_matches(['b', '#']);
    let accidental = &text[..text.len() - digits.len()];
    ["", "b", "bb", "#", "##"].contains(&accidental) && digits.len() == 1 && ("1"..="7").contains(&digits)
}

impl Document {
    /// Parses and fully validates untrusted JSON.
    pub fn from_value(value: serde_json::Value) -> Result<Self, DocumentError> {
        let document: Self = serde_json::from_value(value)?;
        if document.schema_version != SCHEMA_VERSION {
            return Err(DocumentError::Version(document.schema_version));
        }
        let problems = document.problems();
        if problems.is_empty() { Ok(document) } else { Err(DocumentError::Rules(problems)) }
    }

    pub fn path(&self, id: &str) -> Option<&ArrangementPath> {
        self.paths.iter().find(|p| p.id == id)
    }

    pub fn section(&self, id: &str) -> Option<&Section> {
        self.sections.iter().find(|s| s.id == id)
    }

    /// Bar lengths by measure number, the pickup being -1.
    fn bars(&self, section: &Section) -> HashMap<i32, i64> {
        let mut bars = HashMap::new();
        if section.pickup_ticks > 0 {
            bars.insert(-1, section.pickup_ticks);
        }
        let changes: HashMap<i32, &Meter> = section
            .events
            .iter()
            .filter_map(|e| match e {
                MusicalEvent::Meter { at, meter, .. } => Some((at.measure, meter)),
                _ => None,
            })
            .collect();
        let mut meter = section.meter.as_ref().unwrap_or(&self.meter);
        for measure in 0..section.measures.min(MAX_MEASURES) {
            meter = changes.get(&measure).copied().unwrap_or(meter);
            bars.insert(measure, meter.bar_ticks());
        }
        bars
    }

    pub fn contains_position(&self, section: &Section, at: SectionPosition) -> bool {
        self.bars(section).get(&at.measure).is_some_and(|length| (0..*length).contains(&at.tick))
    }

    fn problems(&self) -> Vec<String> {
        let mut c = Checker(Vec::new());
        c.text(&self.title, 1, 200, "title");
        c.text(&self.notes, 0, 10_000, "notes");
        c.pitch(self.key.tonic, "key");
        c.tempo(&self.tempo, "tempo");
        c.meter(&self.meter, "meter");
        c.check(self.revision >= 0, "revision", "negative");
        if let Some(swing) = &self.swing {
            c.check((50..=75).contains(&swing.percent), "swing", "percent");
        }
        self.check_metadata(&mut c);
        c.count(self.groups.len(), 50, "groups");
        c.count(self.sections.len(), 200, "sections");
        c.count(self.connections.len(), 1000, "connections");
        c.count(self.paths.len(), 20, "paths");
        c.count(self.custom_scales.len(), 50, "customScales");
        c.unique(self.sections.iter().map(|s| s.id.as_str()), "sections");
        let events = self.sections.iter().flat_map(|s| s.events.iter().map(MusicalEvent::id));
        c.unique(events, "events");
        c.unique(self.connections.iter().map(|x| x.id.as_str()), "connections");
        c.unique(self.paths.iter().map(|x| x.id.as_str()), "paths");
        let steps = self.paths.iter().flat_map(|p| p.steps.iter().map(|s| s.id.as_str()));
        c.unique(steps, "steps");
        c.unique(self.groups.iter().map(|x| x.id.as_str()), "groups");
        c.unique(self.custom_scales.iter().map(|x| x.id.as_str()), "customScales");
        for group in &self.groups {
            c.text(&group.name, 1, 80, "groups");
        }
        for scale in &self.custom_scales {
            c.text(&scale.name, 1, 60, "customScales");
            let ok = (2..=12).contains(&scale.degrees.len()) && scale.degrees.iter().all(|d| is_degree(d));
            c.check(ok, "customScales", "degrees");
        }
        let scales: HashSet<&str> = self.custom_scales.iter().map(|s| s.id.as_str()).collect();
        for (i, section) in self.sections.iter().enumerate() {
            self.check_section(&mut c, section, &scales, &format!("sections.{i}"));
        }
        self.check_graph(&mut c);
        c.0
    }

    fn check_metadata(&self, c: &mut Checker) {
        c.text(&self.metadata.genre, 0, 60, "metadata.genre");
        c.text(&self.metadata.style, 0, 60, "metadata.style");
        for list in [&self.metadata.tags, &self.metadata.instruments] {
            c.count(list.len(), 20, "metadata");
            for entry in list {
                c.text(entry, 1, 40, "metadata");
            }
        }
        if let Some(provenance) = &self.provenance {
            c.text(&provenance.source_title, 0, 200, "provenance");
            c.text(&provenance.source_creator, 0, 80, "provenance");
            c.check(provenance.source_revision >= 0, "provenance", "revision");
        }
    }

    fn check_section(&self, c: &mut Checker, s: &Section, scales: &HashSet<&str>, at: &str) {
        c.text(&s.name, 1, 80, at);
        c.text(&s.notes, 0, 4000, at);
        c.check((1..=MAX_MEASURES).contains(&s.measures), at, "measures");
        let canvas = -1_000_000.0..=1_000_000.0;
        c.check(canvas.contains(&s.layout.x) && canvas.contains(&s.layout.y), at, "layout");
        c.count(s.events.len(), 1000, at);
        if let Some(key) = &s.key {
            c.pitch(key.tonic, at);
        }
        if let Some(tempo) = &s.tempo {
            c.tempo(tempo, at);
        }
        if let Some(meter) = &s.meter {
            c.meter(meter, at);
        }
        let group_known = s.group_id.as_ref().is_none_or(|id| self.groups.iter().any(|g| g.id == *id));
        c.check(group_known, at, "unknown group");
        c.scale(s.scale.as_ref(), scales, at);
        let bar = s.meter.as_ref().unwrap_or(&self.meter).bar_ticks();
        c.check((0..bar).contains(&s.pickup_ticks), at, "pickup");

        let bars = self.bars(s);
        let mut occupied = HashSet::new();
        for (j, event) in s.events.iter().enumerate() {
            let at = format!("{at}.events.{j}");
            let position = event.at();
            let inside = bars.get(&position.measure).is_some_and(|l| (0..*l).contains(&position.tick));
            c.check(inside, &at, "outside the section");
            if let MusicalEvent::Chord { .. } | MusicalEvent::Tempo { .. } | MusicalEvent::Meter { .. } = event {
                let free = occupied.insert((std::mem::discriminant(event), position));
                c.check(free, &at, "two events in one place");
            }
            match event {
                MusicalEvent::Chord { chord, duration_ticks, scales: chosen, .. } => {
                    c.chord(chord, &at);
                    c.check(duration_ticks.is_none_or(|d| (1..=50_000_000).contains(&d)), &at, "duration");
                    c.count(chosen.alternatives.len(), 12, &at);
                    for scale in chosen.primary.iter().chain(&chosen.alternatives) {
                        c.scale(Some(scale), scales, &at);
                    }
                }
                MusicalEvent::Marker { label, .. } => c.text(label, 0, 120, &at),
                MusicalEvent::Phrase { name, detail, duration_ticks, .. } => {
                    c.text(name, 1, 120, &at);
                    c.text(detail, 0, 1000, &at);
                    c.check(duration_ticks.is_none_or(|d| (1..=50_000_000).contains(&d)), &at, "duration");
                }
                MusicalEvent::Instruction { text, .. } => c.text(text, 1, 1000, &at),
                MusicalEvent::Tempo { tempo, .. } => c.tempo(tempo, &at),
                MusicalEvent::Meter { meter, .. } => {
                    c.meter(meter, &at);
                    c.check(position.tick == 0 && position.measure >= 0, &at, "meter off the barline");
                }
            }
        }
    }

    fn check_graph(&self, c: &mut Checker) {
        let known: HashSet<&str> = self.sections.iter().map(|s| s.id.as_str()).collect();
        for (i, link) in self.connections.iter().enumerate() {
            let at = format!("connections.{i}");
            c.text(&link.label, 0, 80, &at);
            c.text(&link.condition, 0, 200, &at);
            let ends = known.contains(link.from.as_str()) && known.contains(link.to.as_str());
            c.check(ends, &at, "unknown section");
            c.check(link.from != link.to || link.kind == ConnectionKind::Repeat, &at, "links to itself");
            let times = match link.times {
                None => link.kind.is_forward(),
                Some(n) => !link.kind.is_forward() && (1..=99).contains(&n),
            };
            c.check(times, &at, "repeat count");
        }
        c.check(!self.has_forward_cycle(), "connections", "forward links form a cycle");

        c.check(self.path(&self.active_path_id).is_some(), "activePathId", "unknown path");
        let links: HashMap<&str, &Connection> = self.connections.iter().map(|x| (x.id.as_str(), x)).collect();
        for (i, path) in self.paths.iter().enumerate() {
            let at = format!("paths.{i}");
            c.text(&path.name, 1, 80, &at);
            c.count(path.steps.len(), 500, &at);
            c.check(path_is_valid(path, &known, &links), &at, "the graph does not allow this path");
        }
    }

    fn has_forward_cycle(&self) -> bool {
        let forward: Vec<_> = self.connections.iter().filter(|c| c.kind.is_forward()).collect();
        let mut incoming: HashMap<&str, usize> = HashMap::new();
        let mut outgoing: HashMap<&str, Vec<&str>> = HashMap::new();
        for link in &forward {
            incoming.entry(&link.from).or_default();
            *incoming.entry(&link.to).or_default() += 1;
            outgoing.entry(&link.from).or_default().push(&link.to);
        }
        let mut ready: Vec<&str> = incoming.iter().filter(|(_, n)| **n == 0).map(|(id, _)| *id).collect();
        let mut visited = 0;
        while let Some(node) = ready.pop() {
            visited += 1;
            for next in outgoing.get(node).into_iter().flatten() {
                if let Some(left) = incoming.get_mut(next) {
                    *left -= 1;
                    if *left == 0 {
                        ready.push(next);
                    }
                }
            }
        }
        visited < incoming.len()
    }
}

fn path_is_valid(path: &ArrangementPath, sections: &HashSet<&str>, links: &HashMap<&str, &Connection>) -> bool {
    let mut taken: HashMap<&str, u32> = HashMap::new();
    let mut previous: Option<&PathStep> = None;
    for step in &path.steps {
        if !sections.contains(step.section_id.as_str()) {
            return false;
        }
        match (previous, &step.via) {
            (None, None) => {}
            (Some(before), Some(via)) => {
                let Some(link) = links.get(via.as_str()) else { return false };
                let count = taken.entry(via).or_default();
                *count += 1;
                if link.from != before.section_id
                    || link.to != step.section_id
                    || link.times.is_some_and(|limit| *count > limit)
                {
                    return false;
                }
            }
            _ => return false,
        }
        previous = Some(step);
    }
    true
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use proptest::prelude::*;
    use serde_json::{Value, json};

    pub(crate) fn full_song() -> Value {
        serde_json::from_str(include_str!("../../../../fixtures/valid/full-song.json")).unwrap()
    }

    #[test]
    fn accepts_every_shared_valid_fixture_without_changing_it() {
        for entry in std::fs::read_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/../../fixtures/valid")).unwrap() {
            let text = std::fs::read_to_string(entry.unwrap().path()).unwrap();
            let document = Document::from_value(serde_json::from_str(&text).unwrap()).unwrap();
            let again = Document::from_value(serde_json::to_value(&document).unwrap()).unwrap();
            assert_eq!(document, again);
        }
    }

    #[test]
    fn rejects_every_shared_invalid_mutation() {
        let mutations: Vec<Value> =
            serde_json::from_str(include_str!("../../../../fixtures/invalid-mutations.json")).unwrap();
        for mutation in mutations {
            let mut document = full_song();
            for (path, value) in mutation["set"].as_object().unwrap() {
                let pointer = format!("/{}", path.replace('.', "/"));
                let (parent, leaf) = pointer.rsplit_once('/').unwrap();
                document.pointer_mut(parent).unwrap()[leaf] = value.clone();
            }
            assert!(Document::from_value(document).is_err(), "accepted: {}", mutation["name"]);
        }
    }

    #[test]
    fn counts_positions_inside_changed_bars() {
        let document = Document::from_value(full_song()).unwrap();
        let bridge = document.section("bridge").unwrap();
        let inside = |measure, tick| document.contains_position(bridge, SectionPosition { measure, tick });
        assert!(inside(0, 2879)); // 3/4
        assert!(!inside(0, 2880));
        assert!(inside(4, 3359)); // 7/8 from bar 5
        assert!(!inside(4, 3360));
        assert!(!inside(6, 0));
        assert!(!inside(-1, 0));
        assert!(
            document.contains_position(document.section("intro").unwrap(), SectionPosition { measure: -1, tick: 0 })
        );
    }

    proptest! {
        /// Forward edges chosen to respect an order can never form a cycle;
        /// adding one that closes the chain always does.
        #[test]
        fn finds_cycles(edges in prop::collection::vec((0usize..8, 0usize..8), 0..20)) {
            let mut value = full_song();
            let template = value["sections"][1].clone();
            value["sections"] = (0..8).map(|i| {
                let mut section = template.clone();
                section["id"] = json!(format!("s{i}"));
                section["events"] = json!([]);
                section
            }).collect();
            value["customScales"] = json!([]);
            value["paths"] = json!([{ "id": "p", "name": "P", "steps": [] }]);
            value["activePathId"] = json!("p");
            let link = |n: usize, a: usize, b: usize| json!({
                "id": format!("c{n}"), "from": format!("s{a}"), "to": format!("s{b}"),
                "kind": "next", "label": "", "times": null, "condition": ""
            });
            let mut links: Vec<Value> = edges.iter().enumerate()
                .filter(|(_, (a, b))| a < b).map(|(n, (a, b))| link(n, *a, *b)).collect();
            value["connections"] = json!(links);
            prop_assert!(Document::from_value(value.clone()).is_ok());
            links.push(link(100, 0, 7));
            links.push(link(101, 7, 0));
            value["connections"] = json!(links);
            prop_assert!(Document::from_value(value).is_err());
        }
    }
}
