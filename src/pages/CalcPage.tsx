import React, { useState } from 'react';
import { type CalculationInputs, type CalculationResult } from '../data/calculation';

interface CalcPageProps {
  inputs: CalculationInputs;
  result: CalculationResult | null;
  recalc: () => void;
  setInput: (key: keyof CalculationInputs, value: any) => void;
  online: boolean;
  entries: any[];
  saveVariant: (name: string) => void;
}

export function CalcPage({ inputs, result, recalc, setInput, online, entries, saveVariant }: CalcPageProps) {
  const [saveName, setSaveName] = useState('');

  const handleSave = () => {
    if (!saveName.trim()) return;
    saveVariant(saveName.trim());
    setSaveName('');
  };

  return (
    <div className="tab-panel active" id="tab-calc">
      <h3>Parametry wej\u015bciowe</h3>
      <div className="input-group"><label>Data urodzenia</label><input type="date" value={inputs.birthDate} onChange={(e) => setInput('birthDate', e.target.value)} /></div>
      <div className="input-group"><label>P\u0142e\u0107</label><select value={inputs.gender} onChange={(e) => setInput('gender', e.target.value as 'M' | 'K')"><option value="M">M\u0119\u017czyzna</option><option value="K">Kobieta</option></select></div>
      <div className="input-group"><label>Rok bie\u017cy\u0107ny</label><input type="number" value={inputs.currentYear} onChange={(e) => setInput('currentYear', Number(e.target.value))} /></div>
      <div className="input-group"><label>Wiek bie\u017cy\u0107ny</label><input type="number" value={inputs.currentAge} onChange={(e) => setInput('currentAge', Number(e.target.value))} /></div>
      <div className="input-group"><label>Wiek emerytalny</label><input type="number" value={inputs.retireAge} onChange={(e) => setInput('retireAge', Number(e.target.value))} /></div>
      <div className="input-group"><label>Miesi\u0105c przej\u015bcia na emerytur\u0119</label><input type="number" value={inputs.retireMonth} min={1} max={12} onChange={(e) => setInput('retireMonth', Number(e.target.value))} /></div>
      <div className="input-group"><label>Oczekiwana d\u0142ugo\u015b\u0107 \u017cycia</label><input type="number" value={inputs.lifeExpectancy} onChange={(e) => setInput('lifeExpectancy', Number(e.target.value))} /></div>
      <div className="input-group"><label>Inflacja (%)</label><input type="number" value={inputs.inflation} step="0.1" onChange={(e) => setInput('inflation', parseFloat(e.target.value))} /></div>
      <div className="input-group"><label>ZUS netto (z\u0142)</label><input type="number" value={inputs.zusNet} step="0.01" onChange={(e) => setInput('zusNet', parseFloat(e.target.value))} /></div>
      <div className="input-group"><label>Cel emerytury netto (z\u0142)</label><input type="number" value={inputs.targetNet} step="0.01" onChange={(e) => setInput('targetNet', parseFloat(e.target.value))} /></div>
      <div className="input-group"><label>Tryb wyp\u0142aty</label><select value={inputs.payoutMode} onChange={(e) => setInput('payoutMode', e.target.value as 'installments' | 'lumpsum')"><option value="installments">Rata miesi\u0119czna</option><option value="lumpsum">Jednorazowa wyp\u0142ata</option></select></div>

      <h3 style={{ marginTop: '30px' }}>Instrumenty oszcz\u0119dno\u015bciowe</h3>
      <div className="instrument-row"><label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><input type="checkbox" checked={!!inputs.ppkStart || !!inputs.ppkSalary} onChange={() => setInput('ppkStart', inputs.ppkStart > 0 ? 0 : 6014.56)} /> PPK</label><input type="number" value={inputs.ppkStart} placeholder="Start" onChange={(e) => setInput('ppkStart', parseFloat(e.target.value) || 0)} /></div>
      <div className="instrument-row"><label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><input type="checkbox" checked={!!inputs.ikeStart || !!inputs.ikeMonthly} onChange={() => setInput('ikeStart', inputs.ikeStart > 0 ? 0 : 5000)} /> IKE</label><input type="number" value={inputs.ikeStart} placeholder="Start" onChange={(e) => setInput('ikeStart', parseFloat(e.target.value) || 0)} /><input type="number" value={inputs.ikeMonthly} placeholder="Miesi\u0119cznie" onChange={(e) => setInput('ikeMonthly', parseFloat(e.target.value) || 0)} /></div>
      <div className="instrument-row"><label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><input type="checkbox" checked={!!inputs.ikzeStart || !!inputs.ikzeMonthly} onChange={() => setInput('ikzeStart', inputs.ikzeStart > 0 ? 0 : 1000)} /> IKZE</label><input type="number" value={inputs.ikzeStart} placeholder="Start" onChange={(e) => setInput('ikzeStart', parseFloat(e.target.value) || 0)} /><input type="number" value={inputs.ikzeMonthly} placeholder="Miesi\u0119cznie" onChange={(e) => setInput('ikzeMonthly', parseFloat(e.target.value) || 0)} /></div>
      <div className="instrument-row"><label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><input type="checkbox" checked={!!inputs.okiStockStart || !!inputs.okiStockMonthly} onChange={() => setInput('okiStockStart', inputs.okiStockStart > 0 ? 0 : 5000)} /> OKI akcje</label><input type="number" value={inputs.okiStockStart} placeholder="Start" onChange={(e) => setInput('okiStockStart', parseFloat(e.target.value) || 0)} /></div>
      <div className="instrument-row"><label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><input type="checkbox" checked={!!inputs.okiBondEtfStart || !!inputs.okiBondEtfMonthly} onChange={() => setInput('okiBondEtfStart', inputs.okiBondEtfStart > 0 ? 0 : 5000)} /> OKI ETF obligacji</label><input type="number" value={inputs.okiBondEtfStart} placeholder="Start" onChange={(e) => setInput('okiBondEtfStart', parseFloat(e.target.value) || 0)} /></div>
      <div className="instrument-row"><label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><input type="checkbox" checked={!!inputs.bondStart || !!inputs.bondMonthly} onChange={() => setInput('bondStart', inputs.bondStart > 0 ? 0 : 5000)} /> Obligacje ({inputs.bondType})</label><input type="number" value={inputs.bondStart} placeholder="Start" onChange={(e) => setInput('bondStart', parseFloat(e.target.value) || 0)} /><select value={inputs.bondWrapper} onChange={(e) => setInput('bondWrapper', e.target.value as 'oki25' | 'standard')"><option value="oki25">OKI25</option><option value="standard">Standard</option></select></div>
      <div className="instrument-row"><label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><input type="checkbox" checked={!!inputs.ssStart || !!inputs.ssMonthly} onChange={() => setInput('ssStart', inputs.ssStart > 0 ? 0 : 5000)} /> Skarbonka</label><input type="number" value={inputs.ssStart} placeholder="Start" onChange={(e) => setInput('ssStart', parseFloat(e.target.value) || 0)} /></div>
      <div className="instrument-row"><label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><input type="checkbox" checked={!!inputs.cashStart || !!inputs.cashMonthly} onChange={() => setInput('cashStart', inputs.cashStart > 0 ? 0 : 3500)} /> Got\u00f3wka</label><input type="number" value={inputs.cashStart} placeholder="Start" onChange={(e) => setInput('cashStart', parseFloat(e.target.value) || 0)} /></div>
      <div className="instrument-row"><label style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><input type="checkbox" checked={!!inputs.goldStart || !!inputs.goldMonthly} onChange={() => setInput('goldStart', inputs.goldStart > 0 ? 0 : 5000)} /> Z\u0142oto</label><input type="number" value={inputs.goldStart} placeholder="Start" onChange={(e) => setInput('goldStart', parseFloat(e.target.value) || 0)} /></div>

      {result && (
        <div className="calc-results">
          <h3>Wyniki oblicze\u0144</h3>
          <div className="result-grid">
            <div className="result-card"><span className="result-label">Ko\u0144cowa warto\u015b\u0107 nominalna</span><span className="result-value">{result.finalNom.toLocaleString('pl-PL')} z\u0142</span></div>
            <div className="result-card"><span className="result-label">Ko\u0144cowa warto\u015b\u0107 realna</span><span className="result-value">{result.finalReal.toLocaleString('pl-PL')} z\u0142</span></div>
            <div className="result-card"><span className="result-label">Ca\u0142kowita emerytura</span><span className="result-value">{result.totalPension.toFixed(2)} z\u0142/m-c</span></div>
            <div className="result-card"><span className="result-label">Prywatna emerytura</span><span className="result-value">{result.monthlyPrivateReal.toFixed(2)} z\u0142/m-c</span></div>
            <div className="result-card"><span className="result-label">\u0141\u0105czne wk\u0142ady</span><span className="result-value">{result.totalContrib.toLocaleString('pl-PL')} z\u0142</span></div>
            <div className="result-card"><span className="result-label">Podatki i op\u0142aty</span><span className="result-value">{result.totalTaxesAndFees.toLocaleString('pl-PL')} z\u0142</span></div>
            <div className="result-card"><span className="result-label">Zysk netto</span><span className="result-value">{result.netProfit.toLocaleString('pl-PL')} z\u0142</span></div>
            <div className="result-card"><span className="result-label">Zwrot podatku IKZE</span><span className="result-value">{result.totalIkzeTaxRefund.toLocaleString('pl-PL')} z\u0142</span></div>
          </div>
        </div>
      )}

      <div className="calc-save">
        <h3>Zapisz wariant</h3>
        <input type="text" value={saveName} onChange={(e) => setSaveName(e.target.value)} placeholder="Nazwa wariantu" />
        <button type="button" className="btn btn-primary" onClick={handleSave} disabled={!saveName.trim() || !result}>Zapisz wariant do Firebase</button>
        <span style={{ fontSize: '0.85rem', color: 'var(--ms-text-muted)', marginLeft: '10px' }}>{online ? 'Po\u0142\u0105czono z chmur\u0105' : 'Tryb offline'}</span>
      </div>
    </div>
  );
}
