# ADR-0003: Integer ticks at 960 per quarter note

Status: accepted

- Positions are `{ measure, tick }` inside a section. Measure 0 is the first full bar and -1 is the
  pickup. Because positions are relative to a bar, changing the meter of an earlier bar does not
  move later music to a different beat.
- 960 divides evenly for triplets, quintuplets and 64th notes. Seconds are floating point and are
  only ever derived, never stored.
- Tempo names its beat unit (half, dotted quarter, quarter, eighth). "BPM" alone is ambiguous in
  compound meters.
- Default beat grouping: compound meters in threes; irregular eighth meters in twos ending with a
  three. An explicit `grouping` overrides it (7/8 as 3+2+2).
- **Override precedence: event, then section, then global.** An event-level tempo or meter ends with
  its section and never leaks into the next one. Meter events must sit on a barline.
- A pickup is a short extra bar, counted against the end of a full bar ("4" before "1").
- Swing is metadata plus a playback offset. It never changes stored positions.
- Polyrhythm is out of scope for this model.
