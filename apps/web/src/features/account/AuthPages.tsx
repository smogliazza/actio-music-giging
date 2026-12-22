// SPDX-License-Identifier: Apache-2.0
import { zodResolver } from '@hookform/resolvers/zod';
import { Button, Dialog, Field, Input, Segmented } from '@musical-sketch/ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { z } from 'zod';
import { api, request } from '../../api/client';
import { SiteHeader } from '../../components/SiteHeader';
import { sessionChanged, useAccount, useFailureText, useSession } from './session';

function Page({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-h-dvh">
      <SiteHeader />
      <main className="mx-auto flex w-full max-w-md flex-col gap-5 px-4 py-8">
        <h1 className="font-display text-3xl font-bold">{title}</h1>
        {children}
      </main>
    </div>
  );
}

const Problem = ({ children }: { children: ReactNode }) =>
  children ? (
    <p role="alert" className="border-l-4 border-danger py-1 pl-3 text-sm">
      {children}
    </p>
  ) : null;

function useCredentialSchema() {
  const { t } = useTranslation();
  return {
    email: z.email(t('auth.emailInvalid')),
    password: z.string().min(10, t('auth.passwordRule')).max(128, t('auth.passwordRule')),
    name: z.string().trim().min(1, t('auth.nameRequired')).max(80),
  };
}

/** Only paths inside the app: a crafted link must not send people elsewhere. */
export const safeReturn = (path: string | null) => (path && /^\/(?![/\\])/.test(path) ? path : '/');

export function SignInPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const session = useSession();
  const failureText = useFailureText();
  const navigate = useNavigate();
  const rules = useCredentialSchema();
  const [failure, setFailure] = useState<unknown>(null);
  const schema = z.object({
    email: rules.email,
    // An existing password is not re-judged; the server decides whether it matches.
    password: mode === 'login' ? z.string().min(1, t('auth.passwordRequired')) : rules.password,
    name: mode === 'login' ? z.string() : rules.name,
  });
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { email: '', password: '', name: '' },
  });
  const { errors, isSubmitting } = form.formState;

  const submit = form.handleSubmit(async ({ email, password, name }) => {
    setFailure(null);
    try {
      if (mode === 'register') {
        await request(
          api.POST('/auth/register', { body: { email, password, display_name: name } }),
        );
        setSentTo(email);
      } else {
        await request(api.POST('/auth/login', { body: { email, password } }));
        await navigate(safeReturn(params.get('next')), { replace: true });
        await sessionChanged();
      }
    } catch (error) {
      setFailure(error);
    }
  });

  if (sentTo)
    return (
      <Page title={t('auth.checkMail')}>
        <p>{t('auth.checkMailHelp', { email: sentTo })}</p>
        <Button
          onClick={() => {
            setSentTo(null);
            setMode('login');
          }}
        >
          {t('auth.signIn')}
        </Button>
      </Page>
    );
  const problem = params.get('problem');
  return (
    <Page title={t(mode === 'login' ? 'auth.signIn' : 'auth.register')}>
      <p className="text-muted">{t('auth.why')}</p>
      <Segmented
        label={t('auth.mode')}
        value={mode}
        onChange={(next) => {
          setMode(next);
          setFailure(null);
          form.clearErrors();
        }}
        options={[
          { value: 'login', label: t('auth.signIn') },
          { value: 'register', label: t('auth.register') },
        ]}
      />
      {problem && !failure && (
        <Problem>
          {t(
            ['unverified', 'other_google', 'cancelled'].includes(problem)
              ? `auth.google-${problem}`
              : 'auth.google-failed',
          )}
        </Problem>
      )}
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" noValidate>
        {mode === 'register' && (
          <Field label={t('auth.name')} hint={t('auth.nameHint')} error={errors.name?.message}>
            {(p) => (
              <Input {...p} autoComplete="nickname" maxLength={80} {...form.register('name')} />
            )}
          </Field>
        )}
        <Field label={t('auth.email')} error={errors.email?.message}>
          {(p) => <Input {...p} type="email" autoComplete="email" {...form.register('email')} />}
        </Field>
        <Field
          label={t('auth.password')}
          {...(mode === 'register' && { hint: t('auth.passwordRule') })}
          error={errors.password?.message}
        >
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              {...form.register('password')}
            />
          )}
        </Field>
        <Problem>{failure !== null && failureText(failure)}</Problem>
        <Button type="submit" variant="primary" disabled={isSubmitting}>
          {t(mode === 'login' ? 'auth.signIn' : 'auth.register')}
        </Button>
      </form>
      {session.data?.google_enabled && (
        <a
          href="/api/v1/auth/google/start"
          className="inline-flex min-h-11 items-center justify-center rounded-md border border-line bg-panel px-3 text-sm font-medium hover:bg-sunken"
        >
          {t('auth.google')}
        </a>
      )}
      {mode === 'login' && (
        <Link to="/forgot-password" className="text-sm underline">
          {t('auth.forgot')}
        </Link>
      )}
    </Page>
  );
}

export function ForgotPasswordPage() {
  const { t } = useTranslation();
  const failureText = useFailureText();
  const rules = useCredentialSchema();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const form = useForm({
    resolver: zodResolver(z.object({ email: rules.email })),
    defaultValues: { email: '' },
  });
  const submit = form.handleSubmit(async ({ email }) => {
    try {
      await request(api.POST('/auth/request-reset', { body: { email } }));
      setSentTo(email);
    } catch (error) {
      setFailure(error);
    }
  });
  if (sentTo)
    return (
      <Page title={t('auth.checkMail')}>
        <p>{t('auth.resetSent', { email: sentTo })}</p>
      </Page>
    );
  return (
    <Page title={t('auth.forgot')}>
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" noValidate>
        <Field label={t('auth.email')} error={form.formState.errors.email?.message}>
          {(p) => <Input {...p} type="email" autoComplete="email" {...form.register('email')} />}
        </Field>
        <Problem>{failure !== null && failureText(failure)}</Problem>
        <Button type="submit" variant="primary" disabled={form.formState.isSubmitting}>
          {t('auth.sendReset')}
        </Button>
      </form>
    </Page>
  );
}

