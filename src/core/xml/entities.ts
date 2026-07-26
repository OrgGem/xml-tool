const predefined: Record<string, string> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  quot: '"'
};

export function decodeXmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|[A-Za-z_:][\w.:-]*);/g, (raw, entity: string) => {
    if (entity.startsWith("#x")) {
      const codePoint = Number.parseInt(entity.slice(2), 16);
      return safeCodePoint(codePoint, raw);
    }
    if (entity.startsWith("#")) {
      const codePoint = Number.parseInt(entity.slice(1), 10);
      return safeCodePoint(codePoint, raw);
    }
    return predefined[entity] ?? raw;
  });
}

export function decodeXmlEntitiesWithOffsets(rawValue: string): { value: string; offsets: number[] } {
  const entityPattern = /&(#x[0-9a-fA-F]+|#\d+|[A-Za-z_:][\w.:-]*);/g;
  const offsets: number[] = [];
  let value = "";
  let rawCursor = 0;
  let match = entityPattern.exec(rawValue);

  const appendRaw = (start: number, end: number): void => {
    for (let index = start; index < end; index++) {
      offsets.push(index);
      value += rawValue[index];
    }
  };

  while (match !== null) {
    appendRaw(rawCursor, match.index);
    const rawEntity = match[0];
    const decoded = decodeXmlEntities(rawEntity);
    if (decoded === rawEntity) appendRaw(match.index, entityPattern.lastIndex);
    else {
      for (let index = 0; index < decoded.length; index++) offsets.push(match.index);
      value += decoded;
    }
    rawCursor = entityPattern.lastIndex;
    match = entityPattern.exec(rawValue);
  }
  appendRaw(rawCursor, rawValue.length);
  offsets.push(rawValue.length);
  return { value, offsets };
}

function safeCodePoint(codePoint: number, fallback: string): string {
  try {
    return String.fromCodePoint(codePoint);
  } catch {
    return fallback;
  }
}

export function encodeXmlTextValue(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function encodeXmlAttributeValue(value: string, quote: '"' | "'"): string {
  let result = value.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  result = quote === '"' ? result.replace(/"/g, "&quot;") : result.replace(/'/g, "&apos;");
  return result;
}
