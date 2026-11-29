/** 세션이 발급한 설정 ID와 마스킹된 값만 보관하는 설정 스냅샷. */
export interface ConfigSnapshot {
  configId: string;
  revision: string;
  displayPath?: string;
  values: Record<string, unknown>;
  schemaStatus: string;
  fields: FieldDescriptor[];
  validation: {errors: unknown[]; warnings: unknown[]};
  mcp?: {editable: boolean; fields: FieldDescriptor[]; serverFields?: Record<string, FieldDescriptor[]>};
}

/** JSON 경로를 점 분할하지 않는 타입별 UI 메타데이터. */
export interface FieldDescriptor {
  pathSegments: string[];
  types: string[];
  description: string;
  renderer: string;
  sensitivity: boolean;
  editable: boolean;
  enumValues?: unknown[];
  itemTypes?: string[];
  additionalPropertyTypes?: string[];
  constraints?: Record<string, unknown>;
}

export interface SkillCatalog {rootId: string; displayPath: string; skills: SkillSummary[]; warnings: string[]}
export interface SkillSummary {skillId: string; name: string; description: string; entryFileId: string; files: SkillFileSummary[]; warnings: string[]}
export interface SkillFileSummary {fileId: string; path: string; kind: 'text'|'binary'|'blocked'; byteSize: number}
export interface SkillFile {fileId: string; path: string; content: string; language: 'markdown'|'text'; references: {label: string; target: string; status: 'resolved'|'unresolved'|'blocked'; fileId?: string}[]}

/** 비밀 marker는 값으로 허용하지 않는 명시적 변경. */
export type Operation = SetOperation|UnsetOperation|{op: 'rename'|'clone'; path: string[]; name: string};

interface SetOperation {
  op: 'set';
  path: string[];
  value: unknown;
}

interface UnsetOperation {
  op: 'unset';
  path: string[];
}

/** 서버 검증을 통과한 한 draft에만 유효한 저장 권한. */
export interface Preview {
  previewId: string;
  baseRevision: string;
  patchHash: string;
  expiresAt: number;
  maskedDiff: unknown[];
  errors: unknown[];
  warnings: unknown[];
}

/** 저장 후 revision과 백업 ID를 반환하는 내부 서비스 경계. */
export interface ConfigGateway {
  preview(id: string, revision: string, operations: Operation[]): Promise<Preview>;
  save(id: string, preview: Preview, key: string): Promise<{revision: string; backupId: string; warnings: unknown[]}>;
  read(id: string): Promise<ConfigSnapshot>;
}
