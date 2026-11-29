<script setup lang="ts">
import {computed, nextTick, onMounted, onUnmounted, ref} from 'vue';
import {ApiClient, ApiError, record} from './api';
import {useDraftStore} from './draft';
import SchemaField from './SchemaField.vue';
import type {FieldDescriptor} from './contracts';
import McpEditor from './McpEditor.vue';
import SkillsExplorer from './SkillsExplorer.vue';

const api = new ApiClient();
const draft = useDraftStore();
const page = ref('dashboard');
const editorEpoch = ref(0);
const working = ref(false);
const message = ref('');
const failure = ref('');
const search = ref('');
const filter = ref('all');
const backups = ref<Record<string, unknown>[]>([]);
type RegisteredTarget = {configId: string; label: string; scope: 'global'|'project'|'file'; displayPath: string};
const targets = ref<RegisteredTarget[]>([]);
const compareId = ref('');
const compareSnapshot = ref<import('./contracts').ConfigSnapshot>();
const targetScope = ref<'global'|'project'|'file'>('file');
let backupRequest = 0;
let compareRequest = 0;
const errors = ref(new Set<string>());
const errorPanel = ref<HTMLElement>();
const menu = [
  {id: 'dashboard', label: '대시보드', english: 'Dashboard', icon: '◈'},
  {id: 'settings', label: '모든 설정', english: 'All Settings', icon: '▤'},
  {id: 'mcp', label: 'MCP 서버', english: 'MCP Servers', icon: '⬡'},
  {id: 'skills', label: '스킬 탐색기', english: 'Skills Explorer', icon: '◇'},
  {id: 'compare', label: '설정 비교', english: 'Compare', icon: '⇄'},
  {id: 'review', label: '변경 검토', english: 'Review Changes', icon: '✓'},
  {id: 'backups', label: '백업 및 복원', english: 'Backups', icon: '▣'},
  {id: 'app', label: '앱 설정', english: 'App Settings', icon: '⚙'},
];
const title = computed(() => menu.find(item => item.id === page.value));
const projectTargets = computed(() => targets.value.filter(target => target.scope === 'project'));
const readonly = computed(() => draft.snapshot?.schemaStatus !== 'LOCAL_SCHEMA' || draft.needsReload);
const blocked = computed(() => working.value || draft.busy);
const fields = computed(() => (draft.snapshot?.fields ?? []).filter(field => {
  const match = `${field.pathSegments.join(' ')} ${field.description}`.toLocaleLowerCase().includes(search.value.toLocaleLowerCase());
  const present = fieldState(field).present;
  return match && (filter.value === 'all' || (filter.value === 'set' ? present : !present));
}));

function fieldState(field: FieldDescriptor): {present: boolean; value: unknown} {
  const operation = draft.operations.find(item => JSON.stringify(item.path) === JSON.stringify(field.pathSegments));
  if (operation) {
    return {present: operation.op === 'set', value: operation.op === 'set' ? operation.value : undefined};
  }
  let value: unknown = draft.snapshot?.values;
  for (const segment of field.pathSegments) {
    if (!record(value) || !Object.hasOwn(value, segment)) {
      return {present: false, value: undefined};
    }
    value = value[segment];
  }
  return {present: true, value};
}

function invalid(field: FieldDescriptor, value: boolean): void {
  const key = JSON.stringify(field.pathSegments);
  const updated = new Set(errors.value);
  if (value) {
    updated.add(key);
    draft.preview = undefined;
  } else {
    updated.delete(key);
  }
  errors.value = updated;
}

async function announceError(text: string): Promise<void> {
  failure.value = text;
  await nextTick();
  errorPanel.value?.focus();
}

