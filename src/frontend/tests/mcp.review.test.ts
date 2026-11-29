import {beforeEach, describe, expect, it, vi} from 'vitest';
import {mount, type VueWrapper} from '@vue/test-utils';
import {createPinia, setActivePinia} from 'pinia';
import McpEditor from '../src/McpEditor.vue';
import {useDraftStore} from '../src/draft';
import type {ConfigSnapshot, FieldDescriptor, Operation} from '../src/contracts';

const fields: FieldDescriptor[] = [
  {pathSegments: ['command'], types: ['string'], description: 'command', renderer: 'string', sensitivity: false, editable: true},
  {pathSegments: ['url'], types: ['string'], description: 'url', renderer: 'string', sensitivity: false, editable: true},
  {pathSegments: ['enabled'], types: ['boolean'], description: 'enabled', renderer: 'boolean', sensitivity: false, editable: true},
  {pathSegments: ['api_key'], types: ['string'], description: 'secret', renderer: 'string', sensitivity: true, editable: true},
  {pathSegments: ['env'], types: ['object'], description: 'env', renderer: 'object', sensitivity: true, editable: true, additionalPropertyTypes: ['string']},
];

function freezeDeep<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value as Record<string, unknown>).forEach(freezeDeep);
  }
  return value;
}

function snapshot(servers: Record<string, unknown>, mcp = {editable: true, fields}): ConfigSnapshot {
  return freezeDeep({
    configId: 'config', revision: 'revision', values: {mcp_servers: servers},
    schemaStatus: 'LOCAL_SCHEMA', fields: [], mcp,
    validation: {errors: [], warnings: []},
  });
}

function editor(store: ReturnType<typeof useDraftStore>): VueWrapper {
  return mount(McpEditor, {props: {
    snapshot: store.snapshot!, operations: store.operations, disabled: false,
  }, attrs: {onEdit: (operation: Operation) => store.edit(operation)}});
}

