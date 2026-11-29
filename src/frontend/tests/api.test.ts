import {describe, expect, it, vi} from 'vitest';
import {ApiClient} from '../src/api';

describe('local API transport', () => {
  it('sends API calls without browser credentials or CSRF metadata', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({data: {status: 'cancelled'}, requestId: 'r'})));
    const api = new ApiClient(fetcher);
    expect(await api.select()).toBeUndefined();
    expect(fetcher).toHaveBeenCalledWith('/api/v1/dialogs/open', expect.objectContaining({
      method: 'POST', credentials: 'omit', headers: {'Accept': 'application/json', 'Content-Type': 'application/json'},
    }));
  });

  it('rejects malformed response instead of treating it as successful config', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({data: {}, requestId: 'r'})));
    await expect(new ApiClient(fetcher).read('opaque')).rejects.toThrow('INVALID_RESPONSE');
    expect(fetcher).toHaveBeenCalledWith('/api/v1/configs/opaque', expect.objectContaining({
      method: 'GET', credentials: 'omit', headers: {'Accept': 'application/json'},
    }));
  });

  it('decodes the actual provider descriptor and unix-seconds preview contract', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({data: {
      configId: 'opaque', revision: 'rev', displayPath: 'C:/fixture/config.toml', values: {enabled: false}, schemaStatus: 'LOCAL_SCHEMA',
      descriptors: [{pathSegments: ['enabled'], types: ['boolean'], description: '', renderer: 'boolean', sensitivity: false, editable: true}],
      validation: {errors: [], warnings: ['OFFICIAL_SCHEMA_COVERAGE_UNVERIFIED']},
    }, requestId: 'r'})));
    const api = new ApiClient(fetcher);
    expect((await api.read('opaque')).fields[0].pathSegments).toEqual(['enabled']);
    fetcher.mockResolvedValueOnce(new Response(JSON.stringify({data: {
      previewId: 'preview', baseRevision: 'rev', patchHash: 'hash', expiresAt: 4102444800,
      maskedDiff: [], errors: [], warnings: [],
    }, requestId: 'r'})));
    expect((await api.preview('opaque', 'rev', [])).expiresAt).toBe(4102444800);
  });
});
