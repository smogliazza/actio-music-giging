// SPDX-License-Identifier: Apache-2.0
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { BrowserRouter, Link, Route, Routes } from 'react-router';
import { UpdatePrompt, useTheme } from './components/chrome';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './api/client';
import {
  AccountPage,
  ForgotPasswordPage,
  ResetPasswordPage,
  SignInPage,
  VerifyPage,
} from './features/account/AuthPages';
import { useAccount } from './features/account/session';
import { CollectionPage, CollectionsPage } from './features/catalog/CollectionsPage';
import { usePreferenceSync } from './features/account/preferences';
import { ExplorePage } from './features/catalog/ExplorePage';
import { SharedPage } from './features/catalog/SharedPage';
import { EditorPage } from './features/editor/EditorPage';
import { JamPage } from './features/jam/JamPage';
import { JoinPage } from './features/jam/JoinPage';
import { LibraryPage } from './features/library/LibraryPage';
import { PerformPage } from './features/perform/PerformPage';
import { useCloudSync } from './store/cloud';

function NotFound() {
  const { t } = useTranslation();
  return (
    <main className="flex flex-col items-start gap-3 p-6">
      <h1 className="font-display text-2xl font-bold">{t('notFound.title')}</h1>
      <Link to="/" className="underline">
        {t('editor.toLibrary')}
      </Link>
    </main>
  );
}

function CloudSync() {
  usePreferenceSync();
  useCloudSync(useAccount()?.id ?? null);
  return null;
}

export function App() {
  const theme = useTheme();
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  return (
    <QueryClientProvider client={queryClient}>
      <CloudSync />
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<LibraryPage />} />
          <Route path="/d/:id" element={<EditorPage />} />
          <Route path="/d/:id/perform" element={<PerformPage />} />
          <Route path="/sign-in" element={<SignInPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/verify" element={<VerifyPage />} />
          <Route path="/account" element={<AccountPage />} />
          <Route path="/explore" element={<ExplorePage />} />
          <Route path="/collections" element={<CollectionsPage />} />
          <Route path="/collections/:id" element={<CollectionPage />} />
          <Route path="/p/:key" element={<SharedPage kind="public" />} />
          <Route path="/s/:key" element={<SharedPage kind="link" />} />
          <Route path="/jam" element={<JoinPage />} />
          <Route path="/jam/:id" element={<JamPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
        <UpdatePrompt />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
