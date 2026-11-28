import type { ScreensPayload, ScreenDocument } from './types';

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return (await response.json()) as T;
}

export function fetchScreens(): Promise<ScreensPayload> {
  return fetchJson<ScreensPayload>('/api/screens');
}

export function fetchScreen(id: string): Promise<ScreenDocument> {
  return fetchJson<ScreenDocument>(`/api/screen?id=${encodeURIComponent(id)}`);
}
