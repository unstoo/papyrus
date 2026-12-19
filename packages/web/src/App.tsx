import React, { useCallback, useEffect, useState } from 'react';
import type { BookSummary, HealthResponse } from '@papyrus/shared';
import { api } from './lib/api';
import { LibraryView } from './components/LibraryView';
import { ReaderView } from './components/ReaderView';

export const App: React.FC = () => {
  const [books, setBooks] = useState<BookSummary[]>([]);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [activeBookId, setActiveBookId] = useState<string | null>(null);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    return localStorage.getItem('papyrus-theme') === 'dark';
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('papyrus-theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  const refreshLibrary = useCallback(async () => {
    const [b, h] = await Promise.all([
      api.listBooks().catch(() => []),
      api.getHealth().catch(() => null),
    ]);
    setBooks(b);
    setHealth(h);
  }, []);

  useEffect(() => {
    void refreshLibrary();
  }, [refreshLibrary]);

  if (activeBookId) {
    return (
      <ReaderView
        bookId={activeBookId}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode((d) => !d)}
        onBackToLibrary={() => {
          setActiveBookId(null);
          void refreshLibrary();
        }}
      />
    );
  }

  return (
    <LibraryView
      books={books}
      health={health}
      darkMode={darkMode}
      onToggleDarkMode={() => setDarkMode((d) => !d)}
      onOpenBook={(id) => setActiveBookId(id)}
      onRefresh={refreshLibrary}
    />
  );
};