async function openFile(scope: 'global'|'project'|'file' = targetScope.value): Promise<void> {
  if (blocked.value || ((draft.dirty || errors.value.size > 0) && !window.confirm('다른 대상을 열면 저장하지 않은 변경사항을 버립니다. 같은 대상 재선택 또는 선택 취소 시에는 현재 입력을 유지합니다. 계속하시겠습니까?'))) {
    return;
  }
  working.value = true;
  failure.value = '';
  try {
    const selectionId = await api.select();
    if (selectionId === undefined) {
      return;
    }
    const selected = await api.open(selectionId);
    const current = draft.snapshot;
    if (current?.configId !== selected.configId) {
      draft.load(selected);
      editorEpoch.value++;
      errors.value = new Set();
      backups.value = []; backupRequest++;
      compareSnapshot.value = undefined; compareRequest++;
    }
    register(selected, scope);
    page.value = 'settings';
    message.value = '설정 파일을 열었습니다.';
  } catch (error) {
    await announceError(error instanceof ApiError && error.code === 'PATH_DENIED'
      ? '선택한 파일에 접근할 수 없습니다. 이전 편집 내용은 유지됩니다.'
      : '설정 파일을 열 수 없습니다. 이전 편집 내용은 유지됩니다.');
  } finally {
    working.value = false;
  }
}

function register(snapshot: import('./contracts').ConfigSnapshot, scope: 'global'|'project'|'file'): void {
  const existing = targets.value.find(target => target.configId === snapshot.configId);
  const retainedScope = existing && scope === 'file' ? existing.scope : scope;
  const displayPath = snapshot.displayPath || '경로 응답 없음';
  const normalizedPath = displayPath.replace(/\\/g, '/');
  const projectMatch = normalizedPath.match(/^(.*)\/\.codex\/config\.toml$/i);
  const projectName = projectMatch?.[1].split('/').filter(Boolean).at(-1) || normalizedPath.split('/').filter(Boolean).at(-1);
  const target = {configId: snapshot.configId, scope: retainedScope, label: projectName || `${retainedScope === 'global' ? '전역 설정' : retainedScope === 'project' ? '프로젝트' : '선택 파일'}`, displayPath};
  if (existing) Object.assign(existing, target);
  else targets.value.push(target);
  if (retainedScope === 'global') {
    for (const item of targets.value) if (item.configId !== snapshot.configId && item.scope === 'global') item.scope = 'file';
  }
}

async function switchTarget(id: string): Promise<void> {
  const currentId = draft.snapshot?.configId;
  const restoreSelector = async () => { await nextTick(); document.querySelectorAll<HTMLSelectElement>('[aria-label="사이드바 대상 선택"], [aria-label="등록된 대상 전환"]').forEach(select => { select.value = currentId || ''; }); };
  if (!id || blocked.value) { await restoreSelector(); return; }
  if (id === currentId) { page.value = 'settings'; return; }
  if ((draft.dirty || errors.value.size > 0) && !window.confirm('저장하지 않은 변경사항이 있습니다. 대상을 전환하면 현재 입력을 버립니다. 계속하시겠습니까?')) { await restoreSelector(); return; }
  working.value = true; failure.value = '';
  try {
    const next = await api.read(id);
    draft.load(next); editorEpoch.value++; errors.value = new Set(); backups.value = []; backupRequest++;
    compareSnapshot.value = undefined; compareRequest++; message.value = '등록된 설정 대상으로 전환했습니다.'; page.value = 'settings';
  } catch {
    await announceError('대상을 읽을 수 없습니다. 현재 편집 내용은 유지됩니다.');
    await restoreSelector();
  } finally { working.value = false; }
}

async function loadCompare(id: string): Promise<void> {
  compareId.value = id; compareSnapshot.value = undefined;
  if (!id || !draft.snapshot || id === draft.snapshot.configId) return;
  const active = id; const sourceId = draft.snapshot.configId; const sourceRevision = draft.snapshot.revision; const requestId = ++compareRequest;
  try { const result = await api.read(id); if (requestId === compareRequest && compareId.value === active && draft.snapshot?.configId === sourceId && draft.snapshot.revision === sourceRevision && result.configId === active) compareSnapshot.value = result; }
  catch { if (requestId === compareRequest && compareId.value === active && draft.snapshot?.configId === sourceId) await announceError('비교 대상을 읽을 수 없습니다.'); }
}

