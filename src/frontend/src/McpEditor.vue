<script setup lang="ts">
import {computed, ref, watch} from 'vue';
import type {ConfigSnapshot, FieldDescriptor, Operation} from './contracts';
import SchemaField from './SchemaField.vue';
import {record} from './api';

const props = defineProps<{snapshot?: ConfigSnapshot; operations: Operation[]; disabled: boolean}>();
const emit = defineEmits<{edit: [operation: Operation]; invalid: [field: FieldDescriptor, value: boolean]}>();
const selected = ref('');
const filter = ref('');
const secretKey=ref(''); const secretValue=ref(''); const secretMap=ref('env');
const errors = ref(new Set<string>());
const serverSelector=ref<HTMLSelectElement>();
const editable = computed(() => props.snapshot?.mcp?.editable === true && props.snapshot.schemaStatus === 'LOCAL_SCHEMA');
const activeFields = computed(() => {const serverFields=props.snapshot?.mcp?.serverFields;const specific=record(serverFields)&&Object.hasOwn(serverFields,selected.value)&&Array.isArray(serverFields[selected.value])?serverFields[selected.value]:[];return [...(props.snapshot?.mcp?.fields ?? []),...specific];});
const servers = computed(() => {
  const source = props.snapshot?.values.mcp_servers;
  const base = record(source) ? source : {};
  const projected: Record<string, Record<string, unknown>> = Object.assign(Object.create(null) as Record<string, Record<string, unknown>>, Object.fromEntries(Object.entries(base).filter((entry): entry is [string, Record<string, unknown>] => record(entry[1])).map(([name,value])=>[name,cloneValue(value)])));
  for (const op of props.operations) {
    if (op.path[0] !== 'mcp_servers') continue;
    const old = op.path[1];
    if (op.op === 'rename' || op.op === 'clone') {
      const val = projected[old]; if (!val) continue;
      projected[op.name] = op.op === 'clone' ? cloneWithoutSecrets(val) : val;
      if (op.op === 'rename') delete projected[old];
    } else {
      const rest = op.path.slice(2); const current = projected[old];
      if (!rest.length) { if (op.op==='unset') delete projected[old]; else if (op.op==='set' && record(op.value)) projected[old]=cloneValue(op.value); continue; }
      if (!current) continue;
      let target: Record<string, unknown> = current;
      for (const segment of rest.slice(0, -1)) { if (!Object.hasOwn(target,segment) || !record(target[segment])) target[segment] = Object.create(null) as Record<string,unknown>; target = target[segment] as Record<string, unknown>; }
      if (op.op === 'unset') delete target[rest.at(-1)!]; else if (op.op === 'set') target[rest.at(-1)!] = op.value;
    }
  }
  return Object.entries(projected);
});
const schemaFields = computed(() => activeFields.value);
const fields = computed(() => schemaFields.value.filter(field => JSON.stringify(field.pathSegments) !== '[]' && `${field.pathSegments.join(' ')} ${field.description}`.toLowerCase().includes(filter.value.toLowerCase())));
const supported = (segments:string[]) => schemaFields.value.some(field=>JSON.stringify(field.pathSegments)===JSON.stringify(segments) && field.editable);
const secretMaps = computed(()=>['env','http_headers','env_http_headers'].filter(mapName=>supported([mapName])));
watch(secretMaps,(maps)=>{if(!maps.includes(secretMap.value))secretMap.value=maps[0]??'env';},{immediate:true});
const mapKeys = computed(()=>{const value=current.value?.[secretMap.value];return record(value)?Object.keys(value).filter(key=>!['redacted','unchanged'].includes(key)):[];});
const current = computed(() => servers.value.find(([name]) => name === selected.value)?.[1]);
function cloneValue<T>(value:T):T { if(Array.isArray(value))return value.map(item=>cloneValue(item)) as T; if(record(value))return Object.assign(Object.create(null) as Record<string,unknown>,Object.fromEntries(Object.entries(value).map(([key,item])=>[key,cloneValue(item)]))) as T; return value; }
function containsMasked(value:unknown):boolean{return Array.isArray(value)?value.some(containsMasked):record(value)&&(value.redacted===true||value.unchanged===true||Object.values(value).some(containsMasked));}
function cloneWithoutSecrets(value:Record<string,unknown>):Record<string,unknown>{const sensitive=new Set((props.snapshot?.mcp?.fields??[]).filter(field=>field.sensitivity).map(field=>field.pathSegments[0]));const result=Object.create(null) as Record<string,unknown>;for(const [key,item]of Object.entries(value)){if(sensitive.has(key)||['env','http_headers','env_http_headers','bearer_token_env_var','authorization'].includes(key)||/(secret|token|password|credential|api.?key)/i.test(key)||containsMasked(item))continue;result[key]=cloneValue(item);}return result;}
function state(field: FieldDescriptor): {present: boolean; value: unknown} {
  let value: unknown = current.value;
  for (const segment of field.pathSegments) { if (!record(value) || !Object.hasOwn(value, segment)) return {present: false, value: undefined}; value = value[segment]; }
  return {present: true, value};
}
function edit(operation: Operation): void { if (!selected.value || !editable.value) return; emit('edit', {...operation, path: ['mcp_servers', selected.value, ...operation.path], ...(operation.op==='set'?{value:cloneValue(operation.value)}:{})}); }
function rename(): void {
  if(errors.value.size||!editable.value||!props.snapshot?.mcp?.fields.length)return;
  const name = window.prompt('새 서버 이름', selected.value)?.trim();
  if (!editable.value || !props.snapshot?.mcp?.fields.length || !name || name === selected.value || servers.value.some(([entry]) => entry === name)) return;
  emit('edit', {op: 'rename', path: ['mcp_servers', selected.value], name}); selected.value = name;
}
function clone(): void {
  if(errors.value.size||!editable.value||!props.snapshot?.mcp?.fields.length)return;
  const name = window.prompt('복제할 서버 이름', `${selected.value}-copy`)?.trim();
  if (!editable.value || !props.snapshot?.mcp?.fields.length || !name || servers.value.some(([entry]) => entry === name)) return;
  emit('edit', {op: 'clone', path: ['mcp_servers', selected.value], name}); selected.value = name;
}
function add(): void {
  if (!editable.value || errors.value.size || !props.snapshot?.mcp?.fields.length) return;
  const name = window.prompt('새 서버 이름')?.trim(); if (!name || servers.value.some(([entry]) => entry === name)) return;
  emit('edit', {op:'set',path:['mcp_servers',name],value:{}}); selected.value = name;
}
function remove(): void { if (!editable.value || !selected.value || !window.confirm(`“${selected.value}” 서버를 설정에서 제거할까요? 저장 전까지 원본은 바뀌지 않습니다.`)) return;for(const encoded of errors.value){const path=JSON.parse(encoded) as string[];const field=schemaFields.value.find(item=>JSON.stringify(item.pathSegments)===encoded);if(field)emit('invalid',{...field,pathSegments:['mcp_servers',selected.value,...path]},false);}errors.value.clear();emit('edit',{op:'unset',path:['mcp_servers',selected.value]});selected.value=''; }
function chooseServer(name:string):void{if(errors.value.size){if(serverSelector.value)serverSelector.value.value=selected.value;return;}selected.value=name;}
function transport(value: string, control:HTMLSelectElement): void {
  if (!current.value || !editable.value || errors.value.size || !(value==='stdio'?supported(['command']):supported(['url']))) {control.value=current.value&&'command'in current.value?'stdio':'http';return;}
  const discard = (value === 'stdio' ? ['url','bearer_token_env_var','http_headers','env_http_headers'] : ['command','args','cwd','env','env_vars']).filter(key=>Object.hasOwn(current.value!,key));
  if (discard.length && !window.confirm(`전송 방식 변경 시 비활성 필드가 삭제됩니다: ${discard.join(', ')}. 계속할까요?`)) {control.value='command'in current.value?'stdio':'http';return;}
  for (const key of discard) emit('edit',{op:'unset',path:['mcp_servers',selected.value,key]});
  emit('edit',{op:'set',path:['mcp_servers',selected.value, value === 'stdio' ? 'command' : 'url'],value:''});
}
function invalid(field: FieldDescriptor, value: boolean): void { const updated = new Set(errors.value); const key = JSON.stringify(field.pathSegments); value ? updated.add(key) : updated.delete(key); errors.value = updated; emit('invalid', {...field,pathSegments:['mcp_servers',selected.value,...field.pathSegments]}, value); }
function addSecret():void{const key=secretKey.value.trim();if(!key||!secretValue.value)return;if(mapKeys.value.includes(key)&&!window.confirm(`“${key}” 값을 교체할까요?`))return;edit({op:'set',path:[secretMap.value,key],value:secretValue.value});secretKey.value='';secretValue.value='';}
function deleteSecret(key:string):void{if(window.prompt(`삭제 확인을 위해 키 이름 “${key}”를 입력하세요.`)===key)edit({op:'unset',path:[secretMap.value,key]});}
</script>

