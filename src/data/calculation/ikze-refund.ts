export function calcIkzeRefund(amount: number, pit: number): number {
  const limit = 12039.60;
  const effectiveAmount = Math.min(amount, limit);
  return effectiveAmount * (pit / 100);
}