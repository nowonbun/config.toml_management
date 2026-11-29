import type {ConfigGateway, ConfigSnapshot, Operation, Preview, FieldDescriptor} from './contracts';
import type {SkillCatalog, SkillFile, SkillSummary, SkillFileSummary} from './contracts';

/** 원문 오류 및 비밀값 대신 고정 코드만 UI에 전달한다. */
export class ApiError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

/** 외부 JSON을 타입 확인 전에는 객체로 사용하지 않는다. */
export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  if (typeof value !== 'string') {
    throw new ApiError('INVALID_RESPONSE');
  }
  return value;
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) {
    throw new ApiError('INVALID_RESPONSE');
  }
  return value;
}

function strings(value: unknown): string[] {
  return list(value).map(item => text(item));
}

function object(value: unknown): Record<string, unknown> {
  if (!record(value)) {
    throw new ApiError('INVALID_RESPONSE');
  }
  return value;
}

function descriptor(value: unknown): FieldDescriptor {
  const field = object(value);
  if (typeof field.sensitivity !== 'boolean' || typeof field.editable !== 'boolean') {
    throw new ApiError('INVALID_RESPONSE');
  }
  return {
    pathSegments: strings(field.pathSegments), types: strings(field.types),
    description: text(field.description), renderer: text(field.renderer),
    sensitivity: field.sensitivity, editable: field.editable,
    enumValues: field.enumValues === undefined ? undefined : list(field.enumValues),
    itemTypes: field.itemTypes === undefined ? undefined : strings(field.itemTypes),
    additionalPropertyTypes: field.additionalPropertyTypes === undefined ? undefined : strings(field.additionalPropertyTypes),
    constraints: field.constraints === undefined ? undefined : object(field.constraints),
  };
}

function snapshot(value: unknown): ConfigSnapshot {
  const data = object(value);
  const validation = object(data.validation);
  return {
    configId: text(data.configId), revision: text(data.revision),
    displayPath: text(data.displayPath),
    values: object(data.values), schemaStatus: text(data.schemaStatus),
    fields: list(data.descriptors).map(item => descriptor(item)),
    validation: {errors: list(validation.errors), warnings: list(validation.warnings)},
    mcp: data.mcp === undefined ? undefined : (() => { const m = object(data.mcp); if (typeof m.editable !== 'boolean') throw new ApiError('INVALID_RESPONSE'); return {editable: m.editable, fields: list(m.fields).map(descriptor), serverFields: m.serverFields === undefined ? undefined : Object.fromEntries(Object.entries(object(m.serverFields)).map(([name, fields]) => [name, list(fields).map(descriptor)]))}; })(),
  };
}

function preview(value: unknown): Preview {
  const data = object(value);
  if (typeof data.expiresAt !== 'number' || !Number.isFinite(data.expiresAt)) {
    throw new ApiError('INVALID_RESPONSE');
  }
  return {
    previewId: text(data.previewId), baseRevision: text(data.baseRevision),
    patchHash: text(data.patchHash), expiresAt: data.expiresAt,
    maskedDiff: list(data.maskedDiff), errors: list(data.errors), warnings: list(data.warnings),
  };
}

function skillCatalog(value: unknown): SkillCatalog {
  const data = object(value);
  return {rootId: text(data.rootId), displayPath: text(data.displayPath), warnings: strings(data.warnings), skills: list(data.skills).map(item => {
    const skill = object(item);
    return {skillId: text(skill.skillId), name: text(skill.name), description: text(skill.description), entryFileId: text(skill.entryFileId), warnings: strings(skill.warnings), files: list(skill.files).map(fileValue => {
      const file = object(fileValue); const kind = text(file.kind);
      if (!['text', 'binary', 'blocked'].includes(kind) || !Number.isSafeInteger(file.byteSize) || (file.byteSize as number)<0) throw new ApiError('INVALID_RESPONSE');
      return {fileId: text(file.fileId), path: text(file.path), kind: kind as SkillFileSummary['kind'], byteSize: file.byteSize as number};
    })} satisfies SkillSummary;
  })};
}
function skillFile(value: unknown): SkillFile {
  const data = object(value);
  const language=text(data.language); if(!['markdown','text'].includes(language))throw new ApiError('INVALID_RESPONSE');
  return {fileId: text(data.fileId), path: text(data.path), content: text(data.content), language: language as SkillFile['language'], references: list(data.references).map(item => {
    const ref = object(item); const status = text(ref.status);
    if (!['resolved', 'unresolved', 'blocked'].includes(status)) throw new ApiError('INVALID_RESPONSE');
    const fileId=ref.fileId===undefined?undefined:text(ref.fileId); if(status==='resolved'&&!fileId)throw new ApiError('INVALID_RESPONSE');
    return {label: text(ref.label), target: text(ref.target), status: status as SkillFile['references'][number]['status'], fileId};
  })};
}

