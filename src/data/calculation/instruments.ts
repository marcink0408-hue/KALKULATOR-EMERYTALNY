import { BONDS_DATA, IKZE_LIMIT_2027 } from '../bonds';
import type { CalculationInputs } from '../../types';

export interface InstrumentBalances {
  ppkBal: number;
  ikeBal: number;
  ikzeBal: number;
  okiStockBal: number;
  okiBondEtfBal: number;
  bondBal: number;
  ssBal: number;
  cashBal: number;
  goldBal: number;
  monthlyRates: {
    ppkM: number; ikeM: number; ikzeM: number;
    okiStockM: number; okiBondEtfM: number; bondM: number;
    cashM: number; goldM: number;
  };
  monthlyContribs: {
    mPPK: number; mIKE: number; mIKZE: number;
    mOkiStock: number; mOkiBondEtf: number; mBond: number;
    mSS: number; mCash: number; mGold: number;
  };
  totalContrib: number;
  totalTaxesAndFees: number;
  totalIkzeTaxRefund: number;
  useFlags: {
    ppk: boolean; ike: boolean; ikze: boolean;
    okiStock: boolean; okiBondEtf: boolean; treasury: boolean;
    ss: boolean; cash: boolean; gold: boolean;
  };
  bondSpec: any;
  bondWrapper: string;
  retireYear: number;
  yearsToRetire: number;
  inflationRate: number;
}

export function initInstruments(inputs: CalculationInputs): InstrumentBalances {
  const {
    currentYear, currentAge, retireAge, retireMonth, lifeExpectancy,
    inflation,
    ppkSalary, ppkStart, ppkRealRet,
    ikeStart, ikeMonthly, ikeRealRet, ikeFx,
    ikzeStart, ikzeMonthly, ikzeRealRet, ikzePit,
    okiStockStart, okiStockMonthly, okiStockRet,
    okiBondEtfStart, okiBondEtfMonthly, okiBondEtfRet,
    bondType, bondWrapper, bondStart, bondMonthly,
    ssStart, ssMonthly, ssRate,
    cashStart, cashMonthly, cashFxGain,
    goldStart, goldMonthly, goldRealRet,
  } = inputs;

  const inflationRate = inflation / 100;
  const ikeFxRate = ikeFx / 100;
  const ikzePitRate = ikzePit / 100;
  const ssRateHigh = ssRate / 100;
  const cashFxGainRate = cashFxGain / 100;

  const usePPK = true;
  const useIKE = ikeStart > 0 || ikeMonthly > 0;
  const useIKZE = ikzeStart > 0 || ikzeMonthly > 0;
  const useOkiStock = okiStockStart > 0 || okiStockMonthly > 0;
  const useOkiBondEtf = okiBondEtfStart > 0 || okiBondEtfMonthly > 0;
  const useTreasury = bondStart > 0 || bondMonthly > 0;
  const useSS = ssStart > 0 || ssMonthly > 0;
  const useCash = cashStart > 0 || cashMonthly > 0;
  const useGold = goldStart > 0 || goldMonthly > 0;

  const ppkRealRetRate = ppkRealRet / 100;
  const ikeRealRetRate = ikeRealRet / 100;
  const ikzeRealRetRate = ikzeRealRet / 100;
  const okiStockRetRate = okiStockRet / 100;
  const okiBondEtfRetRate = okiBondEtfRet / 100;
  const goldRealRetRate = goldRealRet / 100;

  let ppkBal = usePPK ? numOrZero(ppkStart) : 0;
  let ikeBal = useIKE ? numOrZero(ikeStart) : 0;
  if (useIKE) ikeBal *= (1 - ikeFxRate);

  let ikzeBal = useIKZE ? numOrZero(ikzeStart) : 0;
  let okiStockBal = useOkiStock ? numOrZero(okiStockStart) : 0;
  let okiBondEtfBal = useOkiBondEtf ? numOrZero(okiBondEtfStart) : 0;

  const bondSpec = BONDS_DATA[bondType] || BONDS_DATA.EDO;
  let bondBal = useTreasury ? numOrZero(bondStart) : 0;

  let ssBal = useSS ? numOrZero(ssStart) : 0;
  let cashBal = useCash ? numOrZero(cashStart) : 0;
  let goldBal = useGold ? numOrZero(goldStart) : 0;
  if (useGold) goldBal *= 0.96;

  let totalContrib = ppkBal +
    (useIKE ? numOrZero(ikeStart) : 0) +
    (useIKZE ? numOrZero(ikzeStart) : 0) +
    okiStockBal + okiBondEtfBal + bondBal + ssBal + cashBal +
    (useGold ? numOrZero(goldStart) : 0);

  let totalTaxesAndFees = (useIKE ? numOrZero(ikeStart) * ikeFxRate : 0) +
    (useGold ? numOrZero(goldStart) * 0.04 : 0);
  let totalIkzeTaxRefund = 0;

  const yearsToRetire = Math.max(1, retireAge - currentAge);
  const retireYear = currentYear + yearsToRetire;

  const ppkNom = (1 + inflationRate) * (1 + ppkRealRetRate) - 1;
  const ppkM = Math.pow(1 + ppkNom, 1 / 12) - 1;
  const ikeNom = (1 + inflationRate) * (1 + ikeRealRetRate) - 1;
  const ikeM = Math.pow(1 + ikeNom, 1 / 12) - 1;
  const ikzeNom = (1 + inflationRate) * (1 + ikzeRealRetRate) - 1;
  const ikzeM = Math.pow(1 + ikzeNom, 1 / 12) - 1;
  const okiStockM = Math.pow(1 + okiStockRetRate, 1 / 12) - 1;
  const okiBondEtfM = Math.pow(1 + okiBondEtfRetRate, 1 / 12) - 1;
  const cashM = Math.pow(1 + cashFxGainRate, 1 / 12) - 1;
  const goldNom = (1 + inflationRate) * (1 + goldRealRetRate) - 1;
  const goldM = Math.pow(1 + goldNom, 1 / 12) - 1;

  return {
    ppkBal, ikeBal, ikzeBal, okiStockBal, okiBondEtfBal, bondBal, ssBal, cashBal, goldBal,
    monthlyRates: { ppkM, ikeM, ikzeM, okiStockM, okiBondEtfM, bondM, cashM, goldM },
    monthlyContribs: {
      mPPK: 0, mIKE: 0, mIKZE: 0, mOkiStock: 0, mOkiBondEtf: 0, mBond: 0, mSS: 0, mCash: 0, mGold: 0,
    },
    totalContrib, totalTaxesAndFees, totalIkzeTaxRefund,
    useFlags: { ppk: usePPK, ike: useIKE, ikze: useIKZE, okiStock: useOkiStock, okiBondEtf: useOkiBondEtf, treasury: useTreasury, ss: useSS, cash: useCash, gold: useGold },
    bondSpec, bondWrapper, retireYear, yearsToRetire, inflationRate,
  };
}

function numOrZero(v: any): number {
  const n = parseFloat(v);
  return isNaN(n) ? 0 : n;
}