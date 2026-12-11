import React, { useState } from 'react';

interface ComparePageProps {
  entries: any[];
  onLoad: (entry: any) => void;
}

export function ComparePage({ entries, onLoad }: ComparePageProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const selected = entries.filter((e) => selectedIds.includes(e.id));

  return (
    <div className="tab-panel" id="tab-compare">
      <h3>Por\u00f3wnanie wariant\u00f3w</h3>
      <p>Zaznacz do 3 wariant\u00f3w, aby por\u00f3wna\u0107 ich wyniki oblicze\u0144.</p>
      <div className="compare-list">
        {entries.map((entry) => {
          const summary: any = entry.summary || {};
          const isSelected = selectedIds.includes(entry.id);
          return (
            <div key={entry.id} className={compare-card }>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={isSelected}
                  onChange={() => toggleSelect(entry.id)}
                />
                <span>{entry.name || 'Wariant bez nazwy'}</span>
              </label>
              <div className="compare-summary">
                <span>U\u017cytkownik: {entry.user || 'nieznany'}</span>
                <span>Nominal: {summary.finalNom?.toLocaleString('pl-PL') || 'n/d'} z\u0142</span>
                <span>Emerytura: {summary.totalPension?.toFixed(2) || 'n/d'} z\u0142/m-c</span>
                <span>Zysk: {summary.netProfit?.toLocaleString('pl-PL') || 'n/d'} z\u0142</span>
              </div>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => onLoad(entry)}>
                Wczytaj do kalkulatora
              </button>
            </div>
          );
        })}
      </div>
      {selected.length > 0 && (
        <div className="compare-result">
          <h4>Zaznaczone: {selected.length}</h4>
          {selected.map((e) => (
            <div key={e.id} className="compare-item">
              <strong>{e.name || 'Wariant'}</strong> - {e.user || 'nieznany'}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
