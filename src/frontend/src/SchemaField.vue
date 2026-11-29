<script setup lang="ts">
import {computed, ref, watch} from 'vue';
import type {FieldDescriptor, Operation} from './contracts';
import {record} from './api';

const props = defineProps<{
  field: FieldDescriptor;
  value: unknown;
  present: boolean;
  disabled: boolean;
}>();
const emit = defineEmits<{
  edit: [operation: Operation];
  invalid: [invalid: boolean];
}>();
const issue = ref('');
const rawInput = ref('');
const newKey = ref('');
const rowIds = ref<string[]>([]);
const secretLike = ref(false);
watch(() => props.field.sensitivity || hasMarker(props.value), masked => {
  if (masked) {
    secretLike.value = true;
  }
}, {immediate: true});
const label = computed(() => props.field.pathSegments.map(part => `[${JSON.stringify(part)}]`).join(''));
const accessible = computed(() => props.field.pathSegments.join(' › '));
const type = computed(() => props.field.types.length === 1 ? props.field.types[0] : 'unsupported');
watch(() => [props.value, props.present], ([value, present]) => {
  rawInput.value = present && (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') ? String(value) : '';
}, {immediate: true});
const enumOptions = computed(() => props.field.enumValues ?? []);
const arrayItems = computed(() => Array.isArray(props.value) ? props.value : []);
watch(() => arrayItems.value.length, length => {
  while (rowIds.value.length < length) {
    rowIds.value.push(crypto.randomUUID());
  }
  rowIds.value = rowIds.value.slice(0, length);
}, {immediate: true});
const mapItems = computed(() => record(props.value) && !props.field.sensitivity ? Object.entries(props.value) : []);
const itemType = computed(() => props.field.itemTypes?.length === 1 ? props.field.itemTypes[0] : undefined);
const mapType = computed(() => props.field.additionalPropertyTypes?.length === 1 ? props.field.additionalPropertyTypes[0] : undefined);
const supported = computed(() => ['string', 'boolean', 'integer', 'number'].includes(type.value) ||
  (type.value === 'array' && itemType.value !== undefined && ['string', 'integer', 'number', 'boolean'].includes(itemType.value)) ||
  (type.value === 'object' && mapType.value !== undefined && ['string', 'integer', 'number', 'boolean'].includes(mapType.value)));
const collectionLocked = computed(() => ['array', 'object'].includes(type.value) &&
  (props.field.sensitivity || hasMarker(props.value)));
const locked = computed(() => props.disabled || !props.field.editable || !supported.value || collectionLocked.value);

function hasMarker(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(item => hasMarker(item));
  }
  return record(value) && (value.redacted === true || value.unchanged === true ||
    Object.values(value).some(item => hasMarker(item)));
}

function fail(message: string): void {
  issue.value = message;
  emit('invalid', true);
}

function apply(value: unknown): void {
  if (locked.value) {
    return;
  }
  issue.value = '';
  emit('invalid', false);
  emit('edit', {op: 'set', path: [...props.field.pathSegments], value});
}

function unset(): void {
  if (locked.value) {
    return;
  }
  rawInput.value = '';
  issue.value = '';
  emit('invalid', false);
  emit('edit', {op: 'unset', path: [...props.field.pathSegments]});
}

function convert(value: string, targetType: string): unknown {
  if (targetType === 'boolean') {
    return value === 'true';
  }
  if (targetType === 'integer' || targetType === 'number') {
    const number = Number(value);
    if (value.trim() === '' || !Number.isFinite(number) ||
      (targetType === 'integer' && !Number.isSafeInteger(number))) {
      throw new Error('유효한 숫자를 입력하세요. 큰 정수 편집은 지원하지 않습니다.');
    }
    return number;
  }
  return value;
}

function input(event: Event): void {
  const target = event.target;
  if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) {
    return;
  }
  if (type.value === 'boolean' && target.value === 'unset') {
    unset();
    return;
  }
  rawInput.value = target.value;
  try {
    const converted = convert(target.value, type.value);
    rawInput.value = String(converted);
    apply(converted);
  } catch {
    fail('유효한 숫자를 입력하세요. 정수는 안전한 정밀도 범위여야 합니다.');
  }
}

function choose(event: Event): void {
  if (event.target instanceof HTMLSelectElement) {
    const index = Number(event.target.value);
    if (Number.isSafeInteger(index) && index >= 0 && index < enumOptions.value.length) {
      apply(enumOptions.value[index]);
    }
  }
}

function defaultValue(targetType?: string): unknown {
  return targetType === 'boolean' ? false : targetType === 'number' || targetType === 'integer' ? 0 : '';
}

function arrayChange(index: number, event: Event): void {
  if (!(event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)) {
    return;
  }
  try {
    const items = [...arrayItems.value];
    items[index] = convert(event.target.value, itemType.value ?? 'string');
    apply(items);
  } catch {
    fail('배열 항목 제약을 확인하세요.');
  }
}

function move(index: number, delta: number): void {
  if (issue.value) {
    return;
  }
  const items = [...arrayItems.value];
  [items[index], items[index + delta]] = [items[index + delta], items[index]];
  [rowIds.value[index], rowIds.value[index + delta]] = [rowIds.value[index + delta], rowIds.value[index]];
  apply(items);
}

