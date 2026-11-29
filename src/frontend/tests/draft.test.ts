import {beforeEach, describe, expect, it, vi} from 'vitest';
import {createPinia, setActivePinia} from 'pinia';
import {reactive} from 'vue';
import {useDraftStore} from '../src/draft';
import type {ConfigGateway, ConfigSnapshot, Preview} from '../src/contracts';

const SNAPSHOT: ConfigSnapshot = {
  configId: 'opaque-id', revision: 'rev-1', values: {}, schemaStatus: 'verified',
  fields: [], validation: {errors: [], warnings: []},
};
const PREVIEW: Preview = {
  previewId: 'preview', baseRevision: 'rev-1', patchHash: 'hash',
  expiresAt: 4102444800, maskedDiff: [], errors: [], warnings: [],
};

function gateway(): ConfigGateway {
  return {
    preview: vi.fn().mockResolvedValue(PREVIEW),
    save: vi.fn().mockResolvedValue({revision: 'rev-2', backupId: 'backup', warnings: []}),
    read: vi.fn().mockResolvedValue({...SNAPSHOT, revision: 'rev-2'}),
  };
}

describe('UI-02/06 draft safety', () => {
  beforeEach(() => { setActivePinia(createPinia()); });

  it('ST-UI-02-03-C keeps dirty edits when leaving is cancelled', () => {
    const store = useDraftStore();
    store.load(SNAPSHOT);
    store.edit({op: 'set', path: ['enabled'], value: false});
    const confirm = vi.fn().mockReturnValue(false);
    expect(store.dirty).toBe(true);
    expect(store.mayLeave(confirm)).toBe(false);
    expect(store.operations[0]).toEqual({op: 'set', path: ['enabled'], value: false});
  });

  it('ST-UI-02-03-N distinguishes false, zero, empty and unset', () => {
    const store = useDraftStore();
    store.load(SNAPSHOT);
    for (const value of [false, 0, '']) {
      store.edit({op: 'set', path: ['a.b'], value});
      expect(store.operations).toEqual([{op: 'set', path: ['a.b'], value}]);
    }
    store.edit({op: 'unset', path: ['a.b']});
    expect(store.operations).toEqual([{op: 'unset', path: ['a.b']}]);
  });

  it('preserves ordered MCP rename and field operations as distinct preview operations', () => {
    const store = useDraftStore();
    store.load(SNAPSHOT);
    store.edit({op: 'set', path: ['mcp_servers', 'alpha.beta', 'command'], value: 'node'});
    store.edit({op: 'rename', path: ['mcp_servers', 'alpha.beta'], name: 'renamed'});
    store.edit({op: 'set', path: ['mcp_servers', 'renamed', 'url'], value: 'https://local.test'});
    expect(store.operations).toEqual([
      {op: 'set', path: ['mcp_servers', 'alpha.beta', 'command'], value: 'node'},
      {op: 'rename', path: ['mcp_servers', 'alpha.beta'], name: 'renamed'},
      {op: 'set', path: ['mcp_servers', 'renamed', 'url'], value: 'https://local.test'},
    ]);
  });

  it('never sends an unchanged secret marker as a new value', () => {
    const store = useDraftStore();
    store.load(SNAPSHOT);
    expect(() => { store.edit({op: 'set', path: ['token'], value: {kind: 'secret', unchanged: true}}); }).toThrow();
    expect(store.operations).toEqual([]);
  });

  it('invalidates preview when the reviewed draft changes', async () => {
    const store = useDraftStore();
    const api = gateway();
    store.load(SNAPSHOT);
    store.edit({op: 'set', path: ['model'], value: 'test'});
    expect(await store.review(api)).toBe(true);
    expect(store.preview?.previewId).toBe('preview');
    store.edit({op: 'set', path: ['model'], value: 'other'});
    expect(store.preview).toBeUndefined();
    expect(await store.save(api)).toBe(false);
    expect(api.save).not.toHaveBeenCalled();
  });

  it('ST-UI-06-02-F preserves draft after conflict or failed save', async () => {
    const store = useDraftStore();
    const api = gateway();
    vi.mocked(api.save).mockRejectedValue(new Error('REVISION_CONFLICT'));
    store.load(SNAPSHOT);
    store.edit({op: 'set', path: ['model'], value: 'test'});
    await store.review(api);
    expect(await store.save(api)).toBe(false);
    expect(store.dirty).toBe(true);
    expect(store.operations).toHaveLength(1);
    expect(store.error).toContain('저장');
  });

  it('prevents double-click writes and clears draft only after successful save', async () => {
    const store = useDraftStore();
    const api = gateway();
    let resolveSave: ((value: {revision: string; backupId: string; warnings: unknown[]}) => void)|undefined;
    vi.mocked(api.save).mockImplementation(() => new Promise((resolve) => { resolveSave = resolve; }));
    store.load(SNAPSHOT);
    store.edit({op: 'set', path: ['model'], value: 'test'});
    await store.review(api);
    const first = store.save(api);
    expect(await store.save(api)).toBe(false);
    expect(api.save).toHaveBeenCalledTimes(1);
    resolveSave?.({revision: 'rev-2', backupId: 'backup', warnings: []});
    expect(await first).toBe(true);
    expect(store.dirty).toBe(false);
  });

  it('accepts nested reactive form values without structuredClone proxy errors', () => {
    const store = useDraftStore();
    store.load(SNAPSHOT);
    const value = reactive({path: ['my.server'], value: {args: ['one']}});
    expect(() => { store.edit({op: 'set', path: value.path, value: value.value}); }).not.toThrow();
    value.value.args.push('two');
    expect(store.operations).toEqual([{op: 'set', path: ['my.server'], value: {args: ['one']}}]);
  });

  it('blocks further editing if file save succeeds but reread fails', async () => {
    const store = useDraftStore();
    const api = gateway();
    vi.mocked(api.read).mockRejectedValue(new Error('READ_FAILED'));
    store.load(SNAPSHOT);
    store.edit({op: 'set', path: ['model'], value: 'test'});
    await store.review(api);
    expect(await store.save(api)).toBe(true);
    store.edit({op: 'set', path: ['model'], value: 'stale'});
    expect(store.operations).toEqual([]);
    expect(await store.review(api)).toBe(false);
    expect(store.error).toContain('저장되었으나');
  });
});
