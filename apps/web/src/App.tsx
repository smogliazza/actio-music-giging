// SPDX-License-Identifier: Apache-2.0
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { BrowserRouter, Link, Route, Routes } from 'react-router';
import { UpdatePrompt, useTheme } from './components/chrome';
import { EditorPage } from './features/editor/EditorPage';
import { LibraryPage } from './features/library/LibraryPage';
import { PerformPage } from './features/perform/PerformPage';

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

export function App() {
  const theme = useTheme();
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<LibraryPage />} />
        <Route path="/d/:id" element={<EditorPage />} />
        <Route path="/d/:id/perform" element={<PerformPage />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      <UpdatePrompt />
    </BrowserRouter>
  );
}
