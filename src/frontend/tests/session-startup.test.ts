import {afterEach, describe, expect, it, vi} from 'vitest';
import {createPinia} from 'pinia';
import {flushPromises, mount} from '@vue/test-utils';
import App from '../src/App.vue';
import {ApiClient} from '../src/api';

describe('auth-free local startup', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('makes the dashboard available immediately from a bare URL without a session request', async () => {
    window.history.replaceState(null, '', '/');
    const fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetcher);
    const wrapper = mount(App, {global: {plugins: [createPinia()]}});
    await flushPromises();
    expect(wrapper.get('[data-testid="open-file"]').attributes('disabled')).toBeUndefined();
    expect(wrapper.text()).toContain('로컬 인증 없음');
    expect(fetcher).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('calls the browser fetch function with its required global receiver', async () => {
    const browserFetch = vi.fn(function (this: unknown) {
      if (this !== globalThis) throw new TypeError('Illegal invocation');
      return Promise.resolve(new Response(JSON.stringify({data: {status: 'cancelled'}, requestId: 'r'})));
    });
    vi.stubGlobal('fetch', browserFetch);
    const api = new ApiClient();

    await expect(api.select()).resolves.toBeUndefined();
    expect(browserFetch).toHaveBeenCalledOnce();
  });

  it('sends direct local requests without cookies or CSRF headers', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({data: {status: 'cancelled'}, requestId: 'r'})),
    );
    await expect(new ApiClient(fetcher).select()).resolves.toBeUndefined();
    expect(fetcher).toHaveBeenCalledWith('/api/v1/dialogs/open', expect.objectContaining({
      method: 'POST', credentials: 'omit',
      headers: {'Accept': 'application/json', 'Content-Type': 'application/json'},
    }));
  });
});
