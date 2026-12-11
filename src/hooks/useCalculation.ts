import { useState, useCallback } from 'react';
import { calculate, type CalculationInputs } from '../data/calculation';

const DEFAULT_INPUTS: CalculationInputs = {
  birthDate: '1979-08-15',
  gender: 'M',
  currentYear: 2026,
  currentAge: 47,
  retireAge: 65,
  retireMonth: 8,
  lifeExpectancy: 80,
  inflation: 3.0,
  targetNet: 5000,
  zusNet: 2549.03,
  payoutMode: 'installments',
  ppkSalary: 4806,
  ppkStart: 6014.56,
  ppkRealRet: 2.5,
  ikeStart: 5000,
  ikeMonthly: 632,
  ikeRealRet: 4.0,
  ikeFx: 0.5,
  ikzeStart: 0,
  ikzeMonthly: 1000,
  ikzeRealRet: 4.0,
  ikzePit: 12,
  okiStockStart: 5000,
  okiStockMonthly: 300,
  okiStockRet: 8.5,
  okiBondEtfStart: 5000,
  okiBondEtfMonthly: 300,
  okiBondEtfRet: 5.5,
  bondType: 'EDO',
  bondWrapper: 'oki25',
  bondStart: 5000,
  bondMonthly: 0,
  ssStart: 5000,
  ssMonthly: 0,
  ssRate: 4.0,
  cashStart: 3500,
  cashMonthly: 0,
  cashFxGain: 0,
  goldStart: 5000,
  goldMonthly: 0,
  goldRealRet: 0,
};

export function useCalculation() {
  const [inputs, setInputs] = useState<CalculationInputs>(DEFAULT_INPUTS);
  const [result, setResult] = useState<any>(null);

  const recalc = useCallback(() => {
    const r = calculate(inputs);
    setResult(r);
    return r;
  }, [inputs]);

  const setInput = useCallback((key: keyof CalculationInputs, value: any) => {
    setInputs((prev) => ({ ...prev, [key]: value }));
  }, []);

  return { inputs, result, recalc, setInput, setInputs };
}