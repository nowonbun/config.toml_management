import {defineStore} from 'pinia';
import {computed, ref} from 'vue';
import type {ConfigGateway, ConfigSnapshot, Operation, Preview} from './contracts';
import {ApiError, record} from './api';

function containsMarker(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(item => containsMarker(item));
  }
  return record(value) && (value.unchanged === true || value.redacted === true ||
    Object.values(value).some(item => containsMarker(item)));
}

function cloneJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(item => cloneJson(item));
  }
  if (record(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneJson(item)]));
  }
  if (typeof value === 'string' || typeof value === 'boolean' || value === null ||
    (typeof value === 'number' && Number.isFinite(value))) {
    return value;
  }
  throw new Error('JSON 설정값만 편집할 수 있습니다.');
}

/** 한 Pinia 인스턴스의 편집 내용을 저장 없이 유지한다. */
export const useDraftStore = defineStore('configDraft', () => {
  const snapshot = ref<ConfigSnapshot>();
  const operations = ref<Operation[]>([]);
  const preview = ref<Preview>();
  const busy = ref(false);
  const error = ref('');
  const dirty = computed(() => operations.value.length > 0);
  const notice = ref('');
  const needsReload = ref(false);
  const validationErrors = ref<unknown[]>([]);
  let saveKey = '';

  function load(value: ConfigSnapshot): void {
    snapshot.value = value;
    operations.value = [];
    preview.value = undefined;
    error.value = '';
    notice.value = '';
    needsReload.value = false;
    validationErrors.value = [];
  }

  function clear(): void {
    snapshot.value = undefined;
    operations.value = [];
    preview.value = undefined;
    error.value = '';
    notice.value = '';
    needsReload.value = false;
    validationErrors.value = [];
    saveKey = '';
  }

  function edit(operation: Operation): void {
    if (busy.value || needsReload.value) {
      return;
    }
    if (operation.op === 'set' && containsMarker(operation.value)) {
      throw new Error('비밀 마스킹 표시는 설정값으로 저장할 수 없습니다.');
    }
    const pathKey = JSON.stringify(operation.path);
    if (operation.op === 'rename' || operation.op === 'clone') {
      operations.value.push({op: operation.op, path: [...operation.path], name: operation.name});
    } else {
      const last = operations.value.at(-1);
      const next = operation.op === 'set'
        ? {op: 'set' as const, path: [...operation.path], value: cloneJson(operation.value)}
        : {op: 'unset' as const, path: [...operation.path]};
      if (last && last.op !== 'rename' && last.op !== 'clone' && JSON.stringify(last.path) === pathKey) operations.value[operations.value.length - 1] = next;
      else operations.value.push(next);
    }
    preview.value = undefined;
    saveKey = '';
    error.value = '';
    notice.value = '';
    validationErrors.value = [];
  }

  async function review(gateway: ConfigGateway): Promise<boolean> {
    const current = snapshot.value;
    if (!current || !dirty.value || busy.value || needsReload.value || current.schemaStatus === 'UNVERIFIED') {
      return false;
    }
    busy.value = true;
    error.value = '';
    preview.value = undefined;
    try {
      const checked = await gateway.preview(current.configId, current.revision, operations.value);
      validationErrors.value = checked.errors;
      if (checked.errors.length > 0) {
        error.value = '설정 오류를 수정한 후 저장하세요.';
        return false;
      }
      preview.value = checked;
      saveKey = crypto.randomUUID();
      return true;
    } catch {
      error.value = '변경 검토에 실패했습니다. 입력은 유지됩니다.';
      return false;
    } finally {
      busy.value = false;
    }
  }

  async function save(gateway: ConfigGateway): Promise<boolean> {
    const current = snapshot.value;
    const checked = preview.value;
    if (!current || !checked || busy.value || checked.errors.length > 0 ||
      checked.baseRevision !== current.revision || checked.expiresAt * 1000 <= Date.now()) {
      return false;
    }
    busy.value = true;
    error.value = '';
    try {
      const result = await gateway.save(current.configId, checked, saveKey);
      operations.value = [];
      preview.value = undefined;
      snapshot.value = {...current, revision: result.revision};
      notice.value = result.warnings.includes('HISTORY_PENDING')
        ? '파일은 저장되었으나 이력 기록이 대기 중입니다. 중복 저장하지 마세요.'
        : '설정 파일을 저장했습니다.';
      try {
        snapshot.value = await gateway.read(current.configId);
      } catch {
        needsReload.value = true;
        error.value = '파일은 저장되었으나 다시 읽지 못했습니다. 재저장하지 말고 파일을 다시 여세요.';
      }
      return true;
    } catch (failure) {
      error.value = failure instanceof ApiError && failure.code === 'REVISION_CONFLICT'
        ? '파일이 외부에서 변경되어 저장하지 않았습니다. 입력은 유지됩니다. 다시 열어 비교하세요.'
        : '저장에 실패했습니다. 입력은 유지됩니다. 원본 상태를 확인하세요.';
      if (failure instanceof ApiError && failure.code === 'REVISION_CONFLICT') {
        preview.value = undefined;
      }
      return false;
    } finally {
      busy.value = false;
    }
  }

  function mayLeave(confirm: () => boolean): boolean {
    return !busy.value && (!dirty.value || confirm());
  }

  return {snapshot, operations, preview, busy, error, notice, needsReload, validationErrors,
    dirty, load, clear, edit, review, save, mayLeave};
});
