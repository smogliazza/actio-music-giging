// SPDX-License-Identifier: Apache-2.0
import { Button, IconButton, Input, Popover, Switch } from '@musical-sketch/ui';
import { useQuery } from '@tanstack/react-query';
import { FolderPlus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, queryClient, request } from '../../api/client';
import { useFailureText } from '../account/session';

export const refreshCollections = () =>
  queryClient.invalidateQueries({ queryKey: ['collections'] });

function Choices({ diagramId }: { diagramId: string }) {
  const { t } = useTranslation();
  const failureText = useFailureText();
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const collections = useQuery({
    queryKey: ['collections', 'for', diagramId],
    queryFn: () => request(api.GET('/collections', { params: { query: { diagram: diagramId } } })),
  });
  const run = (action: () => Promise<unknown>) => {
    setProblem(null);
    action()
      .then(refreshCollections)
      .catch((error: unknown) => setProblem(failureText(error)));
  };
  const put = (id: string, included: boolean) => {
    const params = { params: { path: { id, diagram_id: diagramId } } };
    return request(
      included
        ? api.PUT('/collections/{id}/diagrams/{diagram_id}', params)
        : api.DELETE('/collections/{id}/diagrams/{diagram_id}', params),
    );
  };
  return (
    <>
      <h3 className="font-semibold">{t('collections.title')}</h3>
      {collections.data?.map((c) => (
        <Switch
          key={c.id}
          label={c.name}
          checked={c.contains}
          onChange={(on) => run(() => put(c.id, on))}
        />
      ))}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            const made = await request(api.POST('/collections', { body: { name } }));
            setName('');
            await put(made.id, true);
          });
        }}
      >
        <Input
          aria-label={t('collections.newName')}
          placeholder={t('collections.newName')}
          maxLength={80}
          required
          className="min-w-0 flex-1"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit">{t('collections.create')}</Button>
      </form>
      {(problem ?? collections.isError) && (
        <p role="alert" className="text-sm text-danger">
          {problem ?? failureText(collections.error)}
        </p>
      )}
    </>
  );
}

export function CollectionMenu({ diagramId, title }: { diagramId: string; title: string }) {
  const { t } = useTranslation();
  const label = t('collections.addNamed', { title });
  return (
    <Popover label={label} align="end" trigger={<IconButton icon={FolderPlus} label={label} />}>
      <Choices diagramId={diagramId} />
    </Popover>
  );
}