async function removeTarget(id: string): Promise<void> {
  if (blocked.value || !targets.value.some(target => target.configId === id) || !window.confirm('이 대상을 현재 탭의 등록 목록에서 제거하시겠습니까? 원본 파일은 변경되지 않습니다.')) return;
  if (draft.snapshot?.configId === id) {
    const next = targets.value.find(target => target.configId !== id);
    if (next) {
      await switchTarget(next.configId);
      if (draft.snapshot?.configId === id) return;
    } else {
      if ((draft.dirty || errors.value.size > 0) && !window.confirm('현재 편집 중인 변경사항도 버리고 대상을 닫으시겠습니까?')) return;
      draft.clear(); editorEpoch.value++; errors.value = new Set(); page.value = 'dashboard'; backups.value = []; backupRequest++;
    }
  }
  targets.value = targets.value.filter(target => target.configId !== id);
  if (compareId.value === id) { compareId.value = ''; compareSnapshot.value = undefined; compareRequest++; }
}

function comparisonRows(): {path: string; current: string; other: string}[] {
  const left = draft.snapshot?.values || {}; const right = compareSnapshot.value?.values || {};
  type Compared = {segments: string[]; shown: string; identity: string};
  const flatten = (value: unknown, segments: string[], out: Map<string,Compared>) => {
    if (record(value) && !(value.redacted === true || value.unchanged === true) && Object.keys(value).length) {
      for (const [key, item] of Object.entries(value)) flatten(item, [...segments, key], out);
    } else {
      const identity = JSON.stringify(value);
      const shown = record(value) && (value.redacted === true || value.unchanged === true) ? display(value)
        : typeof value === 'string' ? JSON.stringify(value)
          : Array.isArray(value) ? `${JSON.stringify(value)} · array`
            : record(value) ? `${JSON.stringify(value)} · object`
              : value === null ? 'null · null' : `${String(value)} · ${typeof value}`;
      out.set(JSON.stringify(segments), {segments, shown, identity});
    }
  };
  const a = new Map<string,Compared>(); const b = new Map<string,Compared>(); flatten(left, [], a); flatten(right, [], b);
  return [...new Set([...a.keys(), ...b.keys()])].filter(key => a.get(key)?.identity !== b.get(key)?.identity).map(key => ({path: JSON.stringify((a.get(key) || b.get(key))?.segments ?? []), current: a.get(key)?.shown ?? '미설정', other: b.get(key)?.shown ?? '미설정'}));
}

async function navigate(target: string): Promise<void> {
  if (blocked.value) {
    return;
  }
  page.value = target;
  backupRequest++;
  if (target === 'backups' && draft.snapshot) {
    working.value = true;
    try {
      const requestId = backupRequest; const configId = draft.snapshot.configId;
      const items = await api.backups(configId);
      if (requestId === backupRequest && draft.snapshot?.configId === configId && page.value === 'backups') backups.value = items;
    } catch {
      if (page.value === 'backups' && draft.snapshot?.configId) await announceError('백업 이력을 읽을 수 없습니다. 파일과 편집 내용은 유지됩니다.');
    } finally {
      working.value = false;
    }
  }
}

async function review(): Promise<void> {
  if (blocked.value || readonly.value || errors.value.size > 0) {
    return;
  }
  if (await draft.review(api)) {
    page.value = 'review';
  }
}

async function save(): Promise<void> {
  if (!draft.preview || blocked.value || errors.value.size > 0 || readonly.value) {
    return;
  }
  if (await draft.save(api)) {
    compareSnapshot.value = undefined; compareRequest++;
    page.value = 'settings';
  }
}

async function reset(): Promise<void> {
  if (!draft.snapshot || blocked.value || !window.confirm('입력한 변경사항을 버리고 현재 원본을 다시 읽으시겠습니까?')) {
    return;
  }
  working.value = true;
  try {
    const reloaded = await api.read(draft.snapshot.configId);
    draft.load(reloaded); editorEpoch.value++;
    compareSnapshot.value = undefined; compareRequest++;
    errors.value = new Set();
    message.value = '변경사항을 취소했습니다.';
  } catch {
    await announceError('원본을 다시 읽을 수 없습니다. 기존 입력은 유지됩니다.');
  } finally {
    working.value = false;
  }
}

function display(value: unknown): string {
  if (record(value) && (value.redacted === true || value.unchanged === true)) {
    return '•••••• · 비밀 유지';
  }
  if (record(value) && typeof value.present === 'boolean') {
    return value.present ? display(value.value) : '미설정';
  }
  if (Array.isArray(value)) {
    return `[${value.map(item => display(item)).join(', ')}]`;
  }
  if (record(value)) {
    return Object.entries(value).map(([key, item]) => `${key}: ${display(item)}`).join(', ');
  }
  return value === undefined ? '미설정' : String(value);
}

