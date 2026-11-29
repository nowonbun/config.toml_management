import {describe, expect, it, vi} from 'vitest';
import fixture from '../../../tests/integration/api-responses.json';
import {ApiClient} from '../src/api';

function response(value: unknown): Response {
  return new Response(JSON.stringify(value), {status: 200});
}

describe('actual serialized Python provider → TypeScript consumer', () => {
  it('decodes open, preview, saved and backup envelopes without shape adaptation', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const api = new ApiClient(fetcher);
    fetcher.mockResolvedValueOnce(response(fixture.config));
    const opened = await api.open('picker-issued');
    expect(opened.configId).toBe(fixture.config.data.configId);
    expect(opened.fields).toHaveLength(fixture.config.data.descriptors.length);
    fetcher.mockResolvedValueOnce(response(fixture.preview));
    const checked = await api.preview(opened.configId, opened.revision, [{op: 'set', path: ['model'], value: 'fixture-after'}]);
    expect(checked.expiresAt).toBe(fixture.preview.data.expiresAt);
    fetcher.mockResolvedValueOnce(response(fixture.saved));
    const saved = await api.save(opened.configId, checked, 'test-idempotency');
    expect(saved.backupId).toBe(fixture.saved.data.backupId);
    fetcher.mockResolvedValueOnce(response(fixture.backups));
    expect(await api.backups(opened.configId)).toEqual(fixture.backups.data.items);
  });
});
