// SPDX-License-Identifier: Apache-2.0
import {
  addSection,
  createSection,
  deleteSection,
  duplicateSection,
  moveSection,
} from '@musical-sketch/arrangement-engine';
import { SECTION_KINDS, type Section, type SectionKind } from '@musical-sketch/shared-types';
import { cx, IconButton, Select } from '@musical-sketch/ui';
import { ArrowDown, ArrowUp, Copy, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { edit, select, useEditor } from '../../store/editor';

export function SectionList() {
  const { t } = useTranslation();
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  if (!doc) return null;

  const uniqueName = (base: string) => {
    const names = new Set(doc.sections.map((s) => s.name));
    if (!names.has(base)) return base;
    let n = 2;
    while (names.has(`${base} ${n}`)) n++;
    return `${base} ${n}`;
  };
  const add = (kind: SectionKind) => {
    const section = createSection(uniqueName(t(`kind.${kind}`)), kind);
    edit((d) => addSection(d, section));
    select({ type: 'section', id: section.id });
  };
  const remove = (section: Section) => {
    edit((d) => deleteSection(d, section.id));
    select(null);
  };
  const selectedId =
    selection?.type === 'section'
      ? selection.id
      : selection?.type === 'event'
        ? selection.sectionId
        : null;
  const groupName = (section: Section) => doc.groups.find((g) => g.id === section.groupId)?.name;

  return (
    <section aria-label={t('sections.title')} className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 px-3 pt-3 pb-2">
        <h2 className="text-sm font-semibold">{t('sections.title')}</h2>
        <Select
          aria-label={t('sections.add')}
          className="w-auto"
          value=""
          onChange={(e) => {
            const kind = SECTION_KINDS.find((k) => k === e.target.value);
            if (kind) add(kind);
          }}
        >
          <option value="" disabled>
            {t('sections.add')}
          </option>
          {SECTION_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {t(`kind.${kind}`)}
            </option>
          ))}
        </Select>
      </div>
      {doc.sections.length === 0 && (
        <div className="flex flex-col gap-2 px-3">
          <p className="text-sm text-muted">{t('sections.empty')}</p>
          {(['intro', 'verse', 'chorus'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              onClick={() => add(kind)}
              className="rounded-md px-3 py-2 text-left font-display font-semibold"
              style={{ background: `var(--kind-${kind})` }}
            >
              {t(`kind.${kind}`)}
            </button>
          ))}
        </div>
      )}
      <ol className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {doc.sections.map((section, index) => {
          const selected = section.id === selectedId;
          return (
            <li key={section.id} className={cx('rounded-md', selected && 'bg-sunken')}>
              <button
                type="button"
                aria-current={selected}
                onClick={() => select({ type: 'section', id: section.id })}
                className="flex min-h-10 w-full items-center gap-2 rounded-md px-1.5 text-left hover:bg-sunken"
              >
                <span
                  aria-hidden
                  className="h-6 w-2 shrink-0 rounded-sm"
                  style={{ background: `var(--kind-${section.kind})` }}
                />
                <span className="min-w-0 flex-1 truncate font-medium">
                  {section.name}
                  {section.groupId && (
                    <span className="ml-1.5 text-xs text-muted">{groupName(section)}</span>
                  )}
                </span>
                <span className="text-xs text-muted tabular-nums">
                  {t('section.bars', { count: section.measures })}
                </span>
              </button>
              {selected && (
                <div className="flex justify-end px-1 pb-1">
                  <IconButton
                    icon={ArrowUp}
                    label={t('sections.up')}
                    disabled={index === 0}
                    onClick={() => edit((d) => moveSection(d, section.id, index - 1))}
                  />
                  <IconButton
                    icon={ArrowDown}
                    label={t('sections.down')}
                    disabled={index === doc.sections.length - 1}
                    onClick={() => edit((d) => moveSection(d, section.id, index + 1))}
                  />
                  <IconButton
                    icon={Copy}
                    label={t('sections.duplicate')}
                    onClick={() =>
                      edit((d) => duplicateSection(d, section.id, uniqueName(section.name)))
                    }
                  />
                  <IconButton
                    icon={Trash2}
                    label={t('sections.delete')}
                    onClick={() => remove(section)}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
