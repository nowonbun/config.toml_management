import {beforeEach, describe, expect, it, vi} from 'vitest';
import {createPinia} from 'pinia';
import {flushPromises, mount} from '@vue/test-utils';
import App from '../src/App.vue';
import {ApiClient} from '../src/api';
import type {ConfigSnapshot} from '../src/contracts';

const SNAPSHOT: ConfigSnapshot = {
  configId: 'opaque', revision: 'rev', values: {enabled: false, model: 'test'},
  schemaStatus: 'LOCAL_SCHEMA', validation: {errors: [], warnings: []},
  fields: [
    {pathSegments: ['enabled'], types: ['boolean'], description: '기능 활성화', renderer: 'boolean', sensitivity: false, editable: true},
    {pathSegments: ['model'], types: ['string'], description: '모델 이름', renderer: 'string', sensitivity: false, editable: true},
    {pathSegments: ['limit'], types: ['integer'], description: '숫자', renderer: 'integer', sensitivity: false, editable: true},
  ],
};

describe('UI-01/02/06 user interactions', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(ApiClient.prototype, 'select').mockResolvedValue('selected');
    vi.spyOn(ApiClient.prototype, 'open').mockResolvedValue(SNAPSHOT);
    vi.spyOn(ApiClient.prototype, 'backups').mockResolvedValue([]);
  });

  async function openApp() {
    const wrapper = mount(App, {global: {plugins: [createPinia()]}});
    await flushPromises();
    await wrapper.get('[data-testid="open-file"]').trigger('click');
    await flushPromises();
    return wrapper;
  }

  it('renders native file open and schema fields with optional boolean unset distinct from false', async () => {
    const wrapper = await openApp();
    expect(wrapper.text()).toContain('공식 스키마 전체 지원은 검증되지 않음');
    const boolean = wrapper.get<HTMLSelectElement>('select[aria-label="enabled 값"]');
    expect(boolean.element.value).toBe('false');
    await boolean.setValue('unset');
    expect(wrapper.text()).toContain('저장되지 않은 변경사항');
    expect(ApiClient.prototype.open).toHaveBeenCalledWith('selected');
    wrapper.unmount();
  });

  it('preserves draft when search hides a field and review is cancelled', async () => {
    const wrapper = await openApp();
    await wrapper.get('input[aria-label="model 값"]').setValue('changed');
    await wrapper.get('input[aria-label="설정 검색"]').setValue('missing');
    expect(wrapper.text()).toContain('일치하는 설정이 없습니다.');
    await wrapper.get('input[aria-label="설정 검색"]').setValue('');
    expect(wrapper.get<HTMLInputElement>('input[aria-label="model 값"]').element.value).toBe('changed');
    wrapper.unmount();
  });

  it('shows unverified config read-only without invented schema fields', async () => {
    vi.spyOn(ApiClient.prototype, 'open').mockResolvedValue({...SNAPSHOT, schemaStatus: 'UNVERIFIED', fields: []});
    const wrapper = await openApp();
    expect(wrapper.text()).toContain('읽기 전용');
    expect(wrapper.find('input[aria-label="model 값"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="review"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('registers explicitly scoped native selections in session and compares distinct snapshots', async () => {
    const second = {...SNAPSHOT, configId: 'second', displayPath: 'C:/work/project/.codex/config.toml', values: {enabled: true, model: ''}};
    const open = vi.spyOn(ApiClient.prototype, 'open').mockResolvedValueOnce(SNAPSHOT).mockResolvedValueOnce(second);
    vi.spyOn(ApiClient.prototype, 'read').mockResolvedValue(SNAPSHOT);
    const wrapper = mount(App, {global: {plugins: [createPinia()]}});
    await flushPromises();
    await wrapper.get('[data-testid="choose-global"]').trigger('click');
    await flushPromises();
    const dashboard = wrapper.findAll('nav button').find(button => button.text().includes('대시보드'));
    await dashboard?.trigger('click');
    await wrapper.get('[data-testid="choose-project"]').trigger('click');
    await flushPromises();
    expect(open).toHaveBeenCalledTimes(2);
    const dashboardAfterOpen = wrapper.findAll('nav button').find(button => button.text().includes('대시보드'));
    await dashboardAfterOpen?.trigger('click');
    expect(wrapper.text()).toContain('세션 메모리만');
    expect(wrapper.text()).toContain('1개 등록');
    const compare = wrapper.findAll('nav button').find(button => button.text().includes('설정 비교'));
    await compare?.trigger('click');
    await flushPromises();
    const select = wrapper.get<HTMLSelectElement>('select[aria-label="비교 대상"]');
    await select.setValue('opaque');
    await flushPromises();
    expect(wrapper.text()).toContain('상속/병합 결과는 계산하지 않습니다');
    expect(wrapper.text()).toContain('model');
    expect(wrapper.text()).toContain('test');
    expect(wrapper.text()).toContain('false');
    wrapper.unmount();
  });

  it('preserves invalid local text when dirty confirmation is declined and when the native picker is cancelled', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const wrapper = await openApp();
    const field = wrapper.get<HTMLInputElement>('input[aria-label="model 값"]');
    await field.setValue('incomplete');
    await wrapper.get('nav button[aria-label*="대시보드"]').trigger('click');
    await wrapper.get('[data-testid="choose-global"]').trigger('click');
    expect(wrapper.get<HTMLInputElement>('input[aria-label="model 값"]').element.value).toBe('incomplete');
    expect(confirm).toHaveBeenCalled();
    wrapper.unmount();
  });

  it('preserves invalid field text when opening another file is cancelled after confirmation', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const select = vi.spyOn(ApiClient.prototype, 'select').mockResolvedValueOnce('selected').mockResolvedValueOnce(undefined);
    const wrapper = mount(App, {global: {plugins: [createPinia()]}});
    await flushPromises(); await wrapper.get('[data-testid="open-file"]').trigger('click'); await flushPromises();
    await wrapper.get('input[aria-label="limit 값"]').setValue('not-number');
    await wrapper.get('nav button[aria-label*="대시보드"]').trigger('click');
    await wrapper.get('[data-testid="choose-global"]').trigger('click'); await flushPromises();
    expect(select).toHaveBeenCalledTimes(2);
    expect(wrapper.get<HTMLInputElement>('input[aria-label="limit 값"]').element.value).toBe('not-number');
    wrapper.unmount();
  });

  it('restores selected target and keeps draft when switching target read fails', async () => {
    vi.spyOn(ApiClient.prototype, 'open').mockResolvedValueOnce(SNAPSHOT).mockResolvedValueOnce({...SNAPSHOT, configId: 'second'});
    const read = vi.spyOn(ApiClient.prototype, 'read').mockRejectedValue(new Error('unavailable'));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const wrapper = mount(App, {global: {plugins: [createPinia()]}});
    await flushPromises();
    await wrapper.get('[data-testid="choose-global"]').trigger('click'); await flushPromises();
    await wrapper.get('nav button[aria-label*="대시보드"]').trigger('click');
    await wrapper.get('[data-testid="choose-project"]').trigger('click'); await flushPromises();
    await wrapper.get('input[aria-label="model 값"]').setValue('draft survives');
    const picker = wrapper.get<HTMLSelectElement>('select[aria-label="등록된 대상 전환"]');
    await picker.setValue('opaque'); await flushPromises();
    expect(confirm).toHaveBeenCalled();
    expect(read).toHaveBeenCalledWith('opaque');
    expect(picker.element.value).toBe('second');
    expect(wrapper.get<HTMLInputElement>('input[aria-label="model 값"]').element.value).toBe('draft survives');
    wrapper.unmount();
  });

  it('invalid local input invalidates an older review and blocks save even after navigation', async () => {
    vi.spyOn(ApiClient.prototype, 'preview').mockResolvedValue({
      previewId: 'checked', baseRevision: 'rev', patchHash: 'hash', expiresAt: 4102444800,
      maskedDiff: [], errors: [], warnings: [],
    });
    const save = vi.spyOn(ApiClient.prototype, 'save');
    const wrapper = await openApp();
    await wrapper.get('input[aria-label="model 값"]').setValue('changed');
    await wrapper.get('[data-testid="review"]').trigger('click');
    await flushPromises();
    const back = wrapper.findAll('button').find(button => button.text() === '편집으로 돌아가기');
    await back?.trigger('click');
    await wrapper.get('input[aria-label="limit 값"]').setValue('not-number');
    const reviewMenu = wrapper.findAll('nav button').find(button => button.text().includes('변경 검토'));
    await reviewMenu?.trigger('click');
    expect(wrapper.text()).toContain('유효한 검토가 없습니다.');
    const commit = wrapper.findAll('button').find(button => button.text() === '백업 후 저장 확정');
    expect(commit?.attributes('disabled')).toBeDefined();
    expect(save).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('routes MCP changes through the shared review and explicit backup-before-save flow', async () => {
    const mcpSnapshot: ConfigSnapshot = {...SNAPSHOT, values:{mcp_servers:{'alpha.beta':{command:'node',args:['server.js']}}},mcp:{editable:true,fields:[{pathSegments:['command'],types:['string'],description:'Command',renderer:'string',sensitivity:false,editable:true}]}};
    vi.spyOn(ApiClient.prototype,'open').mockResolvedValue(mcpSnapshot);
    const preview=vi.spyOn(ApiClient.prototype,'preview').mockResolvedValue({previewId:'mcp-preview',baseRevision:'rev',patchHash:'hash',expiresAt:4102444800,maskedDiff:[],errors:[],warnings:[]});
    const save=vi.spyOn(ApiClient.prototype,'save').mockResolvedValue({revision:'rev-next',backupId:'backup',warnings:[]});
    vi.spyOn(ApiClient.prototype,'read').mockResolvedValue({...mcpSnapshot,revision:'rev-next'});
    vi.stubGlobal('prompt',()=> 'renamed.server');
    const wrapper=await openApp();
    await wrapper.get('nav button[aria-label*="MCP 서버"]').trigger('click');
    await wrapper.get('select[aria-label="MCP 서버 선택"]').setValue('alpha.beta');
    await wrapper.findAll('button').find(button=>button.text()==='이름 변경')!.trigger('click');
    expect(preview).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="mcp-review"]').trigger('click');
    await flushPromises();
    expect(preview).toHaveBeenCalledWith('opaque','rev',[{op:'rename',path:['mcp_servers','alpha.beta'],name:'renamed.server'}]);
    expect(save).not.toHaveBeenCalled();
    await wrapper.findAll('button').find(button=>button.text()==='백업 후 저장 확정')!.trigger('click');
    await flushPromises();
    expect(save).toHaveBeenCalledTimes(1);
    expect(mcpSnapshot.values.mcp_servers).toEqual({'alpha.beta':{command:'node',args:['server.js']}});
    wrapper.unmount();
  });
});
