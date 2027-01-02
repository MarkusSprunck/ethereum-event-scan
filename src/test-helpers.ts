// Shared test helpers for the test suite

export function makeRoute(params: any) {
  return { queryParams: { subscribe: (fn: any) => fn(params) } } as any;
}

export function normalizeUrlSafeBase64ToBuffer(urlSafe: string) {
  let std = urlSafe.replace(/-/g, '+').replace(/_/g, '/');
  const pad = (4 - (std.length % 4)) % 4;
  std += '='.repeat(pad);
  return Buffer.from(std, 'base64');
}

