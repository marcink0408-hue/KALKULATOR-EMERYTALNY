export type { CalculationInputs, CalculationResult } from '../../types';

export function numOrZero(v: any): number {
  const n = parseFloat(v);
  return isNaN(n) ? 0 : n;
}