/** Mailed links carry their token in the fragment, which never reaches a server log. */
const useMailedToken = () => useLocation().hash.slice(1);

export function VerifyPage() {
  const { t } = useTranslation();
  const token = useMailedToken();
  const failureText = useFailureText();
  const [state, setState] = useState<{ done: true } | { failure: unknown } | null>(null);
  const started = useRef(false);
  useEffect(() => {
    // The token works once; React may run effects twice in development.
    if (started.current) return;
    started.current = true;
    request(api.POST('/auth/verify', { body: { token } })).then(
      () => setState({ done: true }),
      (failure: unknown) => setState({ failure }),
    );
  }, [token]);
  return (
    <Page title={t('auth.verifyTitle')}>
      {state === null && <p>{t('auth.verifying')}</p>}
      {state && 'done' in state && <p role="status">{t('auth.verified')}</p>}
      {state && 'failure' in state && <Problem>{failureText(state.failure)}</Problem>}
      {state && (
        <Link to="/sign-in" className="underline">
          {t('auth.signIn')}
        </Link>
      )}
    </Page>
  );
}

export function ResetPasswordPage() {
  const { t } = useTranslation();
  const token = useMailedToken();
  const navigate = useNavigate();
  const failureText = useFailureText();
  const rules = useCredentialSchema();
  const [failure, setFailure] = useState<unknown>(null);
  const form = useForm({
    resolver: zodResolver(z.object({ password: rules.password })),
    defaultValues: { password: '' },
  });
  const submit = form.handleSubmit(async ({ password }) => {
    try {
      await request(api.POST('/auth/reset', { body: { token, password } }));
      await navigate('/', { replace: true });
      await sessionChanged();
    } catch (error) {
      setFailure(error);
    }
  });
  return (
    <Page title={t('auth.newPassword')}>
      <p className="text-muted">{t('auth.resetEffect')}</p>
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" noValidate>
        <Field
          label={t('auth.newPassword')}
          hint={t('auth.passwordRule')}
          error={form.formState.errors.password?.message}
        >
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete="new-password"
              {...form.register('password')}
            />
          )}
        </Field>
        <Problem>{failure !== null && failureText(failure)}</Problem>
        <Button type="submit" variant="primary" disabled={form.formState.isSubmitting}>
          {t('auth.setPassword')}
        </Button>
      </form>
    </Page>
  );
}

export function AccountPage() {
  const { t } = useTranslation();
  const account = useAccount();
  const session = useSession();
  const navigate = useNavigate();
  const failureText = useFailureText();
  const [name, setName] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);
  const run = (action: () => Promise<string | null>) => () => {
    action().then(
      (text) => setMessage(text ? { text, failed: false } : null),
      (error: unknown) => setMessage({ text: failureText(error), failed: true }),
    );
  };
  if (!account)
    return (
      <Page title={t('account.title')}>
        {!session.isPending && (
          <Link to="/sign-in?next=/account" className="underline">
            {t('auth.signIn')}
          </Link>
        )}
      </Page>
    );
  return (
    <Page title={t('account.title')}>
      <p>{account.email}</p>
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            await request(
              api.PATCH('/account', { body: { display_name: name ?? account.display_name } }),
            );
            await sessionChanged();
            return t('account.saved');
          })();
        }}
      >
        <div className="flex-1">
          <Field label={t('auth.name')} hint={t('auth.nameHint')}>
            {(p) => (
              <Input
                {...p}
                maxLength={80}
                required
                value={name ?? account.display_name}
                onChange={(e) => setName(e.target.value)}
              />
            )}
          </Field>
        </div>
        <Button type="submit">{t('account.save')}</Button>
      </form>
      {message &&
        (message.failed ? <Problem>{message.text}</Problem> : <p role="status">{message.text}</p>)}
      <div className="flex flex-wrap gap-2">
        <Button
          onClick={run(async () => {
            await request(api.POST('/auth/logout'));
            await navigate('/');
            await sessionChanged();
            return null;
          })}
        >
          {t('account.signOut')}
        </Button>
        <Button
          onClick={run(async () => {
            await request(api.POST('/auth/revoke-others'));
            return t('account.othersSignedOut');
          })}
        >
          {t('account.signOutOthers')}
        </Button>
      </div>
      <p className="text-sm text-muted">{t('account.signOutHelp')}</p>
      <section className="flex flex-col items-start gap-2 border-t border-line pt-5">
        <h2 className="font-display text-xl font-semibold">{t('account.delete')}</h2>
        <p className="text-sm">{t('account.deleteHelp')}</p>
        <Button variant="danger" onClick={() => setDeleting(true)}>
          {t('account.delete')}
        </Button>
      </section>
      <Dialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('account.delete')}
        description={t('account.deleteHelp')}
        closeLabel={t('common.close')}
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              setDeleting(false);
              await request(api.POST('/account/delete', { body: { password: password || null } }));
              await navigate('/');
              await sessionChanged();
              return null;
            })();
          }}
        >
          {account.has_password && (
            <Field label={t('auth.password')}>
              {(p) => (
                <Input
                  {...p}
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              )}
            </Field>
          )}
          <Button type="submit" variant="danger">
            {t('account.deleteConfirm')}
          </Button>
        </form>
      </Dialog>
    </Page>
  );
}
