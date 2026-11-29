import {beforeEach, describe, expect, it, vi} from 'vitest';
import {createPinia} from 'pinia';
import {flushPromises, mount} from '@vue/test-utils';
import App from '../src/App.vue';
import {ApiClient} from '../src/api';
import type {ConfigSnapshot} from '../src/contracts';

function snapshot(configId: string, values: Record<string, unknown>, displayPath = `C:/work/${configId}/.codex/config.toml`): ConfigSnapshot {
  const fields = Object.entries(values).filter(([, value]) => typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number').map(([key, value]) => ({
    pathSegments: [key], types: [typeof value === 'boolean' ? 'boolean' : typeof value === 'number' ? 'integer' : 'string'],
    description: key, renderer: typeof value === 'boolean' ? 'boolean' : typeof value === 'number' ? 'integer' : 'string',
    sensitivity: false, editable: true,
  }));
  return {configId, revision: `rev-${configId}`, displayPath, values, schemaStatus: 'LOCAL_SCHEMA', fields,
    validation: {errors: [], warnings: []}};
}

describe('session target and compare regressions', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(ApiClient.prototype, 'select').mockResolvedValue('selection');
  });

  async function navigateDashboard(wrapper: ReturnType<typeof mount>) {
    const button = wrapper.findAll('nav button').find(item => item.text().includes('대시보드'));
    await button?.trigger('click');
  }

  async function navigateCompare(wrapper: ReturnType<typeof mount>) {
    const button = wrapper.findAll('nav button').find(item => item.text().includes('설정 비교'));
    await button?.trigger('click');
  }

  async function registerProject(wrapper: ReturnType<typeof mount>) {
    await navigateDashboard(wrapper);
    await wrapper.get('[data-testid="choose-project"]').trigger('click');
    await flushPromises();
  }

  it('compares typed scalar values and distinguishes empty from missing', async () => {
    const left = snapshot('left', {number: 1, boolean: false, empty: ''});
    const right = snapshot('right', {number: '1', boolean: 'false'});
    vi.spyOn(ApiClient.prototype, 'open').mockResolvedValueOnce(left).mockResolvedValueOnce(right);
    vi.spyOn(ApiClient.prototype, 'read').mockResolvedValue(left);
    const wrapper = mount(App, {global: {plugins: [createPinia()]}});
    await flushPromises();
    await wrapper.get('[data-testid="choose-project"]').trigger('click'); await flushPromises();
    await registerProject(wrapper);
    await navigateCompare(wrapper);
    await wrapper.get<HTMLSelectElement>('select[aria-label="비교 대상"]').setValue('left'); await flushPromises();
    const rows = wrapper.findAll('table tbody tr').map(row => row.text());
    expect(rows).toHaveLength(3);
    expect(rows.join('\n')).toContain('["number"]');
    expect(rows.join('\n')).toContain('["boolean"]');
    expect(rows.join('\n')).toContain('["empty"]');
    expect(new Set(rows).size).toBe(3);
    wrapper.unmount();
  });

  it('keeps literal dotted keys distinct from nested path segments', async () => {
    const left = snapshot('left', {'a.b': 'literal'});
    const right = snapshot('right', {a: {b: 'nested'}});
    vi.spyOn(ApiClient.prototype, 'open').mockResolvedValueOnce(left).mockResolvedValueOnce(right);
    vi.spyOn(ApiClient.prototype, 'read').mockResolvedValue(left);
    const wrapper = mount(App, {global: {plugins: [createPinia()]}});
    await flushPromises();
    await wrapper.get('[data-testid="choose-project"]').trigger('click'); await flushPromises();
    await registerProject(wrapper);
    await navigateCompare(wrapper);
    await wrapper.get<HTMLSelectElement>('select[aria-label="비교 대상"]').setValue('left'); await flushPromises();
    const paths = wrapper.findAll('table tbody tr td:first-child').map(cell => cell.text());
    expect(paths.sort()).toEqual(['["a.b"]', '["a","b"]'].sort());
    expect(new Set(paths).size).toBe(2);
    wrapper.unmount();
  });

  it('does not attach a pending comparison after the source target changes', async () => {
    const left = snapshot('left', {value: 'left'});
    const right = snapshot('right', {value: 'right'});
    const third = snapshot('third', {value: 'third'});
    vi.spyOn(ApiClient.prototype, 'open').mockResolvedValueOnce(left).mockResolvedValueOnce(right).mockResolvedValueOnce(third);
    let finishRead!: (value: ConfigSnapshot) => void;
    vi.spyOn(ApiClient.prototype, 'read').mockImplementation((id: string) => id === 'right'
      ? new Promise(resolve => { finishRead = resolve; })
      : Promise.resolve(id === 'left' ? left : third));
    const wrapper = mount(App, {global: {plugins: [createPinia()]}});
    await flushPromises();
    await wrapper.get('[data-testid="choose-project"]').trigger('click'); await flushPromises();
    await registerProject(wrapper);
    await navigateDashboard(wrapper);
    await wrapper.get('[data-testid="choose-project"]').trigger('click'); await flushPromises();
    await navigateDashboard(wrapper);
    await wrapper.get('[data-testid="choose-project"]').trigger('click'); await flushPromises();
    await wrapper.get<HTMLSelectElement>('select[aria-label="등록된 대상 전환"]').setValue('left'); await flushPromises();
    await navigateCompare(wrapper);
    await wrapper.get<HTMLSelectElement>('select[aria-label="비교 대상"]').setValue('right');
    await wrapper.get<HTMLSelectElement>('select[aria-label="등록된 대상 전환"]').setValue('third'); await flushPromises();
    finishRead(right);
    await flushPromises();
    await navigateCompare(wrapper);
    expect(wrapper.text()).toContain('비교하려면 다른 등록 대상을 선택하세요.');
    expect(wrapper.text()).not.toContain('현재 대상 스키마:');
    wrapper.unmount();
  });

  it('reopening the same config ID preserves the project role and draft without duplicate registration', async () => {
    const project = snapshot('project', {name: 'before'});
    const open = vi.spyOn(ApiClient.prototype, 'open').mockResolvedValue(project);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const wrapper = mount(App, {global: {plugins: [createPinia()]}});
    await flushPromises();
    await wrapper.get('[data-testid="choose-project"]').trigger('click'); await flushPromises();
    await wrapper.get('input[aria-label="name 값"]').setValue('draft value');
    await wrapper.get('nav button[aria-label*="대시보드"]').trigger('click');
    await wrapper.get('[data-testid="choose-project"]').trigger('click'); await flushPromises();
    expect(open).toHaveBeenCalledTimes(2);
    await navigateDashboard(wrapper);
    expect(wrapper.text()).toContain('1개 등록');
    expect(wrapper.text()).toContain('Project · 사용자 지정');
    await wrapper.get('nav button[aria-label*="모든 설정"]').trigger('click');
    expect(wrapper.text()).toContain('저장되지 않은 변경사항');
    expect(wrapper.get<HTMLInputElement>('input[aria-label="name 값"]').element.value).toBe('draft value');
    wrapper.unmount();
  });

  it('keeps a single global target when an existing file is reassigned global', async () => {
    const first = snapshot('first', {name: 'one'});
    const second = snapshot('second', {name: 'two'});
    vi.spyOn(ApiClient.prototype, 'open').mockResolvedValueOnce(first).mockResolvedValueOnce(second).mockResolvedValueOnce(second);
    const wrapper = mount(App, {global: {plugins: [createPinia()]}});
    await flushPromises();
    await wrapper.get('[data-testid="choose-global"]').trigger('click'); await flushPromises();
    await registerProject(wrapper);
    await navigateDashboard(wrapper);
    await wrapper.get('[data-testid="choose-global"]').trigger('click'); await flushPromises();
    await navigateDashboard(wrapper);
    const currentGlobal = wrapper.find('section.cc-global-card').text();
    expect(currentGlobal).toContain('C:/work/second/.codex/config.toml');
    expect(currentGlobal).not.toContain('C:/work/first/.codex/config.toml');
    const targetChoices = wrapper.get<HTMLSelectElement>('select[aria-label="등록된 대상 전환"]');
    expect(Array.from(targetChoices.element.options).filter(option => option.text.startsWith('Global')).map(option => option.value)).toEqual(['second']);
    wrapper.unmount();
  });

  it('keeps the current target when removal is cancelled or fallback read fails', async () => {
    const current = snapshot('current', {value: 'current'});
    const fallback = snapshot('fallback', {value: 'fallback'});
    vi.spyOn(ApiClient.prototype, 'open').mockResolvedValueOnce(current).mockResolvedValueOnce(fallback);
    const read = vi.spyOn(ApiClient.prototype, 'read').mockImplementation((id: string) => id === 'current'
      ? Promise.resolve(current) : Promise.reject(new Error('unavailable')));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const wrapper = mount(App, {global: {plugins: [createPinia()]}});
    await flushPromises();
    await wrapper.get('[data-testid="choose-project"]').trigger('click'); await flushPromises();
    await registerProject(wrapper);
    await wrapper.get<HTMLSelectElement>('select[aria-label="등록된 대상 전환"]').setValue('current'); await flushPromises();
    await navigateDashboard(wrapper);
    const currentRowRemove = () => wrapper.findAll('tbody tr').find(row => row.text().includes('C:/work/current/.codex/config.toml'))?.findAll('button').find(button => button.text() === '등록 해제');
    await currentRowRemove()?.trigger('click');
    expect(wrapper.text()).toContain('current');
    confirm.mockReturnValue(true);
    await currentRowRemove()?.trigger('click'); await flushPromises();
    expect(read).toHaveBeenCalledWith('fallback');
    expect(wrapper.get<HTMLSelectElement>('select[aria-label="등록된 대상 전환"]').element.value).toBe('current');
    expect(wrapper.text()).toContain('대상을 읽을 수 없습니다');
    wrapper.unmount();
  });

  it('does not clear a dirty last target until both removal and discard are confirmed', async () => {
    const project = snapshot('project', {name: 'before'});
    vi.spyOn(ApiClient.prototype, 'open').mockResolvedValue(project);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(true).mockReturnValueOnce(false);
    const wrapper = mount(App, {global: {plugins: [createPinia()]}});
    await flushPromises();
    await wrapper.get('[data-testid="choose-project"]').trigger('click'); await flushPromises();
    await wrapper.get('input[aria-label="name 값"]').setValue('draft value');
    await wrapper.get('nav button[aria-label*="대시보드"]').trigger('click');
    const unregister = () => wrapper.findAll('button').find(button => button.text() === '등록 해제');
    await unregister()?.trigger('click');
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(wrapper.get<HTMLInputElement>('input[aria-label="name 값"]').element.value).toBe('draft value');
    expect(wrapper.text()).toContain('1개 등록');
    confirm.mockReturnValue(true);
    await wrapper.get('nav button[aria-label*="대시보드"]').trigger('click');
    await unregister()?.trigger('click');
    expect(wrapper.text()).toContain('0개 등록');
    expect(wrapper.text()).toContain('선택한 설정 파일이 없습니다.');
    wrapper.unmount();
  });
});
