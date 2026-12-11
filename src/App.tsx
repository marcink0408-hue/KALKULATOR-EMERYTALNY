import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from './hooks/useAuth';
import { useCalculation } from './hooks/useCalculation';
import { LoginScreen } from './components/LoginScreen';
import { initPortalBridge } from './integration/portal-bridge';
import { firebaseService } from './services/firebase';
import { DB_PATH, subscribeToCollection, getOnce, pushEntry, updateEntry, removeEntry } from './services/database';
import { CalcPage } from './pages/CalcPage';
import { ProfilesPage } from './pages/ProfilesPage';
import { ComparePage } from './pages/ComparePage';
import './styles/index.css';

export function App() {
  const { user, isAuthenticated, hasFirebaseConfig, signIn, signOut } = useAuth();
  const { inputs, result, recalc, setInput } = useCalculation();
  const [online, setOnline] = useState(false);
  const [entries, setEntries] = useState<any[]>([]);
  const [activeTab, setActiveTab] = useState<'calc' | 'profiles' | 'compare'>('calc');
  const [status, setStatus] = useState<{ state: 'loading' | 'online' | 'offline'; text: string }>({
    state: 'loading',
    text: 'Łączenie z chmurą...',
  });

  useEffect(() => {
    initPortalBridge();
  }, []);

  useEffect(() => {
    if (!firebaseService.database) {
      setStatus({ state: 'offline', text: 'Baza danych nie jest skonfigurowana' });
      return;
    }
    const unsubscribe = subscribeToCollection(DB_PATH, (vals: any[]) => {
      setEntries(vals);
      setOnline(true);
      setStatus({ state: 'online', text: 'Połączono z chmurą · dane na żywo' });
    });
    return unsubscribe;
  }, []);

  const saveVariant = useCallback(async (name: string) => {
    if (!user) return;
    const entry: any = {
      user: user.email,
      name,
      state: inputs,
      summary: result,
      savedAt: new Date().toISOString(),
      email: user.email,
    };
    try {
      await pushEntry(DB_PATH, entry);
    } catch (err) {
      console.error('[Kalkulator] Błąd zapisu wariantu:', err);
    }
  }, [user, inputs, result]);

  const loadVariant = useCallback(async (entry: any) => {
    Object.keys(entry.state).forEach((key) => {
      setInput(key as any, entry.state[key]);
    });
    recalc();
    setActiveTab('calc');
  }, [setInput, recalc]);

  const deleteVariant = useCallback(async (id: string) => {
    try {
      await removeEntry(DB_PATH, id);
    } catch (err) {
      console.error('[Kalkulator] Błąd usuwania wariantu:', err);
    }
  }, []);

  return (
    <div className="app-shell">
      {!hasFirebaseConfig && (
        <div
          id="configError"
          style={{
            display: 'flex', position: 'fixed', inset: 0,
            background: 'var(--ms-bg-body)', zIndex: 9999,
            flexDirection: 'column', alignItems: 'center',
            justifyContent: 'center', textAlign: 'center',
            padding: 'var(--ms-spacing-xl)',
          }}
        >
          <div style={{ fontSize: '3rem', color: 'var(--ms-error)', marginBottom: 'var(--ms-spacing-md)' }}>⚠</div>
          <h2 className="card-title" style={{ color: 'var(--ms-error)' }}>
            Brak konfiguracji Firebase
          </h2>
          <p style={{ marginBottom: 'var(--ms-spacing-md)' }}>
            Aplikacja wymaga skonfigurowania Firebase Auth (wspólne SSO MARCIN PLATFORM).
          </p>
        </div>
      )}
      {!isAuthenticated && hasFirebaseConfig && (
        <LoginScreen onLogin={signIn} showConfigError={!hasFirebaseConfig} />
      )}
      {isAuthenticated && (
        <>
          <div className="container">
            <header>
              <h1>💰 Kalkulator Emerytalny i Podatkowy</h1>
              <p>Zaznacz instrumenty, wpisz kwoty, zapisuj warianty i porównuj je między użytkownikami.</p>
              <div id="cloudStatus">
                {status.state === 'online'
                  ? '✅ Połączono z chmurą · dane na żywo'
                  : status.state === 'offline'
                    ? '⚠ Offline: ' + status.text
                    : '⏳ Łączenie z chmurą...'}
              </div>
            </header>
            <div className="tabs">
              <button
                className={`tab-btn ${activeTab === 'calc' ? 'active' : ''}`}
                onClick={() => setActiveTab('calc')}
              >
                🧮 Kalkulator
              </button>
              <button
                className={`tab-btn ${activeTab === 'profiles' ? 'active' : ''}`}
                onClick={() => setActiveTab('profiles')}
              >
                👤 Warianty i użytkownicy
              </button>
              <button
                className={`tab-btn ${activeTab === 'compare' ? 'active' : ''}`}
                onClick={() => setActiveTab('compare')}
              >
                📊 Porównanie wariantów
              </button>
            </div>
            {activeTab === 'calc' && (
              <CalcPage
                inputs={inputs}
                result={result}
                recalc={recalc}
                setInput={setInput}
                online={online}
                entries={entries}
                saveVariant={saveVariant}
              />
            )}
            {activeTab === 'profiles' && (
              <ProfilesPage entries={entries} onLoad={loadVariant} onDelete={deleteVariant} />
            )}
            {activeTab === 'compare' && (
              <ComparePage entries={entries} onLoad={loadVariant} />
            )}
          </div>
          <div
            style={{
              position: 'fixed', top: 'var(--ms-spacing-sm)', right: 'var(--ms-spacing-sm)',
              zIndex: 1000, display: 'flex', gap: 'var(--ms-spacing-sm)', alignItems: 'center',
            }}
          >
            <span
              id="authUserDisplay"
              style={{ fontSize: 'var(--ms-font-size-xs)', color: 'var(--ms-text-muted)', display: 'inline' }}
            >
              {user?.displayName || user?.email || 'Użytkownik'}
            </span>
            <button type="button" id="kalkulatorLogoutBtn" className="btn btn-danger btn-sm" onClick={signOut}>
              Wyloguj
            </button>
          </div>
        </>
      )}
    </div>
  );
}

