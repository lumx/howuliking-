// Selects the input only. Authorization comes from Kratos and the API's group check.
export function isReviewAddress(address?: string) {
  return typeof address === 'string' && /^(host|voter|outsider|deletion)-[0-9a-f]{12}@review\.howuliking\.test$/i.test(address.trim());
}

export function validReviewPassword(value: string) {
  return /^[A-Za-z0-9_-]{32}$/.test(value);
}
