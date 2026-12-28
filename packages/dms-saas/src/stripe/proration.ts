const MS_PER_SECOND = 1000;

export function nowInStripeSeconds(): number {
  return Math.floor(Date.now() / MS_PER_SECOND);
}
