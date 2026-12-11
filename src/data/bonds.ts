// Kalkulator Emerytalny – dane obligacji skarbowe
// Przeniesione bez zmian z oryginalnej aplikacji

export interface BondSpec {
  name: string;
  y1: number;
  type: 'fixed' | 'nbp' | 'inf';
  margin: number;
  fee: number;
  desc: string;
}

export const BONDS_DATA: Record<string, BondSpec> = {
  OTS: { name: 'OTS (3-mies.)', y1: 0.0200, type: 'fixed', margin: 0.0200, fee: 0.00, desc: 'Stałe 2,00% przez 3 mies., wykup 0 zł.' },
  ROR: { name: 'ROR (1-roczne)', y1: 0.0400, type: 'nbp', margin: 0.0000, fee: 0.005, desc: '1. mies. 4,00%, potem stopa NBP (przyjęto inf.+0,5%), wykup 0,50 zł.' },
  DOR: { name: 'DOR (2-letnie)', y1: 0.0415, type: 'nbp', margin: 0.0015, fee: 0.007, desc: '1. mies. 4,15%, potem stopa NBP + 0,15%, wykup 0,70 zł.' },
  TOS: { name: 'TOS (3-letnie)', y1: 0.0440, type: 'fixed', margin: 0.0440, fee: 0.010, desc: 'Stałe 4,40% rocznie przez 3 lata, wykup 1,00 zł.' },
  COI: { name: 'COI (4-letnie)', y1: 0.0475, type: 'inf', margin: 0.0150, fee: 0.020, desc: '1. rok 4,75%, lata 2–4: inflacja + 1,50%, wykup 2,00 zł.' },
  EDO: { name: 'EDO (10-letnie)', y1: 0.0535, type: 'inf', margin: 0.0200, fee: 0.030, desc: '1. rok 5,35%, lata 2–10: inflacja + 2,00%, wykup 3,00 zł.' },
  ROS: { name: 'ROS (6-letnie 800+)', y1: 0.0500, type: 'inf', margin: 0.0200, fee: 0.020, desc: 'Tylko 800+. 1. rok 5,00%, potem inflacja + 2,00%, wykup 2,00 zł.' },
  ROD: { name: 'ROD (12-letnie 800+)', y1: 0.0560, type: 'inf', margin: 0.0250, fee: 0.030, desc: 'Tylko 800+. 1. rok 5,60%, potem inflacja + 2,50%, wykup 3,00 zł.' },
};

export function getBondSpec(code: string): BondSpec {
  return BONDS_DATA[code] || BONDS_DATA.EDO;
}

export const IKZE_LIMIT_2027 = 12039.60;