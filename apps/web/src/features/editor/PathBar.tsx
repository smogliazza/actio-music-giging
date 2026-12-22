// SPDX-License-Identifier: Apache-2.0
/** Chooses how the graph is performed, one connection at a time. */
import {
  activePath,
  addPath,
  autoPath,
  continuations,
  deletePath,
  extendPath,
  renamePath,
  startPath,
  startSections,
  truncatePath,
} from '@musical-sketch/arrangement-engine';
import { Button, Dialog, Field, Input, Select } from '@musical-sketch/ui';
import { Route, Undo2, WandSparkles } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { edit, useEditor } from '../../store/editor';

export function PathBar() {
  const { t } = useTranslation();
  const doc = useEditor((s) => s.doc);
  const [open, setOpen] = useState(false);
  if (!doc) return null;
  const path = activePath(doc);
  const name = (id: string) => doc.sections.find((s) => s.id === id)?.name ?? '?';
  const next = continuations(doc, path.steps);

  return (
    <div className="flex items-center gap-2">
      <Select
        aria-label={t('path.active')}
        className="w-auto max-w-44"
        value={path.id}
        onChange={(e) => {
          const chosen = doc.paths.find((p) => p.id === e.target.value);
          if (chosen) edit((d) => ({ ...d, activePathId: chosen.id }));
        }}
      >
        {doc.paths.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </Select>
      <Button onClick={() => setOpen(true)}>
        <Route aria-hidden size={16} /> {t('path.edit')}
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t('path.title')}
        description={t('path.description')}
        closeLabel={t('common.close')}
      >
        <Field label={t('path.name')}>
          {(p) => (
            <Input
              {...p}
              value={path.name}
              maxLength={80}
              onChange={(e) =>
                e.target.value.trim() &&
                edit((d) => renamePath(d, path.id, e.target.value), `path-${path.id}`)
              }
            />
          )}
        </Field>
        <div>
          <h3 className="mb-1.5 text-xs font-medium text-muted">{t('path.order')}</h3>
          <ol className="flex flex-wrap gap-1.5">
            {path.steps.map((step, i) => {
              const section = doc.sections.find((s) => s.id === step.sectionId);
              return (
                <li
                  key={step.id}
                  className="rounded px-2 py-1 text-sm font-medium"
                  style={{ background: `var(--kind-${section?.kind ?? 'custom'})` }}
                >
                  {i + 1}. {name(step.sectionId)}
                </li>
              );
            })}
            {path.steps.length === 0 && <li className="text-sm text-muted">{t('path.empty')}</li>}
          </ol>
        </div>
        <div>
          <h3 className="mb-1.5 text-xs font-medium text-muted">
            {path.steps.length === 0 ? t('path.startWith') : t('path.continueWith')}
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {path.steps.length === 0
              ? startSections(doc).map((s) => (
                  <Button key={s.id} onClick={() => edit((d) => startPath(d, path.id, s.id))}>
                    {s.name}
                  </Button>
                ))
              : next.map((c) => (
                  <Button key={c.id} onClick={() => edit((d) => extendPath(d, path.id, c.id))}>
                    {name(c.to)}
                    <span className="text-xs text-muted">
                      {c.label || t(`connection.${c.kind}`)}
                    </span>
                  </Button>
                ))}
            {path.steps.length > 0 && next.length === 0 && (
              <p className="text-sm text-muted">{t('path.noMore')}</p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 border-t border-line pt-4">
          <Button
            disabled={path.steps.length === 0}
            onClick={() => edit((d) => truncatePath(d, path.id, path.steps.length - 1))}
          >
            <Undo2 aria-hidden size={16} /> {t('path.removeLast')}
          </Button>
          <Button onClick={() => edit((d) => autoPath(d, path.id))}>
            <WandSparkles aria-hidden size={16} /> {t('path.auto')}
          </Button>
          <Button
            onClick={() =>
              edit((d) => addPath(d, t('path.newName', { number: d.paths.length + 1 })))
            }
          >
            {t('path.add')}
          </Button>
          <Button
            variant="quiet"
            disabled={doc.paths.length === 1}
            onClick={() => edit((d) => deletePath(d, path.id))}
          >
            {t('path.delete')}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
