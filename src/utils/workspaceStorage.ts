const storageKey = 'valuation-research-workspace-v2';
interface Records { revision: number; records: Record<string, string> }

function readEnvelope(): Records {
  const raw = localStorage.getItem(storageKey);
  if (!raw) return { revision: 0, records: {} };
  const value = JSON.parse(raw) as Records;
  if (!Number.isSafeInteger(value.revision) || !value.records || typeof value.records !== 'object') {
    throw new Error('工作区存储无法读取。');
  }
  return value;
}

export function readRecord(key: string) {
  return readEnvelope().records[key] ?? localStorage.getItem(key);
}

export function writeRecord(key: string, value: string, lastRead?: string | null) {
  const envelope = readEnvelope();
  const actual = envelope.records[key] ?? localStorage.getItem(key);
  if (lastRead !== undefined && lastRead !== actual) throw new Error('工作区已在另一个页面更新，请刷新后重试。');
  if (actual === value) return;
  localStorage.setItem(storageKey, JSON.stringify({ revision: envelope.revision + 1, records: { ...envelope.records, [key]: value } }));
}

export function readWorkspaceRecords(keys: string[]) {
  const envelope = readEnvelope();
  return {
    revision: envelope.revision,
    records: Object.fromEntries(keys.map(key => [key, envelope.records[key] ?? localStorage.getItem(key)])),
  };
}

export function writeWorkspaceRecords(records: Record<string, string>, expected: ReturnType<typeof readWorkspaceRecords>) {
  const envelope = readEnvelope();
  if (envelope.revision !== expected.revision || Object.keys(expected.records)
    .some(key => (envelope.records[key] ?? localStorage.getItem(key)) !== expected.records[key])) {
    throw new Error('工作区已在另一页面更新。请重新预览导入。');
  }
  localStorage.setItem(storageKey, JSON.stringify({ revision: envelope.revision + 1, records: { ...envelope.records, ...records } }));
}
