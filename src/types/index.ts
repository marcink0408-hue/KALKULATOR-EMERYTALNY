// Kalkulator Emerytalny – typy TypeScript

export interface InstrumentState {
  id: string;
  name: string;
  checked: boolean;
}

export interface CalculationInputs {
  birthDate: string;
  gender: 'M' | 'K';
  currentYear: number;
  currentAge: number;
  retireAge: number;
  retireMonth: number;
  lifeExpectancy: number;
  inflation: number;
  targetNet: number;
  zusNet: number;
  payoutMode: 'installments' | 'lumpsum';
  ppkSalary: number;
  ppkStart: number;
  ppkRealRet: number;
  ikeStart: number;
  ikeMonthly: number;
  ikeRealRet: number;
  ikeFx: number;
  ikzeStart: number;
  ikzeMonthly: number;
  ikzeRealRet: number;
  ikzePit: number;
  okiStockStart: number;
  okiStockMonthly: number;
  okiStockRet: number;
  okiBondEtfStart: number;
  okiBondEtfMonthly: number;
  okiBondEtfRet: number;
  bondType: string;
  bondWrapper: 'oki25' | 'standard';
  bondStart: number;
  bondMonthly: number;
  ssStart: number;
  ssMonthly: number;
  ssRate: number;
  cashStart: number;
  cashMonthly: number;
  cashFxGain: number;
  goldStart: number;
  goldMonthly: number;
  goldRealRet: number;
}

export interface InstrumentBalance {
  id: string;
  balance: number;
  monthlyContrib: number;
}

export interface CalculationResult {
  finalNom: number;
  finalReal: number;
  totalPension: number;
  monthlyPrivateReal: number;
  totalContrib: number;
  totalTaxesAndFees: number;
  netProfit: number;
  totalIkzeTaxRefund: number;
  labels: string[];
  cContrib: number[];
  cNomTotal: number[];
  cRealTotal: number[];
  cNetProfit: number[];
}

export interface VariantEntry {
  id: string;
  user: string;
  name: string;
  state: CalculationInputs;
  summary: CalculationResult;
  savedAt: string;
  uid?: string;
  email?: string;
}

export interface FirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
}

export interface DatabaseConfig {
  databaseURL: string;
}