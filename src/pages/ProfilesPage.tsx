import React from 'react';
import { type CalculationResult } from '../data/calculation';

interface ProfilesPageProps {
  entries: any[];
  onLoad: (entry: any) => void;
  onDelete: (id: string) => void;
}

export function ProfilesPage({ entries, onLoad, onDelete }: ProfilesPageProps) {
  return (
    <div className="tab-panel" id="tab-profiles">
      <h3>Zapisane warianty</h3>
      {entries.length === 0 ? (
        <p>Brak zapisanych wariant\u00f3w.</p>
      ) : (
        <div className="profiles-list">
          {entries.map((entry) => {
            const summary: CalculationResult | null = entry.summary || null;
            return (
              <div key={entry.id} className="profile-card">
                <div className="profile-header">
                  <h4>{entry.name || 'Wariant bez nazwy'}</h4>
                  <span className="profile-user">{entry.user || 'nieznany'}</span>
                </div>
                <div className="profile-meta">
                  <span>Zapisano: {new Date(entry.savedAt || 0).toLocaleString('pl-PL')}</span>
                </div>
                {summary && (
                  <div className="profile-summary">
                    <span>Ko\u0144cowy nominal: {summary.finalNom?.toLocaleString('pl-PL') || 'n/d'} z\u0142</span>
                    <span>Emerytura ca\u0142kowita: {summary.totalPension?.toFixed(2) || 'n/d'} z\u0142/m-c</span>
                    <span>Zysk netto: {summary.netProfit?.toLocaleString('pl-PL') || 'n/d'} z\u0142</span>
                  </div>
                )}
                <div className="profile-actions">
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => onLoad(entry)}>
                    Wczytaj
                  </button>
                  <button type="button" className="btn btn-danger btn-sm" onClick={() => onDelete(entry.id)}>
                    Usu\u0144
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
