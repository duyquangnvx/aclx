export type Api = { close(id: string): Promise<{ id: string; closed: boolean }>; reopen(id: string): Promise<{ id: string }> };
export type Db = { query(sql: string): Promise<unknown[]> };
export function makeApi(baseUrl: string, token: string): Api {
  return { async close(id) { return { id: `${baseUrl}${token}${id}`, closed: true }; }, async reopen(id) { return { id }; } };
}
export function makeDb(url: string): Db { return { async query() { return [url]; } }; }
