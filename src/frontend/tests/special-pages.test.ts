import {afterEach,describe,expect,it,vi} from 'vitest';
import {mount} from '@vue/test-utils';
import McpEditor from '../src/McpEditor.vue';
import SkillsExplorer from '../src/SkillsExplorer.vue';
import type {ConfigSnapshot,SkillCatalog} from '../src/contracts';

const descriptor={pathSegments:['command'],types:['string'],description:'Command',renderer:'string',editable:true,sensitivity:false};
const snapshot:ConfigSnapshot={configId:'c',revision:'r',values:{mcp_servers:{'my.server':{command:'node',env:{TOKEN:{redacted:true,unchanged:true}}}}},schemaStatus:'LOCAL_SCHEMA',fields:[],mcp:{editable:true,fields:[descriptor]},validation:{errors:[],warnings:[]}};
describe('MCP configuration page',()=>{
 afterEach(()=>vi.unstubAllGlobals());
 it('keeps masked server data off edits and emits rename against a single literal name segment',async()=>{
  const wrapper=mount(McpEditor,{props:{snapshot,operations:[],disabled:false}});
  expect(wrapper.text()).toContain('my.server');
  await wrapper.get('[aria-label="MCP 서버 선택"]').setValue('my.server');
  expect(wrapper.find('input[placeholder="스키마 필드 검색"]').exists()).toBe(true);
  vi.stubGlobal('prompt',()=> 'renamed');
  await wrapper.findAll('button').find(button=>button.text()==='이름 변경')!.trigger('click');
  const rename=wrapper.emitted('edit')?.[0]?.[0];
  expect(rename).toEqual({op:'rename',path:['mcp_servers','my.server'],name:'renamed'});
  expect(JSON.stringify(wrapper.emitted('edit'))).not.toContain('redacted');
 });
});

describe('Skills explorer',()=>{
 it('selects a folder, searches catalog, and renders fetched text without interpreting HTML',async()=>{
  const catalog:SkillCatalog={rootId:'root',displayPath:'selected folder',warnings:[],skills:[{skillId:'s',name:'Example',description:'Searchable description',entryFileId:'f',warnings:[],files:[{fileId:'f',path:'SKILL.md',kind:'text',byteSize:20}]}]};
  const api={selectSkills:vi.fn().mockResolvedValue('sel'),openSkills:vi.fn().mockResolvedValue(catalog),skills:vi.fn(),skillFile:vi.fn().mockResolvedValue({fileId:'f',path:'SKILL.md',content:'# Heading\n<script>alert(1)</script>',language:'markdown',references:[]})};
  const wrapper=mount(SkillsExplorer,{props:{api,disabled:false}});
  await wrapper.get('button').trigger('click'); await vi.waitFor(()=>expect(wrapper.text()).toContain('Example'));
  await wrapper.get('input[aria-label="스킬 검색"]').setValue('Searchable');
  await wrapper.get('.cc-skill-card').trigger('click'); await vi.waitFor(()=>expect(api.skillFile).toHaveBeenCalled());
  expect(wrapper.text()).toContain('<script>alert(1)</script>');
  expect(wrapper.find('script').exists()).toBe(false);
  expect(wrapper.find('img').exists()).toBe(false); expect(wrapper.find('a').exists()).toBe(false);
 });
 it('refresh reconciles removed selected skills/files and folder cancellation preserves the prior catalog',async()=>{
  const first:SkillCatalog={rootId:'root',displayPath:'folder',warnings:[],skills:[{skillId:'s',name:'Example',description:'',entryFileId:'f',warnings:[],files:[{fileId:'f',path:'SKILL.md',kind:'text',byteSize:1}]}]};
  const api={selectSkills:vi.fn().mockResolvedValueOnce('sel').mockResolvedValueOnce(undefined),openSkills:vi.fn().mockResolvedValue(first),skills:vi.fn().mockResolvedValue({...first,skills:[]}),skillFile:vi.fn().mockResolvedValue({fileId:'f',path:'SKILL.md',content:'text',language:'text',references:[]})};
  const wrapper=mount(SkillsExplorer,{props:{api,disabled:false}});
  await wrapper.findAll('button').find(button=>button.text()==='폴더 선택')!.trigger('click'); await vi.waitFor(()=>expect(wrapper.text()).toContain('Example'));
  await wrapper.get('.cc-skill-card').trigger('click'); await vi.waitFor(()=>expect(wrapper.text()).toContain('text'));
  await wrapper.findAll('button').find(button=>button.text()==='새로고침')!.trigger('click'); await vi.waitFor(()=>expect(api.skills).toHaveBeenCalled());
  expect(wrapper.text()).not.toContain('Example'); expect(wrapper.text()).not.toContain('SKILL.md');
  await wrapper.findAll('button').find(button=>button.text()==='폴더 선택')!.trigger('click');
  expect(wrapper.text()).toContain('folder');
 });
});
