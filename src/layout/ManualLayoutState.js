function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export class ManualLayoutState {
  constructor(serialized = '{}') {
    this.records = {};
    this.import(serialized);
  }

  import(serialized) {
    let parsed = {};
    if (typeof serialized === 'string') {
      try {
        parsed = JSON.parse(serialized);
      } catch {
        throw new Error('manualLayoutRecords must contain valid JSON');
      }
    } else if (isObject(serialized)) {
      parsed = serialized;
    }
    if (!isObject(parsed)) throw new Error('manualLayoutRecords must be a JSON object');

    const records = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!isObject(value) ||
          !validNumber(value.x) ||
          !validNumber(value.y) ||
          typeof value.locked !== 'boolean') {
        continue;
      }
      records[key] = { x: value.x, y: value.y, locked: value.locked };
    }
    this.records = records;
  }

  serialize() {
    return JSON.stringify(this.records);
  }

  key(viewType, datasetId, nodeId) {
    return `${viewType}:${datasetId}:${nodeId}`;
  }

  get(viewType, datasetId, nodeId) {
    return this.records[this.key(viewType, datasetId, nodeId)] || null;
  }

  set(viewType, datasetId, nodeId, record) {
    if (!validNumber(record?.x) || !validNumber(record?.y)) return false;
    this.records[this.key(viewType, datasetId, nodeId)] = {
      x: record.x,
      y: record.y,
      locked: Boolean(record.locked),
    };
    return true;
  }

  setLocked(viewType, datasetId, nodeId, locked) {
    const key = this.key(viewType, datasetId, nodeId);
    if (!this.records[key]) return false;
    this.records[key].locked = Boolean(locked);
    return true;
  }

  remove(viewType, datasetId, nodeId) {
    delete this.records[this.key(viewType, datasetId, nodeId)];
  }

  clearDataset(viewType, datasetId) {
    const prefix = `${viewType}:${datasetId}:`;
    for (const key of Object.keys(this.records)) {
      if (key.startsWith(prefix)) delete this.records[key];
    }
  }
}
