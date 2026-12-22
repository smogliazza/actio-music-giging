// SPDX-License-Identifier: Apache-2.0
import { addSection, createDiagram, createSection } from '@musical-sketch/arrangement-engine';
import { renderChord } from '@musical-sketch/notation-engine';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { undo, useEditor, openDocument } from '../../store/editor';
import { updateSettings } from '../../store/settings';
import { ProgressionGrid } from './ProgressionGrid';

function Harness() {
  const section = useEditor((s) => s.doc?.sections[0]);
  return section ? <ProgressionGrid section={section} /> : null;
}
const chords = () => {
  const doc = useEditor.getState().doc!;
  return doc.sections[0]!.events.map((e) =>
    e.kind === 'chord'
      ? `${e.at.measure}:${e.at.tick} ${renderChord(e.chord, { system: 'american', key: doc.key })}`
      : '',
  );
};

beforeEach(() => {
  updateSettings({ notation: 'american' });
  const doc = addSection(createDiagram('t'), createSection('A', 'verse', 2));
  openDocument({ id: doc.id, title: 't', updatedAt: '', change: 1, document: doc, cloud: null });
  render(<Harness />);
});

describe('chord entry', () => {
  it('walks through bars with Enter and beats with Tab, one undo step per chord', async () => {
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Bar 1, beat 1' }));
    await user.keyboard('Am7{Tab}{Tab}F/C{Enter}G7{Enter}');
    expect(chords()).toEqual(['0:0 Am7', '0:1920 F/C', '1:0 G7']);
    expect(useEditor.getState().past).toHaveLength(3);
    undo();
    expect(chords()).toHaveLength(2);
  });

  it('keeps the entry open and explains when a chord is unreadable', async () => {
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Bar 1, beat 1' }));
    await user.keyboard('Hm7{Enter}');
    expect(screen.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('Hm7');
    expect(chords()).toEqual([]);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('reads the active notation, and plain chord names as well', async () => {
    updateSettings({ notation: 'nashville' });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Bar 1, beat 1' }));
    await user.keyboard('6-7{Enter}Dm{Enter}');
    expect(chords()).toEqual(['0:0 Am7', '1:0 Dm']);
  });

  it('removes a chord when it is emptied', async () => {
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Bar 1, beat 1' }));
    await user.keyboard('C{Enter}');
    await user.click(screen.getByRole('button', { name: 'Bar 1, beat 1: C' }));
    await user.keyboard('{Backspace}{Enter}');
    expect(chords()).toEqual([]);
  });
});
