<script setup lang="ts">
import {computed, onBeforeUnmount, ref, watch} from 'vue';
import {ApiError} from './api';
import type {SkillCatalog, SkillFile, SkillSummary} from './contracts';
const props=defineProps<{api:{selectSkills():Promise<string|undefined>;openSkills(id:string):Promise<SkillCatalog>;skills(id:string):Promise<SkillCatalog>;skillFile(root:string,file:string):Promise<SkillFile>}; disabled:boolean}>();
const catalog=ref<SkillCatalog>(); const current=ref<SkillSummary>(); const file=ref<SkillFile>(); const query=ref(''); const tab=ref<'document'|'source'|'references'>('document'); const loading=ref(false); const error=ref(''); let request=0;
const filtered=computed(()=>catalog.value?.skills.filter(skill=>`${skill.name} ${skill.description}`.toLowerCase().includes(query.value.toLowerCase()))??[]);
async function choose():Promise<void>{if(props.disabled)return;const seq=++request;loading.value=true;error.value='';try{const id=await props.api.selectSkills();if(seq!==request||!id)return;const result=await props.api.openSkills(id);if(seq===request){catalog.value=result;current.value=undefined;file.value=undefined;}}catch(e){if(seq===request)error.value=e instanceof ApiError&&e.code==='CANCELLED'?'선택이 취소되었습니다.':'스킬 폴더를 열지 못했습니다.';}finally{if(seq===request)loading.value=false;}}
async function refresh():Promise<void>{if(!catalog.value)return;const id=catalog.value.rootId;const priorSkill=current.value?.skillId;const priorFile=file.value?.fileId;const seq=++request;loading.value=true;error.value='';try{const result=await props.api.skills(id);if(seq!==request||catalog.value?.rootId!==id)return;catalog.value=result;current.value=result.skills.find(skill=>skill.skillId===priorSkill);file.value=undefined;if(current.value){const retained=current.value.files.find(item=>item.fileId===priorFile)??current.value.files.find(item=>item.fileId===current.value?.entryFileId);if(retained)await selectFile(retained);}}catch{if(seq===request)error.value='스킬 목록을 새로 고치지 못했습니다.';}finally{if(seq===request)loading.value=false;}}
async function selectSkill(skill:SkillSummary):Promise<void>{current.value=skill;const entry=skill.files.find(item=>item.fileId===skill.entryFileId);if(entry)await selectFile(entry);}
async function selectFile(item:{fileId:string}):Promise<void>{if(!catalog.value)return;const seq=++request;const root=catalog.value.rootId;loading.value=true;error.value='';file.value=undefined;try{const result=await props.api.skillFile(root,item.fileId);if(seq===request&&catalog.value?.rootId===root)file.value=result;}catch{if(seq===request)error.value='파일을 읽지 못했습니다. 허용되지 않은 경로 또는 이진 파일일 수 있습니다.';}finally{if(seq===request)loading.value=false;}}
watch(()=>catalog.value?.rootId,()=>{request++;file.value=undefined;current.value=undefined;});
onBeforeUnmount(()=>{request++;});
const lines=computed(()=>file.value?.content.split(/\r?\n/)??[]);
const blocks=computed(()=>{const result:{type:'h1'|'h2'|'p'|'list'|'code';text:string}[]=[];let code=false;let chunk:string[]=[];for(const line of lines.value){if(line.trim().startsWith('```')){if(code){result.push({type:'code',text:chunk.join('\n')});chunk=[];}code=!code;continue;}if(code){chunk.push(line);continue;}if(line.startsWith('# '))result.push({type:'h1',text:inline(line.slice(2))});else if(line.startsWith('## '))result.push({type:'h2',text:inline(line.slice(3))});else if(line.trim())result.push({type:/^[-*] /.test(line)?'list':'p',text:inline(line.replace(/^[-*] /,''))});}if(chunk.length)result.push({type:'code',text:chunk.join('\n')});return result;});
function inline(s:string):string{return s.replace(/`([^`]+)`/g,'$1').replace(/\*\*([^*]+)\*\*/g,'$1').replace(/\*([^*]+)\*/g,'$1');}
</script>
<template><section class="cc-panel">
  <div class="cc-list-head"><h2>스킬 폴더 탐색</h2><div class="cc-quick-actions"><button :disabled="disabled||loading" @click="choose">폴더 선택</button><button :disabled="disabled||loading||!catalog" @click="refresh">새로고침</button></div></div>
  <p>선택한 스킬과 허용된 텍스트 파일을 읽기 전용으로 탐색합니다. 코드를 실행하거나 파일을 수정하지 않습니다.</p>
  <div v-if="error" class="cc-banner cc-error" role="alert">{{error}}</div><p v-if="loading" role="status">불러오는 중…</p>
  <p v-if="!catalog&&!loading" class="cc-empty">로컬 스킬 폴더를 선택해 탐색을 시작하세요.</p>
  <template v-if="catalog"><div class="cc-banner">{{catalog.displayPath}}</div><div v-for="warning in catalog.warnings" :key="warning" class="cc-banner cc-warning">{{warning}}</div>
    <div class="cc-toolbar"><input v-model="query" aria-label="스킬 검색" placeholder="이름 또는 설명 검색"><span>{{filtered.length}}개</span></div>
    <div class="cc-settings-grid"><aside class="cc-panel"><button v-for="skill in filtered" :key="skill.skillId" class="cc-skill-card" :aria-current="current?.skillId===skill.skillId?'true':undefined" @click="selectSkill(skill)"><strong>{{skill.name}}</strong><span>{{skill.description}}</span></button><p v-if="!filtered.length" class="cc-empty">검색 결과가 없습니다.</p></aside>
      <article class="cc-panel" v-if="current"><h3>{{current.name}}</h3><p>{{current.description}}</p><div v-for="warning in current.warnings" :key="warning" class="cc-banner cc-warning">{{warning}}</div>
        <div class="cc-file-tree"><button v-for="item in current.files" :key="item.fileId" :disabled="item.kind!=='text'||loading" @click="selectFile(item)">{{item.path}} <small>{{item.kind}} · {{item.byteSize}} B</small></button></div>
        <div class="cc-tabs"><button @click="tab='document'">문서</button><button @click="tab='source'">소스</button><button @click="tab='references'">참조</button></div>
        <p v-if="!file" class="cc-empty">읽을 파일을 선택하세요.</p>
        <pre v-else-if="tab==='source'" class="cc-source">{{file.content}}</pre>
        <div v-else-if="tab==='document'" class="cc-markdown"><template v-for="(block,index) in blocks" :key="index"><h2 v-if="block.type==='h1'" class="cc-md-h2">{{block.text}}</h2><h3 v-else-if="block.type==='h2'" class="cc-md-h3">{{block.text}}</h3><pre v-else-if="block.type==='code'" class="cc-source">{{block.text}}</pre><p v-else :class="block.type==='list'?'cc-md-list':''">{{block.text}}</p></template></div>
        <ul v-else-if="tab==='references'"><li v-for="(ref,index) in file.references" :key="`${ref.target}:${index}`"><button v-if="ref.status==='resolved'&&ref.fileId" @click="selectFile({fileId:ref.fileId})">{{ref.label}} — {{ref.target}}</button><span v-else>{{ref.label}} — {{ref.target}} ({{ref.status}})</span></li><li v-if="!file.references.length">참조가 없습니다.</li></ul>
      </article><article v-else class="cc-panel cc-empty">왼쪽 목록에서 스킬을 선택하세요.</article>
    </div>
  </template>
</section></template>
