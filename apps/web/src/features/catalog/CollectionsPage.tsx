// SPDX-License-Identifier: Apache-2.0
import { Button, Dialog, Input } from '@musical-sketch/ui';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, request, type Schemas } from '../../api/client';
import { SiteHeader } from '../../components/SiteHeader';
import { useAccount, useFailureText, useSession } from '../account/session';
import { CatalogCard } from './CatalogCard';
import { refreshCollections } from './CollectionMenu';

function Page({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const account = useAccount();
  const session = useSession();
  return (
    <div className="min-h-dvh">
      <SiteHeader />
      <main className="mx-auto w-full max-w-5xl px-4 py-6">
        {account
          ? children
          : !session.isPending && (
              <Link to="/sign-in?next=/collections" className="underline">
                {t('auth.signIn')}
              </Link>
            )}
      </main>
    </div>
  );
}

const useCollections = () => {
  const account = useAccount();
  return useQuery({
    queryKey: ['collections', 'all'],
    enabled: account !== null,
    queryFn: () => request(api.GET('/collections')),
  });
};

export function CollectionsPage() {
  const { t } = useTranslation();
  const failureText = useFailureText();
  const collections = useCollections();
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <Page>
      <h1 className="mb-1 font-display text-3xl font-bold">{t('collections.title')}</h1>
      <p className="mb-5 text-muted">{t('collections.intro')}</p>
      <form
        className="mb-5 flex max-w-md gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setProblem(null);
          request(api.POST('/collections', { body: { name } }))
            .then(() => {
              setName('');
              return refreshCollections();
            })
            .catch((error: unknown) => setProblem(failureText(error)));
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
        <p role="alert">{problem ?? failureText(collections.error)}</p>
      )}
      <ul className="divide-y divide-line rounded-lg border border-line bg-panel empty:hidden">
        {collections.data?.map((c) => (
          <li key={c.id}>
            <Link
              to={`/collections/${c.id}`}
              className="flex min-h-11 items-center gap-3 px-4 hover:bg-sunken"
            >
              <span className="min-w-0 flex-1 truncate font-medium">{c.name}</span>
              <span className="text-sm text-muted">
                {t('collections.count', { count: c.count })}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Page>
  );
}

function Manage({ collection }: { collection: Schemas['Collection'] }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const failureText = useFailureText();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(collection.name);
  const [problem, setProblem] = useState<string | null>(null);
  const path = { params: { path: { id: collection.id } } };
  const run = (action: () => Promise<unknown>) => {
    setProblem(null);
    action()
      .then(() => {
        setOpen(false);
        return refreshCollections();
      })
      .catch((error: unknown) => setProblem(failureText(error)));
  };
  return (
    <>
      <Button onClick={() => setOpen(true)}>{t('collections.manage')}</Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t('collections.manage')}
        description={t('collections.deleteHelp')}
        closeLabel={t('common.close')}
      >
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => request(api.PATCH('/collections/{id}', { ...path, body: { name } })));
          }}
        >
          <Input
            aria-label={t('collections.name')}
            maxLength={80}
            required
            className="min-w-0 flex-1"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Button type="submit" variant="primary">
            {t('account.save')}
          </Button>
        </form>
        <Button
          variant="danger"
          onClick={() =>
            run(async () => {
              await request(api.DELETE('/collections/{id}', path));
              await navigate('/collections');
            })
          }
        >
          {t('collections.delete')}
        </Button>
        {problem && <p role="alert">{problem}</p>}
      </Dialog>
    </>
  );
}

export function CollectionPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const failureText = useFailureText();
  const account = useAccount();
  const collection = useCollections().data?.find((c) => c.id === id);
  const [params, setParams] = useSearchParams();
  const page = Math.max(0, Number(params.get('page')) || 0);
  const held = useQuery({
    queryKey: ['collections', id, page],
    enabled: account !== null,
    queryFn: () =>
      request(api.GET('/collections/{id}/diagrams', { params: { path: { id }, query: { page } } })),
  });
  const turn = (to: number) => setParams(to ? { page: String(to) } : {});
  return (
    <Page>
      <p className="mb-2 text-sm">
        <Link to="/collections" className="underline">
          {t('collections.title')}
        </Link>
      </p>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <h1 className="mr-auto font-display text-3xl font-bold break-words">{collection?.name}</h1>
        {collection && <Manage key={collection.name} collection={collection} />}
      </div>
      {held.isError && <p role="alert">{failureText(held.error)}</p>}
      {held.data?.items.length === 0 && <p>{t('collections.empty')}</p>}
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {held.data?.items.map((item) => (
          <CatalogCard key={item.id} item={item} canBookmark />
        ))}
      </ul>
      {(page > 0 || held.data?.has_more) && (
        <nav aria-label={t('explore.pages')} className="mt-5 flex justify-center gap-2">
          <Button disabled={page === 0} onClick={() => turn(page - 1)}>
            {t('explore.previous')}
          </Button>
          <Button disabled={!held.data?.has_more} onClick={() => turn(page + 1)}>
            {t('explore.next')}
          </Button>
        </nav>
      )}
    </Page>
  );
}
