// SPDX-License-Identifier: Apache-2.0
import { zodResolver } from '@hookform/resolvers/zod';
import { Button, Field, Input } from '@musical-sketch/ui';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { z } from 'zod';
import { api, failureCode, request } from '../../api/client';
import { SiteHeader } from '../../components/SiteHeader';
import { useAccount, useFailureText } from '../account/session';

export function JoinPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const account = useAccount();
  const failureText = useFailureText();
  const [problem, setProblem] = useState<string | null>(null);
  const schema = z.object({
    code: z.string().regex(/^[\s-]*([a-z0-9][\s-]*){6}$/i, t('jam.codeInvalid')),
    name: z.string().trim().min(1, t('auth.nameRequired')).max(40),
  });
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { code: params.get('code') ?? '', name: '' },
  });
  const { errors, isSubmitting } = form.formState;
  const running = useQuery({
    queryKey: ['jams'],
    enabled: account !== null,
    queryFn: () => request(api.GET('/jams')),
  });
  const submit = form.handleSubmit(async (body) => {
    try {
      const { id } = await request(api.POST('/jams/join', { body }));
      await navigate(`/jam/${id}`);
    } catch (error) {
      setProblem(failureCode(error) === 'not_found' ? t('jam.noSuchCode') : failureText(error));
    }
  });
  return (
    <div className="min-h-dvh">
      <SiteHeader />
      <main className="mx-auto flex w-full max-w-md flex-col gap-5 px-4 py-8">
        <h1 className="font-display text-3xl font-bold">{t('jam.join')}</h1>
        <p className="text-muted">{t('jam.joinHelp')}</p>
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" noValidate>
          <Field label={t('jam.code')} error={errors.code?.message}>
            {(p) => (
              <Input
                {...p}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={12}
                className="text-2xl tracking-[0.3em] uppercase"
                {...form.register('code')}
              />
            )}
          </Field>
          <Field label={t('jam.yourName')} hint={t('jam.nameHint')} error={errors.name?.message}>
            {(p) => (
              <Input {...p} autoComplete="nickname" maxLength={40} {...form.register('name')} />
            )}
          </Field>
          {problem && <p role="alert">{problem}</p>}
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {t('jam.enter')}
          </Button>
        </form>
        {running.data && running.data.length > 0 && (
          <section className="border-t border-line pt-4">
            <h2 className="mb-2 font-display text-xl font-semibold">{t('jam.running')}</h2>
            <ul className="flex flex-col gap-2">
              {running.data.map((jam) => (
                <li key={jam.id}>
                  <Link
                    to={`/jam/${jam.id}`}
                    className="flex min-h-11 items-center gap-3 rounded-md border border-line bg-panel px-3"
                  >
                    <span className="min-w-0 flex-1 truncate">{jam.title}</span>
                    <span className="font-semibold tracking-widest">{jam.code}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
        <p className="text-sm text-muted">{t('jam.howToStart')}</p>
      </main>
    </div>
  );
}
