import { IKZE_LIMIT_2027 } from '../bonds';
import type { InstrumentBalances } from './instruments';
import type { CalculationInputs } from '../../types';

export interface SimOutput {
  labels: string[];
  cContrib: number[];
  cNomTotal: number[];
  cRealTotal: number[];
  cNetProfit: number[];
  monthsElapsed: number;
}

export function runMonthlyLoop(inputs: CalculationInputs, inst: InstrumentBalances, b: any, t: any) {
  const { currentYear, retireYear, retireMonth, inflationRate, useFlags, monthlyRates, bondSpec, bondWrapper } = inst;
  const labels: string[] = [];
  const cContrib: number[] = [];
  const cNomTotal: number[] = [];
  const cRealTotal: number[] = [];
  const cNetProfit: number[] = [];
  let monthsElapsed = 0;
  let { ppk, ike, ikze, okiStock, okiBondEtf, bond, ss, cash, gold } = b;
  let { contrib, taxes, ikzeRefund } = t;
  for (let y = currentYear + 1; y <= retireYear; y++) {
    const monthsInYear = (y === retireYear) ? retireMonth : 12;
    const yearIdx = y - currentYear;
    const infFactor = Math.pow(1 + inflationRate, yearIdx);
    let bondAnnualRate = bondSpec.y1;
    if (yearIdx > 1) {
      if (bondSpec.type === 'inf') bondAnnualRate = inflationRate + bondSpec.margin;
      else if (bondSpec.type === 'nbp') bondAnnualRate = inflationRate + 0.005 + bondSpec.margin;
      else bondAnnualRate = bondSpec.y1;
    }
    const bondM = Math.pow(1 + bondAnnualRate, 1 / 12) - 1;
    const mPPK = useFlags.ppk ? (inputs.ppkSalary * 0.035 + 20) * infFactor : 0;
    const mIKE = inputs.ikeMonthly * infFactor;
    const mIKZE = inputs.ikzeMonthly * infFactor;
    const mOkiStock = inputs.okiStockMonthly * infFactor;
    const mOkiBondEtf = inputs.okiBondEtfMonthly * infFactor;
    const mBond = inputs.bondMonthly * infFactor;
    const mSS = inputs.ssMonthly * infFactor;
    const mCash = inputs.cashMonthly * infFactor;
    const mGold = inputs.goldMonthly * infFactor;
    let yearTax = 0;
    let ikzeYearContrib = 0;
    for (let m = 0; m < monthsInYear; m++) {
      monthsElapsed++;
      if (useFlags.ppk) { ppk = (ppk + mPPK) * (1 + monthlyRates.ppkM); contrib += mPPK; }
      if (useFlags.ike) { const fx = mIKE * (inputs.ikeFx / 100); taxes += fx; ike = (ike + mIKE - fx) * (1 + monthlyRates.ikeM); contrib += mIKE; }
      if (useFlags.ikze) {
        const rem = Math.max(0, IKZE_LIMIT_2027 - ikzeYearContrib);
        const actual = Math.min(mIKZE, rem);
        ikzeYearContrib += actual;
        const refund = actual * (inputs.ikzePit / 100);
        ikzeRefund += refund;
        ikze = (ikze + actual + refund) * (1 + monthlyRates.ikzeM);
        contrib += actual;
      }
      if (useFlags.okiStock) { okiStock = (okiStock + mOkiStock) * (1 + monthlyRates.okiStockM); contrib += mOkiStock; }
      if (useFlags.okiBondEtf) { okiBondEtf = (okiBondEtf + mOkiBondEtf) * (1 + monthlyRates.okiBondEtfM); contrib += mOkiBondEtf; }
      if (useFlags.treasury) {
        const prevBond = bond;
        bond = (bond + mBond) * (1 + bondM);
        contrib += mBond;
        if (bondWrapper === 'standard') { const belka = (bond - prevBond - mBond) * 0.19; bond -= belka; yearTax += belka; }
      }
      if (useFlags.ss) {
        const prevSS = ss;
        const partHigh = Math.min(ss, 5000);
        const partLow = Math.max(0, ss - 5000);
        const rHighM = Math.pow(1 + inputs.ssRate / 100, 1 / 12) - 1;
        const rLowM = Math.pow(1 + 0.005, 1 / 12) - 1;
        const grossInterest = partHigh * rHighM + partLow * rLowM;
        const belkaSS = grossInterest * 0.19;
        ss = prevSS + mSS + (grossInterest - belkaSS);
        yearTax += belkaSS;
        contrib += mSS;
      }
      if (useFlags.cash) { cash = (cash + mCash) * (1 + monthlyRates.cashM); contrib += mCash; }
      if (useFlags.gold) { const spread = mGold * 0.04; taxes += spread; gold = (gold + mGold - spread) * (1 + monthlyRates.goldM); contrib += mGold; }
    }
    const oki25Assets = (useFlags.treasury && bondWrapper === 'oki25') ? bond : 0;
    const excessOKI25 = Math.max(0, oki25Assets - 25000);
    const totalOKIAssets = okiStock + okiBondEtf + Math.min(oki25Assets, 25000);
    const excessOKI100 = Math.max(0, totalOKIAssets - 100000);
    const okiTax = (excessOKI25 + excessOKI100) * 0.0085 * (monthsInYear / 12);
    if (okiTax > 0) {
      yearTax += okiTax;
      const okiPool = okiStock + okiBondEtf + oki25Assets;
      if (okiPool > 0) {
        okiStock -= okiTax * (okiStock / okiPool);
        okiBondEtf -= okiTax * (okiBondEtf / okiPool);
        if (useFlags.treasury && bondWrapper === 'oki25') bond -= okiTax * (oki25Assets / okiPool);
      }
    }
    taxes += yearTax;
    const ikeNet = useFlags.ike ? ike * (1 - inputs.ikeFx / 100) : 0;
    const okiCombined = okiStock + okiBondEtf + ((useFlags.treasury && bondWrapper === 'oki25') ? bond : 0);
    const treasuryOutsideOki = (useFlags.treasury && bondWrapper !== 'oki25') ? bond : 0;
    const totalNom = ppk + ikeNet + ikze + okiCombined + treasuryOutsideOki + ss + cash + gold;
    const discount = Math.pow(1 + inflationRate, monthsElapsed / 12);
    const totalReal = totalNom / discount;
    const realGainLoss = totalReal - contrib;
    const labelY = (y === retireYear) ? (y + ' (m.' + retireMonth + ')') : ('' + y);
    labels.push(labelY);
    cContrib.push(Math.round(contrib));
    cNomTotal.push(Math.round(totalNom));
    cRealTotal.push(Math.round(totalReal));
    cNetProfit.push(Math.round(realGainLoss));
  }
  return { out: { labels, cContrib, cNomTotal, cRealTotal, cNetProfit, monthsElapsed }, balances: { ppk, ike, ikze, okiStock, okiBondEtf, bond, ss, cash, gold }, totals: { contrib, taxes, ikzeRefund } };
}