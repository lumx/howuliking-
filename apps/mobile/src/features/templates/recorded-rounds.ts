export function recordedRounds(count: number) {
  if (!count) return 'No recorded rounds yet';
  return count.toLocaleString() + (count === 1 ? ' recorded round' : ' recorded rounds');
}