<template>
  <section class="cc-panel">
    <div class="cc-list-head"><h2>MCP 서버 설정</h2><button :disabled="disabled || !editable || !snapshot?.mcp?.fields.length" @click="add">＋ 서버 추가</button></div>
    <p>config.toml에 저장된 외부 MCP 서버 정의를 편집합니다. 앱 자체의 로컬 stdio 브리지와는 별개이며, 서버를 실행하거나 연결하지 않습니다.</p>
    <p v-if="!snapshot" class="cc-empty">설정 파일을 먼저 선택하세요.</p>
    <template v-else>
      <p v-if="!snapshot.mcp || !editable" class="cc-banner cc-warning">이 대상에는 편집 가능한 로컬 MCP 스키마 메타데이터가 없습니다. 기존 서버 목록만 읽기 전용으로 표시합니다.</p>
      <p v-if="servers.length===0" class="cc-empty">설정된 MCP 서버가 없습니다.</p>
      <div v-else class="cc-settings-grid">
        <aside class="cc-panel"><label>서버 목록 <select ref="serverSelector" aria-label="MCP 서버 선택" :value="selected" @change="chooseServer(($event.target as HTMLSelectElement).value)"><option value="">서버 선택…</option><option v-for="[name] in servers" :key="name" :value="name">{{ name }}</option></select></label>
          <button :disabled="disabled || !editable || errors.size>0 || !snapshot?.mcp?.fields.length || !selected" @click="rename">이름 변경</button><button :disabled="disabled || !editable || errors.size>0 || !snapshot?.mcp?.fields.length || !selected" @click="clone">복제</button><button :disabled="disabled || !editable || !selected" @click="remove">제거</button>
          <button v-for="[name] in servers" :key="`pick-${name}`" class="cc-nav-item" :aria-current="selected===name?'true':undefined" @click="chooseServer(name)">{{ name }}</button>
        </aside>
        <div v-if="current" class="cc-panel">
          <h3>{{ selected }}</h3>
          <label v-if="supported(['command']) || supported(['url'])">전송 방식<select aria-label="MCP 전송 방식" :disabled="disabled || !editable || errors.size>0" :value="'command' in current ? 'stdio' : 'http'" @change="transport(($event.target as HTMLSelectElement).value,$event.target as HTMLSelectElement)"><option value="stdio" :disabled="!supported(['command'])">STDIO</option><option value="http" :disabled="!supported(['url'])">HTTP</option></select></label>
          <label v-if="supported(['enabled'])">활성화<select :disabled="disabled || !editable" :value="current.enabled===undefined?'unset':String(current.enabled)" @change="edit(($event.target as HTMLSelectElement).value==='unset'?{op:'unset',path:['enabled']}:{op:'set',path:['enabled'],value:($event.target as HTMLSelectElement).value==='true'})"><option value="unset">상속/미설정</option><option value="true">활성</option><option value="false">비활성</option></select></label>
          <label v-if="supported(['required'])">필수 여부<select :disabled="disabled || !editable" :value="current.required===undefined?'unset':String(current.required)" @change="edit(($event.target as HTMLSelectElement).value==='unset'?{op:'unset',path:['required']}:{op:'set',path:['required'],value:($event.target as HTMLSelectElement).value==='true'})"><option value="unset">미설정</option><option value="true">필수</option><option value="false">선택</option></select></label>
          <section v-if="secretMaps.length" class="cc-panel"><h4>비밀 / 헤더 맵 · 변경하지 않은 값은 원본 유지</h4><label>맵<select v-model="secretMap" :disabled="disabled || !editable"><option v-for="mapName in secretMaps" :key="mapName" :value="mapName">{{mapName}}</option></select></label><ul><li v-for="itemName in mapKeys" :key="itemName">{{itemName}} · 기존 비밀 유지 <button :disabled="disabled || !editable || errors.size>0" @click="deleteSecret(itemName)">키 삭제…</button></li></ul><label>새 키 또는 교체할 키 <input v-model="secretKey" :disabled="disabled || !editable || errors.size>0" autocomplete="off"></label><label>새 값 <input v-model="secretValue" :disabled="disabled || !editable || errors.size>0" type="password" autocomplete="new-password"></label><button :disabled="disabled || !editable || errors.size>0 || !secretKey.trim() || !secretValue" @click="addSecret">키 추가/교체</button></section>
          <input v-model="filter" aria-label="MCP 필드 검색" placeholder="스키마 필드 검색">
          <p v-if="fields.length===0" class="cc-empty">이 서버에 대해 로컬 스키마가 제공하는 필드가 없습니다. 편집하지 않습니다.</p>
          <SchemaField v-for="field in schemaFields" v-show="fields.includes(field)" :key="`${selected}:${JSON.stringify(field.pathSegments)}`" :field="field" :value="state(field).value" :present="state(field).present" :disabled="disabled || !editable || !field.editable" @edit="edit($event)" @invalid="invalid(field,$event)" />
        </div>
      </div>
    </template>
  </section>
</template>