/** 인증 자격 증명 없이 로컬 API를 호출하며 임의 경로 입력 API를 제공하지 않는다. */
export class ApiClient implements ConfigGateway {
  constructor(private readonly fetcher: typeof fetch = (...args) => globalThis.fetch(...args)) {}

  async select(): Promise<string|undefined> {
    const data = object(await this.request('/dialogs/open', 'POST', {}));
    if (data.status === 'cancelled') {
      return undefined;
    }
    if (data.status !== 'selected') {
      throw new ApiError('INVALID_RESPONSE');
    }
    return text(data.selectionId);
  }

  async selectSkills(): Promise<string|undefined> {
    const data = object(await this.request('/dialogs/skills', 'POST', {}));
    if (data.status === 'cancelled') return undefined;
    if (data.status !== 'selected') throw new ApiError('INVALID_RESPONSE');
    return text(data.selectionId);
  }

  async openSkills(selectionId: string): Promise<SkillCatalog> { return skillCatalog(await this.request('/skills/open', 'POST', {selectionId})); }
  async skills(rootId: string): Promise<SkillCatalog> { const value=skillCatalog(await this.request(`/skills/${encodeURIComponent(rootId)}`, 'GET')); if(value.rootId!==rootId)throw new ApiError('INVALID_RESPONSE'); return value; }
  async skillFile(rootId: string, fileId: string): Promise<SkillFile> { const value=skillFile(await this.request(`/skills/${encodeURIComponent(rootId)}/files/${encodeURIComponent(fileId)}`, 'GET')); if(value.fileId!==fileId)throw new ApiError('INVALID_RESPONSE'); return value; }

  async open(selectionId: string): Promise<ConfigSnapshot> {
    return snapshot(await this.request('/configs/open', 'POST', {selectionId}));
  }

  async read(id: string): Promise<ConfigSnapshot> {
    return snapshot(await this.request(`/configs/${encodeURIComponent(id)}`, 'GET'));
  }

  async preview(id: string, baseRevision: string, operations: Operation[]): Promise<Preview> {
    return preview(await this.request(`/configs/${encodeURIComponent(id)}/preview`, 'POST', {baseRevision, operations}));
  }

  async save(id: string, checked: Preview, idempotencyKey: string) {
    const data = object(await this.request(`/configs/${encodeURIComponent(id)}`, 'PATCH', {
      previewId: checked.previewId, baseRevision: checked.baseRevision, idempotencyKey,
    }));
    return {revision: text(data.revision), backupId: text(data.backupId), warnings: list(data.warnings)};
  }

  async backups(id: string): Promise<Record<string, unknown>[]> {
    const data = object(await this.request(`/configs/${encodeURIComponent(id)}/backups`, 'GET'));
    return list(data.items).map(item => object(item));
  }

  private async request(path: string, method: string, body?: unknown): Promise<unknown> {
    const headers: Record<string, string> = {'Accept': 'application/json'};
    if (method !== 'GET') {
      headers['Content-Type'] = 'application/json';
    }
    const response = await this.fetcher(`/api/v1${path}`, {
      method, headers, credentials: 'omit', cache: 'no-store',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const envelope = object(await response.json());
    if (!response.ok) {
      const error = object(envelope.error);
      const code = text(error.code);
      throw new ApiError(/^[A-Z_]+$/.test(code) ? code : 'REQUEST_FAILED');
    }
    if (!('data' in envelope) || typeof envelope.requestId !== 'string') {
      throw new ApiError('INVALID_RESPONSE');
    }
    return envelope.data;
  }
}
