import type { CalculationInputs, CalculationResult } from '../../types';
import { initInstruments } from './instruments';
import { runMonthlyLoop } from './simulate-loop';

export function calculate(inputs: CalculationInputs): CalculationResult {
  const inst = initInstruments(inputs);
  const { retireYear, yearsToRetire, inflationRate } = inst;
  const startBalances = {
    ppk: inst.ppkBal, ike: inst.ikeBal, ikze: inst.ikzeBal,
    okiStock: inst.okiStockBal, okiBondEtf: inst.okiBondEtfBal,
    bond: inst.bondBal, ss: inst.ssBal, cash: inst.cashBal, gold: inst.goldBal,
  };
  const startTotals = { contrib: inst.totalContrib, taxes: inst.totalTaxesAndFees, ikzeRefund: inst.totalIkzeTaxRefund };

  const result = runMonthlyLoop(inputs, inst, startBalances, startTotals);
  const { out, balances, totals } = result;

  const { currentYear, currentAge, retireAge, retireMonth, lifeExpectancy, payoutMode, zusNet, targetNet } = inputs;
  const { ppk, ike, ikze, okiStock, okiBondEtf, bond, ss, cash, gold } = balances;
  const { ikeFx } = inputs;

  const ikeNet = inst.useFlags.ike ? ike * (1 - ikeFx / 100) : 0;
  const oki25End = (inst.useFlags.treasury && inst.bondWrapper === 'oki25') ? bond : 0;
  const oki100End = okiStock + okiBondEtf + Math.min(oki25End, 25000);
  const finalNom = ppk + ikeNet + ikze + okiStock + okiBondEtf + bond + ss + cash + gold;
  const finalReal = finalNom / Math.pow(1 + inflationRate, out.monthsElapsed / 12);
  const netProfit = finalNom - totals.contrib;

  const retireYears = Math.max(1, lifeExpectancy - retireAge);
  const retireMonths = retireYears * 12;
  let monthlyPrivateReal = 0;
  if (payoutMode === 'lumpsum') {
    monthlyPrivateReal = finalReal / retireMonths;
  } else {
    const rM = Math.pow(1 + 0.015, 1 / 12) - 1;
    monthlyPrivateReal = finalReal * (rM / (1 - Math.pow(1 + rM, -retireMonths)));
  }
  const totalPension = zusNet + monthlyPrivateReal;

  return {
    finalNom,
    finalReal,
    totalPension,
    monthlyPrivateReal,
    totalContrib: totals.contrib,
    totalTaxesAndFees: totals.taxes,
    netProfit,
    totalIkzeTaxRefund: totals.ikzeRefund,
    labels: out.labels,
    cContrib: out.cContrib,
    cNomTotal: out.cNomTotal,
    cRealTotal: out.cRealTotal,
    cNetProfit: out.cNetProfit,
  };
}