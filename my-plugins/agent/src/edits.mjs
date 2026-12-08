export function replaceAllEdit(current, next) {
  return { from: 0, to: current.length, text: next };
}

export function stripFence(value) {
  const text = String(value || '').trim();
  const match = text.match(/^```[a-zA-Z]*\s*\n([\s\S]*?)\n```$/);
  return match ? match[1].trim() : text;
}

export function parseJson(value) {
  const text = stripFence(value);
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(text.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

export function parseRewriteResult(value) {
  const parsed = parseJson(value);
  if (parsed && typeof parsed === 'object' && typeof parsed.text === 'string') return parsed.text.trim();
  if (parsed !== null) throw new Error('INVALID_MODEL_JSON: 返回的 JSON 缺少 text 字段');
  const text = stripFence(value);
  if (!text || text.startsWith('{') || text.startsWith('[')) throw new Error('INVALID_MODEL_JSON: 无法解析模型返回的 JSON');
  return text;
}

export function parseReviewResult(value) {
  const parsed = parseJson(value);
  if (!parsed || !Array.isArray(parsed.edits)) throw new Error('INVALID_MODEL_JSON: 返回的 JSON 缺少 edits 数组');
  return parsed.edits;
}

export function resolveFindReplace(content, proposals, limit = 200) {
  const edits = [];
  const skipped = [];
  const list = Array.isArray(proposals) ? proposals.slice(0, 1000) : [];
  for (const proposal of list) {
    if (edits.length >= limit) {
      skipped.push({ reason: 'limit' });
      break;
    }
    const find = proposal?.find;
    const replace = proposal?.replace;
    if (typeof find !== 'string' || !find || typeof replace !== 'string') {
      skipped.push({ reason: 'invalid' });
      continue;
    }
    const index = content.indexOf(find);
    if (index < 0) {
      skipped.push({ find, reason: 'not-found' });
      continue;
    }
    if (content.indexOf(find, index + 1) >= 0) {
      skipped.push({ find, reason: 'ambiguous' });
      continue;
    }
    const edit = { from: index, to: index + find.length, text: replace };
    if (edits.some((existing) => edit.from < existing.to && existing.from < edit.to)) {
      skipped.push({ find, reason: 'overlap' });
      continue;
    }
    edits.push(edit);
  }
  edits.sort((a, b) => a.from - b.from);
  return { edits, skipped };
}
