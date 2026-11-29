import {describe, expect, it} from 'vitest';
import {mount} from '@vue/test-utils';
import SchemaField from '../src/SchemaField.vue';
import type {FieldDescriptor} from '../src/contracts';

describe('sensitive collections', () => {
  it('treats a masked scalar as secret even when schema sensitivity is false', async () => {
    const field: FieldDescriptor = {
      pathSegments: ['model'], types: ['string'], description: '', renderer: 'string',
      editable: true, sensitivity: false,
    };
    const wrapper = mount(SchemaField, {props: {
      field, value: {redacted: true, unchanged: true}, present: true, disabled: false,
    }});
    const input = wrapper.get<HTMLInputElement>('input');
    expect(input.attributes('type')).toBe('password');
    expect(input.element.value).toBe('');
    expect(input.attributes('placeholder')).toContain('기존 비밀 유지');
    expect(wrapper.emitted('edit')).toBeUndefined();
    await input.setValue('replacement');
    expect(wrapper.emitted('edit')?.[0]?.[0]).toEqual({op: 'set', path: ['model'], value: 'replacement'});
    await wrapper.setProps({value: 'replacement'});
    expect(input.attributes('type')).toBe('password');
  });

  it.each(['object', 'array'])('locks redacted %s before a whole-value edit could erase secrets', async (type) => {
    const field: FieldDescriptor = {
      pathSegments: ['env'], types: [type], description: '', renderer: type,
      editable: true, sensitivity: true, itemTypes: ['string'], additionalPropertyTypes: ['string'],
    };
    const wrapper = mount(SchemaField, {props: {
      field, value: {redacted: true, unchanged: true}, present: true, disabled: false,
    }});
    expect(wrapper.text()).toContain('읽기 전용');
    const add = wrapper.findAll('button').find(button => button.text().includes('추가'));
    if (add) {
      expect(add.attributes('disabled')).toBeDefined();
      await add.trigger('click');
    }
    expect(wrapper.emitted('edit')).toBeUndefined();
  });

  it('keeps array row identity when reordering dotted-key settings', async () => {
    const field: FieldDescriptor = {
      pathSegments: ['mcp_servers', 'my.server', 'args'], types: ['array'], description: '',
      renderer: 'array', editable: true, sensitivity: false, itemTypes: ['string'],
    };
    const wrapper = mount(SchemaField, {props: {field, value: ['one', 'two'], present: true, disabled: false}});
    const original = wrapper.findAll('input')[0].element;
    await wrapper.get('button[aria-label="항목 1 아래로"]').trigger('click');
    const events = wrapper.emitted('edit');
    expect(events?.[0]?.[0]).toEqual({op: 'set', path: ['mcp_servers', 'my.server', 'args'], value: ['two', 'one']});
    await wrapper.setProps({value: ['two', 'one']});
    expect(wrapper.findAll('input')[1].element).toBe(original);
  });
});
