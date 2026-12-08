import { expect, jest } from '@jest/globals';
import { Configuration } from '@howuliking/api-client';

type Exchange = {
  method: string;
  path: string;
  requestBody?: unknown;
  response: { status: number; body: unknown; headers?: Record<string, string> };
};

export function scriptedApi(...exchanges: Exchange[]) {
  const basePath = 'https://api.example.test';
  let index = 0;
  let unexpected: string | undefined;
  const fetchApi = jest.fn(async (url: string, init?: RequestInit) => {
    const exchange = exchanges[index++];
    if (!exchange || url !== basePath + exchange.path || (init?.method ?? 'GET') !== exchange.method) {
      unexpected = (init?.method ?? 'GET') + ' ' + url;
      throw new Error('Unexpected API request ' + unexpected);
    }
    if (exchange.requestBody !== undefined) {
      expect(JSON.parse(String(init?.body))).toEqual(exchange.requestBody);
    }
    return new Response(JSON.stringify(exchange.response.body), {
      status: exchange.response.status,
      headers: { 'Content-Type': 'application/json', ...exchange.response.headers },
    });
  });
  return {
    configuration: new Configuration({ basePath, fetchApi }),
    verify() {
      expect(unexpected).toBeUndefined();
      expect(fetchApi).toHaveBeenCalledTimes(exchanges.length);
    },
  };
}
