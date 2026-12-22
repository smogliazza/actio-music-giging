// SPDX-License-Identifier: Apache-2.0
/** Lead-sheet style entry: click a beat, type a chord, press Enter for the next bar. */
import { createChordEvent, deleteEvent, putEvent } from '@musical-sketch/arrangement-engine';
import type { ChordEvent, Section, SectionPosition } from '@musical-sketch/shared-types';
import { beatLengths, sectionBars } from '@musical-sketch/timeline-engine';
import { cx } from '@musical-sketch/ui';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChordText, readChord, useNotation, writeChord } from '../../components/chord';
import { edit, select, useEditor } from '../../store/editor';

interface Slot {
  at: SectionPosition;
  beat: number;
}

export function ProgressionGrid({ section }: { section: Section }) {
  const { t } = useTranslation();
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const [editing, setEditing] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [invalid, setInvalid] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  /** Set once a key press has dealt with the entry, so the blur that follows does not repeat it. */
  const settled = useRef(false);
  const key = section.key ?? doc?.key ?? { tonic: { letter: 'C', accidental: 0 }, mode: 'major' };
  const options = useNotation(key);

  useEffect(() => {
    if (editing !== null) input.current?.select();
  }, [editing]);
  useEffect(() => setEditing(null), [section.id]);
  if (!doc) return null;

  const bars = sectionBars(section, doc.meter);
  const chords = section.events.filter((e): e is ChordEvent => e.kind === 'chord');
  const slotId = (at: SectionPosition) => `${at.measure}:${at.tick}`;
  const chordAt = (at: SectionPosition) =>
    chords.find((c) => c.at.measure === at.measure && c.at.tick === at.tick);

  const rows = bars.map((bar) => {
    let tick = 0;
    const beats = bar.measure < 0 ? [bar.length] : beatLengths(bar.meter);
    const slots: Slot[] = beats.map((length, beat) => {
      const slot = { at: { measure: bar.measure, tick }, beat };
      tick += length;
      return slot;
    });
    // Off-beat chords (from another grouping or an import) get their own slot.
    for (const c of chords) {
      if (c.at.measure === bar.measure && !slots.some((s) => s.at.tick === c.at.tick)) {
        slots.push({ at: c.at, beat: slots.filter((s) => s.at.tick < c.at.tick).length - 1 });
      }
    }
    return { bar, slots: slots.sort((a, b) => a.at.tick - b.at.tick) };
  });
  const allSlots = rows.flatMap((r) => r.slots);

  const open = (slot: Slot | undefined) => {
    setInvalid(false);
    settled.current = slot === undefined;
    if (!slot) return setEditing(null);
    const existing = chordAt(slot.at);
    setText(existing ? writeChord(existing.chord, options) : '');
    setEditing(slotId(slot.at));
    if (existing) select({ type: 'event', sectionId: section.id, id: existing.id });
  };

  /** Returns false when the text is not a chord; the entry then stays open. */
  const commit = (slot: Slot): boolean => {
    const existing = chordAt(slot.at);
    if (text.trim() === '') {
      if (existing) {
        select({ type: 'section', id: section.id });
        edit((d) => deleteEvent(d, section.id, existing.id));
      }
      return true;
    }
    const chord = readChord(text, options);
    if (!chord) {
      setInvalid(true);
      return false;
    }
    if (existing && writeChord(existing.chord, options) === writeChord(chord, options)) return true;
    const event = existing ? { ...existing, chord } : createChordEvent(chord, slot.at);
    edit((d) => putEvent(d, section.id, event));
    return true;
  };

  return (
    <div>
      <div className="grid grid-cols-2 gap-1.5">
        {rows.map(({ bar, slots }) => (
          <div key={bar.measure} className="min-w-0 rounded-md border border-line bg-panel">
            <div className="px-1.5 pt-0.5 text-[11px] text-muted tabular-nums">
              {bar.measure < 0 ? t('timeline.pickup') : bar.measure + 1}
            </div>
            <div className="flex">
              {slots.map((slot) => {
                const id = slotId(slot.at);
                const event = chordAt(slot.at);
                const name = t('grid.slot', { bar: slot.at.measure + 1, beat: slot.beat + 1 });
                if (editing === id) {
                  return (
                    <input
                      key={id}
                      ref={input}
                      autoFocus
                      aria-label={name}
                      aria-invalid={invalid}
                      value={text}
                      spellCheck={false}
                      autoCapitalize="off"
                      autoComplete="off"
                      onChange={(e) => {
                        setText(e.target.value);
                        setInvalid(false);
                      }}
                      onBlur={() => {
                        if (settled.current) return;
                        if (commit(slot)) setEditing((now) => (now === id ? null : now));
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          settled.current = true;
                          setText(event ? writeChord(event.chord, options) : '');
                          setInvalid(false);
                          setEditing(null);
                        } else if (e.key === 'Enter' && commit(slot)) {
                          const nextBar = rows[rows.findIndex((r) => r.bar === bar) + 1];
                          open(nextBar?.slots[0]);
                        } else if (e.key === 'Tab' && !e.shiftKey) {
                          const next = allSlots[allSlots.findIndex((s) => slotId(s.at) === id) + 1];
                          if (next) e.preventDefault();
                          if (next && commit(slot)) open(next);
                        }
                      }}
                      className={cx(
                        'h-9 min-w-16 flex-[3] rounded border-2 bg-panel px-1 font-display text-base outline-none',
                        invalid ? 'border-danger' : 'border-ink',
                      )}
                    />
                  );
                }
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => open(slot)}
                    aria-label={event ? `${name}: ${writeChord(event.chord, options)}` : name}
                    className={cx(
                      'h-9 min-w-3 overflow-hidden rounded px-1 text-left text-base hover:bg-sunken pointer-coarse:h-11',
                      event ? 'flex-[3]' : 'flex-1',
                      event &&
                        selection?.type === 'event' &&
                        selection.id === event.id &&
                        'bg-sunken',
                    )}
                  >
                    {event ? (
                      <ChordText chord={event.chord} options={options} />
                    ) : (
                      <span aria-hidden className="text-line">
                        ·
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <p role="status" className={cx('mt-1.5 text-xs', invalid ? 'text-danger' : 'text-muted')}>
        {invalid ? t('grid.invalid', { text }) : t('grid.hint')}
      </p>
    </div>
  );
}