describe('MCP draft projection review', () => {
  beforeEach(() => { setActivePinia(createPinia()); });

  it('projects add, field set/unset and server deletion without mutating the frozen original', async () => {
    const original = snapshot({alpha: {command: 'old', enabled: true}});
    const store = useDraftStore(); store.load(original);
    store.edit({op: 'set', path: ['mcp_servers', 'alpha', 'command'], value: 'new'});
    store.edit({op: 'unset', path: ['mcp_servers', 'alpha', 'enabled']});
    store.edit({op: 'set', path: ['mcp_servers', 'beta.server'], value: {command: 'node'}});
    let wrapper = editor(store);
    expect(wrapper.findAll('option').map(option => option.text())).toContain('beta.server');
    await wrapper.get('[aria-label="MCP 서버 선택"]').setValue('alpha');
    expect((wrapper.get('[aria-label="command 값"]').element as HTMLInputElement).value).toBe('new');
    expect(wrapper.text()).toContain('미설정');
    wrapper.unmount();
    store.edit({op: 'unset', path: ['mcp_servers', 'alpha']});
    wrapper = editor(store);
    expect(wrapper.findAll('option').map(option => option.text())).not.toContain('alpha');
    expect((original.values.mcp_servers as Record<string, Record<string, unknown>>).alpha.command).toBe('old');
    expect((original.values.mcp_servers as Record<string, Record<string, unknown>>).alpha.enabled).toBe(true);
    expect(store.operations).toHaveLength(4);
  });

  it('keeps set→clone→set chronological while projecting the cloned earlier value', async () => {
    const store = useDraftStore(); store.load(snapshot({alpha: {command: 'initial'}}));
    store.edit({op: 'set', path: ['mcp_servers', 'alpha', 'command'], value: 'x'});
    store.edit({op: 'clone', path: ['mcp_servers', 'alpha'], name: 'beta'});
    store.edit({op: 'set', path: ['mcp_servers', 'alpha', 'command'], value: 'y'});
    expect(store.operations).toEqual([
      {op: 'set', path: ['mcp_servers', 'alpha', 'command'], value: 'x'},
      {op: 'clone', path: ['mcp_servers', 'alpha'], name: 'beta'},
      {op: 'set', path: ['mcp_servers', 'alpha', 'command'], value: 'y'},
    ]);
    const wrapper = editor(store);
    await wrapper.get('[aria-label="MCP 서버 선택"]').setValue('beta');
    expect((wrapper.get('[aria-label="command 값"]').element as HTMLInputElement).value).toBe('x');
    await wrapper.get('[aria-label="MCP 서버 선택"]').setValue('alpha');
    expect((wrapper.get('[aria-label="command 값"]').element as HTMLInputElement).value).toBe('y');
  });

  it('treats dotted and prototype-like names as literal keys without prototype mutation', async () => {
    const original = snapshot(Object.fromEntries([
      ['alpha.beta', {command: 'node'}],
      ['__proto__', {command: 'safe'}],
    ]));
    const store = useDraftStore(); store.load(original);
    store.edit({op: 'set', path: ['mcp_servers', 'alpha.beta', 'env', '__proto__'], value: 'literal'});
    store.edit({op: 'set', path: ['mcp_servers', '__proto__', 'env', '__proto__', 'polluted'], value: 'nope'});
    store.edit({op: 'set', path: ['mcp_servers', 'constructor'], value: {command: 'node'}});
    const wrapper = editor(store);
    const options = wrapper.findAll('option').map(option => option.text());
    expect(options).toContain('alpha.beta');
    expect(options).toContain('__proto__');
    expect(options).toContain('constructor');
    await wrapper.get('[aria-label="MCP 서버 선택"]').setValue('__proto__');
    expect((wrapper.get('[aria-label="command 값"]').element as HTMLInputElement).value).toBe('safe');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(store.operations[0].path).toEqual(['mcp_servers', 'alpha.beta', 'env', '__proto__']);
    expect(store.operations[1].path).toEqual(['mcp_servers', '__proto__', 'env', '__proto__', 'polluted']);
  });

  it('keeps unsupported metadata read-only and emits no edit', async () => {
    const store = useDraftStore();
    store.load(snapshot({alpha: {command: 'node'}}, {editable: false, fields}));
    const wrapper = editor(store);
    await wrapper.get('[aria-label="MCP 서버 선택"]').setValue('alpha');
    expect((wrapper.get('[aria-label="command 값"]').element as HTMLInputElement).disabled).toBe(true);
    expect(wrapper.emitted('edit')).toBeUndefined();
    expect(store.operations).toEqual([]);
  });

  it('cancelling transport conversion keeps operations; accepting removes only known transport fields', async () => {
    const store = useDraftStore();
    store.load(snapshot({alpha: {command: 'node', args: ['server.js'], url: 'https://old.test', unknown: 'preserve'}}));
    store.edit({op: 'set', path: ['model'], value: 'prior'});
    const wrapper = editor(store);
    await wrapper.get('[aria-label="MCP 서버 선택"]').setValue('alpha');
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    vi.stubGlobal('confirm', confirm);
    await wrapper.get('[aria-label="MCP 전송 방식"]').setValue('http');
    expect(store.operations).toEqual([{op: 'set', path: ['model'], value: 'prior'}]);
    await wrapper.get('[aria-label="MCP 전송 방식"]').setValue('http');
    expect(store.operations.slice(1)).toEqual([
      {op: 'unset', path: ['mcp_servers', 'alpha', 'command']},
      {op: 'unset', path: ['mcp_servers', 'alpha', 'args']},
      {op: 'set', path: ['mcp_servers', 'alpha', 'url'], value: ''},
    ]);
    expect((store.snapshot!.values.mcp_servers as Record<string, Record<string, unknown>>).alpha.unknown).toBe('preserve');
    vi.unstubAllGlobals();
  });

  it('keeps rename/clone capabilities when the field filter matches nothing and excludes masked secrets on clone', async () => {
    const store = useDraftStore();
    store.load(snapshot({alpha: {command: 'node', api_key: {redacted: true, unchanged: true}, env: {redacted: true, unchanged: true}}}));
    const wrapper = editor(store);
    await wrapper.get('[aria-label="MCP 서버 선택"]').setValue('alpha');
    await wrapper.get('[aria-label="MCP 필드 검색"]').setValue('no-match');
    vi.stubGlobal('prompt', () => 'beta');
    await wrapper.findAll('button').find(button => button.text() === '복제')!.trigger('click');
    expect(store.operations).toEqual([{op: 'clone', path: ['mcp_servers', 'alpha'], name: 'beta'}]);
    await wrapper.get('[aria-label="MCP 서버 선택"]').setValue('beta');
    expect((wrapper.get('[aria-label="command 값"]').element as HTMLInputElement).value).toBe('node');
    expect(wrapper.text()).not.toContain('redacted');
    vi.unstubAllGlobals();
  });
});