function targetRoot(path: string): string {
  const normalized = path.replace(/\\/g, '/');
  const match = normalized.match(/^(.*)\/\.codex\/config\.toml$/i);
  return match?.[1] || '경로에서 확인 불가';
}

function unload(event: BeforeUnloadEvent): void {
  if (draft.dirty || draft.busy || errors.value.size > 0) {
    event.preventDefault();
    event.returnValue = '';
  }
}

onMounted(() => { window.addEventListener('beforeunload', unload); });
onUnmounted(() => { window.removeEventListener('beforeunload', unload); });
</script>

<template>
  <div class="cc-app">
    <a class="cc-skip" href="#main">본문으로 건너뛰기</a>
    <aside class="cc-sidebar">
      <div class="cc-brand"><span class="cc-logo">⌘</span><div>Codex<span>Control Center</span></div></div>
      <label class="cc-nav-label" for="sidebar-target">편집 대상</label>
      <select id="sidebar-target" aria-label="사이드바 대상 선택" :disabled="blocked" :value="draft.snapshot?.configId || ''" @change="switchTarget(($event.target as HTMLSelectElement).value)"><option value="" disabled>대상 선택…</option><option v-for="target in targets" :key="target.configId" :value="target.configId">{{ target.scope === 'global' ? 'Global · 사용자 지정' : target.scope === 'project' ? 'Project · 사용자 지정' : '파일' }} · {{ target.label }}</option></select>
      <p class="cc-nav-label">워크스페이스</p>
      <nav aria-label="주 내비게이션">
        <button v-for="item in menu" :key="item.id" :class="{'cc-active': page === item.id}"
          :aria-label="`${item.label} ${item.english}`"
          :aria-current="page === item.id ? 'page' : undefined" :disabled="blocked" @click="navigate(item.id)">
          <span class="cc-nav-icon" aria-hidden="true">{{ item.icon }}</span>
          <span>{{ item.label }}<small>{{ item.english }}</small></span>
          <span v-if="item.id === 'app'" class="cc-unavailable">별도</span>
        </button>
      </nav>
      <div class="cc-sidebar-foot"><span class="cc-dot"></span>로컬 인증 없음<p>외부 MCP·훅 실행 없음</p></div>
    </aside>
    <div class="cc-workspace">
      <header class="cc-topbar"><div><span class="cc-muted">현재 대상 · {{ targets.find(target => target.configId === draft.snapshot?.configId)?.scope === 'global' ? 'Global · 사용자 지정 분류' : targets.find(target => target.configId === draft.snapshot?.configId)?.scope === 'project' ? 'Project · 사용자 지정 분류' : '파일' }}</span><div class="cc-path">{{ draft.snapshot?.displayPath || '선택한 설정 파일이 없습니다.' }}</div><select v-if="targets.length" aria-label="등록된 대상 전환" :disabled="blocked" :value="draft.snapshot?.configId" @change="switchTarget(($event.target as HTMLSelectElement).value)"><option v-for="target in targets" :key="target.configId" :value="target.configId">{{ target.scope === 'global' ? 'Global · 사용자 지정' : target.scope === 'project' ? 'Project · 사용자 지정' : '파일' }} · {{ target.label }} · 탭 내 등록</option></select></div>
        <span class="cc-status" :class="{'cc-dirty': draft.dirty}">{{ draft.dirty ? '저장되지 않은 변경사항' : draft.snapshot ? '변경사항 없음' : '시작 대기' }}</span>
        <button data-testid="open-file" :disabled="blocked" @click="() => openFile()">파일 열기</button>
      </header>
      <main id="main" class="cc-main">
        <div class="cc-page-title"><div><p class="cc-eyebrow">로컬 설정 작업 공간</p><h1>{{ title?.label }}</h1><p class="cc-muted">{{ title?.english }} · 변경사항은 명시적으로 저장하기 전까지 원본에 반영되지 않습니다.</p></div><span class="cc-badge">1차 구현</span></div>
        <div v-if="failure || draft.error" ref="errorPanel" class="cc-banner cc-error" role="alert" tabindex="-1">{{ failure || draft.error }} <button class="cc-link" @click="failure = ''; draft.error = ''">닫기</button></div>
        <div v-if="draft.validationErrors.length" class="cc-banner cc-error" role="alert"><p>검증 오류 {{ draft.validationErrors.length }}개</p><ul><li v-for="(issue, index) in draft.validationErrors" :key="index">{{ display(issue) }}</li></ul></div>
        <div v-if="message || draft.notice" class="cc-banner" role="status">{{ draft.notice || message }}</div>
        <div v-if="working || draft.busy" class="cc-banner" role="status">처리 중입니다. 중복 요청은 차단됩니다.</div>

        <template v-if="page === 'dashboard'">
          <section class="cc-hero"><span class="cc-badge">파일 기반 · 로컬 전용</span><h2>설정을 열고,<br>변경사항을 검토하세요.</h2><p>OS 파일 선택기를 통해 config.toml을 선택합니다.<br>검증과 백업을 거친 변경만 저장할 수 있습니다.</p><button class="cc-primary" :disabled="blocked" @click="() => openFile()">설정 파일 선택하기 →</button></section>
          <div class="cc-dashboard-grid"><section class="cc-panel cc-global-card"><div class="cc-list-head"><h2>전역 설정 <small>Global</small></h2><span class="cc-badge">{{ targets.some(target => target.scope === 'global') ? '등록됨' : '미등록' }}</span></div><p>이 탭에서 전역으로 사용할 파일을 직접 지정합니다. 앱의 기본 경로를 추측하지 않습니다.</p><p v-if="targets.some(target => target.scope === 'global')"><code>{{ targets.find(target => target.scope === 'global')?.displayPath }}</code></p><div class="cc-quick-actions"><button data-testid="choose-global" :disabled="blocked" @click="openFile('global')">전역 파일 선택</button><button v-if="targets.some(target => target.scope === 'global')" :disabled="blocked" @click="removeTarget(targets.find(target => target.scope === 'global')!.configId)">등록 해제</button></div></section><section class="cc-panel"><h2>등록 프로젝트 <small>{{ projectTargets.length }}</small></h2><p>등록한 프로젝트별 config.toml을 탭을 사용하는 동안 관리합니다. 폴더 자동 검색은 제공하지 않습니다.</p><div class="cc-quick-actions"><button data-testid="choose-project" :disabled="blocked" @click="openFile('project')">＋ 프로젝트 등록</button><button :disabled="blocked" @click="openFile('file')">파일 열기</button><button :disabled="blocked" @click="navigate('compare')">설정 비교</button></div><span class="cc-badge">탭 메모리만 · 새로고침 시 초기화</span></section></div>
          <section class="cc-panel cc-project-list"><div class="cc-list-head"><h2>프로젝트 설정</h2><span class="cc-badge">{{ projectTargets.length }}개 등록</span></div><p v-if="!projectTargets.length" class="cc-empty">프로젝트 설정이 없습니다. 위의 프로젝트 등록으로 실제 설정 파일을 선택하세요.</p><div class="cc-table-wrap"><table class="cc-table"><thead><tr><th>프로젝트</th><th>프로젝트 경로</th><th>설정 파일</th><th>작업</th></tr></thead><tbody><tr v-for="target in projectTargets" :key="target.configId"><td><strong>{{ target.label }}</strong></td><td><code>{{ targetRoot(target.displayPath) }}</code></td><td><code>{{ target.displayPath }}</code></td><td><div class="cc-quick-actions"><button :disabled="blocked" @click="switchTarget(target.configId)">설정 열기</button><button :disabled="blocked" @click="removeTarget(target.configId)">등록 해제</button></div></td></tr></tbody></table></div></section>
        </template>

        <div v-show="page === 'settings'">
          <div class="cc-banner cc-warning">공식 스키마 전체 지원은 검증되지 않음 · {{ readonly ? '읽기 전용 · 검증된 스키마 선택 필요' : '로컬 주입 스키마의 제한된 편집만 제공' }}</div>
          <div v-if="draft.snapshot" class="cc-toolbar"><strong>현재 편집 대상</strong><span class="cc-badge">{{ targets.find(target => target.configId === draft.snapshot?.configId)?.scope === 'global' ? 'Global · 사용자 지정' : targets.find(target => target.configId === draft.snapshot?.configId)?.scope === 'project' ? 'Project · 사용자 지정' : '파일' }}</span><code>{{ draft.snapshot.displayPath }}</code><span class="cc-muted">폴더 소유권이나 설정 역할을 자동 확인하지 않습니다.</span></div>
          <div class="cc-settings-grid"><section class="cc-panel">
            <div class="cc-toolbar"><input v-model="search" aria-label="설정 검색" placeholder="키 또는 설명 검색…"><select v-model="filter" aria-label="설정 상태 필터"><option value="all">전체 설정</option><option value="set">설정됨</option><option value="unset">미설정</option></select></div>
            <div class="cc-result-count" role="status">검색 결과 {{ fields.length }}개</div>
            <p v-if="!draft.snapshot" class="cc-empty">먼저 설정 파일을 여세요.</p>
            <p v-else-if="fields.length === 0" class="cc-empty">일치하는 설정이 없습니다. {{ readonly ? '스키마가 없으므로 편집 필드를 추정하지 않습니다.' : '' }}</p>
            <SchemaField v-for="field in draft.snapshot?.fields ?? []" v-show="fields.includes(field)"
              :key="`${editorEpoch}:${draft.snapshot?.configId}:${draft.snapshot?.revision}:${JSON.stringify(field.pathSegments)}`" :field="field"
              :value="fieldState(field).value" :present="fieldState(field).present" :disabled="blocked || readonly"
              @edit="draft.edit($event)" @invalid="invalid(field, $event)" />
          </section><aside class="cc-panel cc-help"><h2>안전한 편집</h2><p>미설정, false, 0, 빈 문자열은 서로 다른 값입니다.</p><hr><h3>저장 순서</h3><ol><li>타입별 폼에서 수정</li><li>변경 검토 및 서버 검증</li><li>마스킹 diff 확인</li><li>저장 확정</li></ol><p>지원하지 않는 참조·union·복합 타입은 읽기 전용입니다. 미인식 키는 삭제하지 않습니다.</p><p>비밀값은 변경하지 않으면 원본을 유지합니다.</p></aside></div>
          <footer class="cc-actions"><span>{{ draft.operations.length }}개 변경 · 자동 저장 안 함</span><button :disabled="blocked || (!draft.dirty && errors.size===0)" @click="reset">변경사항 초기화</button><button data-testid="review" class="cc-primary" :disabled="blocked || readonly || !draft.dirty || errors.size > 0" @click="review">변경 검토 →</button></footer>
        </div>

        <template v-if="page === 'review'">
          <section class="cc-panel"><h2>저장 전 검토</h2><p class="cc-muted">비밀값은 마스킹됩니다. 이 화면을 열기만 해서는 저장 또는 백업이 실행되지 않습니다.</p>
            <p v-if="!draft.preview" class="cc-empty">유효한 검토가 없습니다. 편집 후 변경 검토를 실행하세요.</p>
            <template v-else><div class="cc-banner cc-warning">로컬 스키마 검증 완료 · 공식 버전 대응은 검증되지 않음</div>
              <table class="cc-table"><thead><tr><th>설정 경로</th><th>변경 전</th><th>변경 후</th></tr></thead><tbody><tr v-for="(row, index) in draft.preview.maskedDiff" :key="index"><template v-if="record(row)"><td><code>{{ display(row.path) }}</code></td><td>{{ display(row.before) }}</td><td class="cc-added">{{ display(row.after) }}</td></template></tr></tbody></table>
              <p>검토 만료: {{ new Date(draft.preview.expiresAt * 1000).toLocaleString() }}</p>
              <p class="cc-muted">저장 시 이전 원본 백업 후 교체합니다. 외부 변경 충돌은 덮어쓰지 않습니다.</p>
            </template>
            <div class="cc-actions"><button :disabled="blocked" @click="navigate('settings')">편집으로 돌아가기</button><button class="cc-primary" :disabled="blocked || !draft.preview" @click="save">백업 후 저장 확정</button></div>
          </section>
        </template>

        <template v-if="page === 'backups'">
          <section class="cc-panel"><h2>원본 보호 이력</h2><p>백업에는 비밀값이 포함될 수 있습니다. 이 화면은 메타데이터만 표시합니다.</p><button :disabled="blocked || !draft.snapshot" @click="navigate('backups')">이력 새로고침</button>
            <p v-if="!backups.length" class="cc-empty">{{ draft.snapshot ? '저장된 백업이 없습니다.' : '설정 파일을 먼저 선택하세요.' }}</p>
            <table v-else class="cc-table"><thead><tr><th>백업 ID</th><th>원본 revision</th><th>크기</th></tr></thead><tbody><tr v-for="backup in backups" :key="String(backup.backupId)"><td><code>{{ backup.backupId }}</code></td><td><code>{{ backup.revision }}</code></td><td>{{ backup.byteSize }} B</td></tr></tbody></table>
            <div class="cc-banner cc-warning">복원·비교·수동 백업·삭제는 이번 단계에서 미구현입니다.</div>
          </section>
        </template>

        <section v-if="page === 'compare'" class="cc-panel"><h2>등록된 설정 비교</h2><p>왼쪽은 현재 열려 있는 원본 snapshot, 오른쪽은 선택 대상을 재조회한 snapshot입니다. 편집 중인 draft는 비교하지 않습니다. 마스킹 표시를 보존하며 상속/병합 결과는 계산하지 않습니다.</p><p v-if="!draft.snapshot" class="cc-empty">먼저 비교할 설정 파일을 등록하세요.</p><template v-else><label>비교 대상 <select aria-label="비교 대상" :disabled="blocked" :value="compareId" @change="loadCompare(($event.target as HTMLSelectElement).value)"><option value="">비교 대상 선택…</option><option v-for="target in targets.filter(item => item.configId !== draft.snapshot?.configId)" :key="target.configId" :value="target.configId">{{ target.scope }} · {{ target.label }}</option></select></label><p v-if="compareSnapshot" class="cc-banner cc-warning">현재 대상 스키마: {{ draft.snapshot.schemaStatus }} · 비교 대상 스키마: {{ compareSnapshot.schemaStatus }}. 원본 값 차이이며 상속을 의미하지 않습니다.</p><p v-else class="cc-empty">비교하려면 다른 등록 대상을 선택하세요.</p><table v-if="compareSnapshot" class="cc-table"><thead><tr><th>키 경로 (JSON segment 배열)</th><th>현재 대상</th><th>비교 대상</th></tr></thead><tbody><tr v-for="row in comparisonRows()" :key="row.path"><td><code>{{ row.path }}</code></td><td>{{ row.current }}</td><td>{{ row.other }}</td></tr></tbody></table><p v-if="compareSnapshot && comparisonRows().length === 0">차이가 없습니다.</p></template></section>
        <div v-show="page === 'mcp'"><McpEditor :key="editorEpoch" :snapshot="draft.snapshot" :operations="draft.operations" :disabled="blocked || readonly" @edit="draft.edit($event)" @invalid="(field, value) => invalid(field, value)"/><footer class="cc-actions"><span>{{draft.operations.length}}개 변경 · 자동 저장 안 함</span><button :disabled="blocked || (!draft.dirty && errors.size===0)" @click="reset">변경사항 초기화</button><button data-testid="mcp-review" class="cc-primary" :disabled="blocked || readonly || !draft.dirty || errors.size>0" @click="review">변경 검토 →</button></footer></div>
        <div v-show="page === 'skills'"><SkillsExplorer :api="api" :disabled="blocked"/></div>
        <section v-if="page === 'app'" class="cc-panel"><h2>앱 자체 브리지</h2><p>이 앱의 로컬 브리지 상태는 외부 MCP 서버 설정(config.toml)과 별개입니다. 연결/실행 기능은 제공하지 않습니다.</p><p class="cc-banner cc-warning">로컬 stdio 브리지 연결 상태는 이 화면에서 검증되지 않음</p></section>
      </main>
      <div class="cc-bottom"><span>Codex Control Center · 로컬 전용</span><span>선택 ID 기반 접근 · 명령 실행 없음</span></div>
    </div>
  </div>
</template>

