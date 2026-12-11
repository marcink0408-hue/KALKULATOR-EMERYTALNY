export function calcRetireDate(birthDate: string, retireAge: number, retireMonth: number, currentYear: number, currentAge: number): Date {
  let target: Date;
  if (birthDate) {
    const birth = new Date(birthDate);
    const retireYear = birth.getFullYear() + retireAge;
    target = new Date(retireYear, retireMonth - 1, 1, 0, 0, 0);
  } else {
    const birthYear = currentYear - currentAge;
    const retireYear = birthYear + retireAge;
    target = new Date(retireYear, retireMonth - 1, 1, 0, 0, 0);
  }
  return target;
}

export function updateRetireCounter(target: Date): {
  years: number; months: number; days: number;
  hours: number; minutes: number; seconds: number;
  isRetired: boolean; dateStr: string;
} {
  const now = new Date();
  const dateStr = target.toLocaleDateString('pl-PL', {
    year: 'numeric', month: 'long', day: 'numeric'
  });

  const diff = target.getTime() - now.getTime();

  if (diff <= 0) {
    return {
      years: 0, months: 0, days: 0,
      hours: 0, minutes: 0, seconds: 0,
      isRetired: true, dateStr,
    };
  }

  const totalSec = Math.floor(diff / 1000);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const totalHour = Math.floor(totalMin / 60);
  const hour = totalHour % 24;
  const totalDays = Math.floor(totalHour / 24);

  let years = target.getFullYear() - now.getFullYear();
  let months = target.getMonth() - now.getMonth();
  let days = target.getDate() - now.getDate();
  if (days < 0) {
    months--;
    const prevMonth = new Date(target.getFullYear(), target.getMonth(), 0);
    days += prevMonth.getDate();
  }
  if (months < 0) { years--; months += 12; }
  if (years < 0) years = 0;

  return {
    years, months, days,
    hours: hour, minutes: min, seconds: sec,
    isRetired: false, dateStr,
  };
}