function addItem(): void {
  rowIds.value.push(crypto.randomUUID());
  apply([...arrayItems.value, defaultValue(itemType.value)]);
}

function removeItem(index: number): void {
  rowIds.value.splice(index, 1);
  apply(arrayItems.value.filter((item, position) => position !== index));
}

function mapChange(key: string, event: Event): void {
  const target = event.target;
  if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) {
    return;
  }
  try {
    apply(Object.fromEntries(mapItems.value.map(([name, value]) => [name,
      name === key ? convert(target.value, mapType.value ?? 'string') : value])));
  } catch {
    fail('맵 값의 자료형을 확인하세요.');
  }
}

function addKey(): void {
  if (!newKey.value || mapItems.value.some(([key]) => key === newKey.value)) {
    fail('동일한 키가 이미 존재하거나 키가 비어 있습니다.');
    return;
  }
  apply(Object.fromEntries([...mapItems.value, [newKey.value, defaultValue(mapType.value)]]));
  newKey.value = '';
}
</script>

<template>
  <article class="cc-field">
    <div class="cc-field-heading">
      <label :for="label"><code>{{ accessible }}</code></label>
      <span class="cc-badge">{{ field.types.join(' | ') }}</span>
      <span class="cc-muted">{{ present ? '설정됨' : '미설정' }}</span>
    </div>
    <p class="cc-description">{{ field.description || '제공된 스키마에 설명이 없습니다.' }}</p>
    <p v-if="!supported || !field.editable || collectionLocked" class="cc-muted">복합/참조/마스킹된 collection · 읽기 전용. 기존 값은 보존됩니다.</p>
    <select v-else-if="enumOptions.length" :id="label" :aria-label="`${accessible} 값`" :disabled="locked"
      :value="enumOptions.findIndex(value => value === props.value)" @change="choose">
      <option value="-1" disabled>값 선택</option>
      <option v-for="(option, index) in enumOptions" :key="index" :value="index">{{ String(option) }}</option>
    </select>
    <select v-else-if="type === 'boolean'" :id="label" :aria-label="`${accessible} 값`"
      :value="present ? String(value) : 'unset'" :disabled="locked" @change="input">
      <option value="unset">미설정 / 상속</option><option value="false">false · 꺼짐</option><option value="true">true · 켜짐</option>
    </select>
    <div v-else-if="type === 'array'" class="cc-collection">
      <div v-for="(item, index) in arrayItems" :key="rowIds[index]" class="cc-inline">
        <select v-if="itemType === 'boolean'" :aria-label="`${accessible} 항목 ${index + 1}`" :value="String(item)" :disabled="locked" @change="arrayChange(index, $event)">
          <option value="false">false</option><option value="true">true</option>
        </select>
        <input v-else :aria-label="`${accessible} 항목 ${index + 1}`" :value="item" :disabled="locked" @input="arrayChange(index, $event)">
        <button :disabled="locked || Boolean(issue) || index === 0" :aria-label="`항목 ${index + 1} 위로`" @click="move(index, -1)">↑</button>
        <button :disabled="locked || Boolean(issue) || index === arrayItems.length - 1" :aria-label="`항목 ${index + 1} 아래로`" @click="move(index, 1)">↓</button>
        <button :disabled="locked" @click="removeItem(index)">삭제</button>
      </div>
      <button :disabled="locked" @click="addItem">항목 추가</button>
    </div>
    <div v-else-if="type === 'object'" class="cc-collection">
      <div v-for="[key, item] in mapItems" :key="key" class="cc-inline">
        <code>{{ key }}</code>
        <select v-if="mapType === 'boolean'" :value="String(item)" :aria-label="`${accessible} ${key} 값`" :disabled="locked" @change="mapChange(key, $event)">
          <option value="false">false</option><option value="true">true</option>
        </select>
        <input v-else :value="item" :aria-label="`${accessible} ${key} 값`" :disabled="locked" @input="mapChange(key, $event)">
        <button :disabled="locked" @click="apply(Object.fromEntries(mapItems.filter(([name]) => name !== key)))">삭제</button>
      </div>
      <div class="cc-inline"><input v-model="newKey" :aria-label="`${accessible} 새 키`" :disabled="locked" placeholder="새 키 (점도 한 키로 보존)"><button :disabled="locked" @click="addKey">키 추가</button></div>
    </div>
    <input v-else-if="supported" :id="label" :aria-label="`${accessible} 값`" :disabled="locked"
      :type="secretLike ? 'password' : 'text'" autocomplete="off" spellcheck="false"
      :inputmode="type === 'number' || type === 'integer' ? 'decimal' : 'text'"
      :value="secretLike && record(value) ? '' : rawInput"
      :placeholder="secretLike ? '기존 비밀 유지 · 새 값 입력 시에만 교체' : '미설정'" @input="input">
    <button v-if="supported && field.editable && type !== 'boolean' && !collectionLocked" class="cc-link" :disabled="locked" @click="unset">미설정 / 키 제거</button>
    <p v-if="issue" class="cc-error" role="alert">{{ issue }}</p>
    <p v-if="secretLike" class="cc-muted">비밀값 표시/복제는 제공하지 않습니다. 변경하지 않으면 기존 값이 유지됩니다.</p>
  </article>
</template>
