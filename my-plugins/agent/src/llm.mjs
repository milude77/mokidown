const DEFAULT_CHAT_PATH = '/chat/completions';
const TOOL_UNSUPPORTED_STATUS = new Set([400, 404, 422, 501]);

const clampNumber = (value, min, max, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
};

export function inputLimit(config) {
  return Math.round(clampNumber(config?.maxInputChars, 1000, 50000, 12000));
}

function normalizeToolCalls(calls) {
  return [...calls.entries()]
    .filter(([, call]) => call.name)
    .sort((a, b) => a[0] - b[0])
    .map(([index, call]) => ({
      id: call.id || `call_${index}`,
      type: 'function',
      function: { name: call.name, arguments: call.arguments || '{}' },
    }));
}

/**
 * Incrementally parses OpenAI-compatible SSE replies.
 *
 * Network chunks can split lines or multi-byte text at arbitrary points, so
 * only complete lines are consumed and the remainder stays buffered.
 * Tool calls arrive as fragments that must be stitched together by index.
 */
export function createSseAccumulator(onDelta) {
  let content = '';
  let buffered = '';
  let sawEvent = false;
  let error = '';
  const calls = new Map();
  const collectToolCalls = (fragments) => {
    if (!Array.isArray(fragments)) return;
    for (const fragment of fragments) {
      const index = Number.isSafeInteger(fragment?.index) ? fragment.index : calls.size;
      const entry = calls.get(index) || { id: '', name: '', arguments: '' };
      if (typeof fragment?.id === 'string' && fragment.id) entry.id = fragment.id;
      if (typeof fragment?.function?.name === 'string') entry.name += fragment.function.name;
      if (typeof fragment?.function?.arguments === 'string')
        entry.arguments += fragment.function.arguments;
      calls.set(index, entry);
    }
  };
  const consume = (line) => {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data) return;
    sawEvent = true;
    if (data === '[DONE]') return;
    let parsed;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    const choice = parsed?.choices?.[0];
    const delta = choice?.delta?.content;
    const message = choice?.message;
    if (typeof delta === 'string' && delta) {
      content += delta;
      onDelta?.(delta);
    } else if (!content && typeof message?.content === 'string' && message.content) {
      content = message.content;
      onDelta?.(message.content);
    }
    collectToolCalls(choice?.delta?.tool_calls);
    collectToolCalls(message?.tool_calls);
    if (typeof parsed?.error?.message === 'string' && !error) error = parsed.error.message.slice(0, 300);
  };
  return {
    push(chunk) {
      buffered += String(chunk ?? '');
      let index;
      while ((index = buffered.indexOf('\n')) >= 0) {
        consume(buffered.slice(0, index).replace(/\r$/, ''));
        buffered = buffered.slice(index + 1);
      }
    },
    finish() {
      if (buffered) consume(buffered.replace(/\r$/, ''));
      buffered = '';
      return { content, sawEvent, error, toolCalls: normalizeToolCalls(calls) };
    },
  };
}

async function streamChat(sdk, path, body, onDelta) {
  const accumulator = createSseAccumulator(onDelta);
  let result;
  try {
    result = await sdk.net.stream(
      path,
      { method: 'POST', body: { ...body, stream: true } },
      { onChunk: (chunk) => accumulator.push(chunk) },
    );
  } catch (error) {
    throw new Error(`NETWORK: ${String(error?.message || error)}`);
  }
  const { content, error: sseError, toolCalls } = accumulator.finish();
  const status = Number(result?.status || 0);
  const raw = String(result?.text || '');
  if (status < 200 || status >= 300) {
    let detail = sseError;
    if (!detail) {
      try {
        const data = JSON.parse(raw);
        detail = String(data?.error?.message || data?.message || '');
      } catch {
        detail = '';
      }
    }
    throw new Error(`HTTP_${status}${detail ? `: ${String(detail).slice(0, 300)}` : ''}`);
  }
  if (sseError) throw new Error(`HTTP_${status}: ${sseError}`);
  if (content.trim() || toolCalls.length) return { content, toolCalls };
  // Some OpenAI-compatible servers ignore `stream` and answer with plain JSON.
  try {
    const data = JSON.parse(raw);
    const message = data?.choices?.[0]?.message;
    const fallback = typeof message?.content === 'string' ? message.content : '';
    const fallbackCalls = new Map();
    for (const [index, call] of (Array.isArray(message?.tool_calls) ? message.tool_calls : []).entries()) {
      fallbackCalls.set(index, {
        id: typeof call?.id === 'string' ? call.id : '',
        name: String(call?.function?.name || ''),
        arguments: String(call?.function?.arguments || ''),
      });
    }
    const calls = normalizeToolCalls(fallbackCalls);
    if (fallback.trim() || calls.length) return { content: fallback, toolCalls: calls };
  } catch {
    // Fall through to the empty-response error.
  }
  throw new Error('EMPTY_RESPONSE');
}

async function requestChat(sdk, path, body) {
  let response;
  try {
    response = await sdk.net.request(path, {
      method: 'POST',
      body: { ...body, stream: false },
    });
  } catch (error) {
    throw new Error(`NETWORK: ${String(error?.message || error)}`);
  }
  const status = Number(response?.status || 0);
  const data = response?.data;
  if (status < 200 || status >= 300) {
    const detail = data?.error?.message || data?.message;
    throw new Error(`HTTP_${status}${detail ? `: ${String(detail).slice(0, 300)}` : ''}`);
  }
  const message = data?.choices?.[0]?.message;
  const content = typeof message?.content === 'string' ? message.content : '';
  const calls = new Map();
  for (const [index, call] of (Array.isArray(message?.tool_calls) ? message.tool_calls : []).entries()) {
    calls.set(index, {
      id: typeof call?.id === 'string' ? call.id : '',
      name: String(call?.function?.name || ''),
      arguments: String(call?.function?.arguments || ''),
    });
  }
  const toolCalls = normalizeToolCalls(calls);
  if (!content.trim() && !toolCalls.length) throw new Error('EMPTY_RESPONSE');
  return { content, toolCalls };
}

function chatPath(config) {
  const path = String(config?.chatPath || DEFAULT_CHAT_PATH).trim() || DEFAULT_CHAT_PATH;
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) throw new Error('INVALID_CHAT_PATH');
  return path;
}

/**
 * Runs one chat completion round, optionally advertising tools.
 * Returns { content, toolCalls } so callers can continue a tool loop.
 */
export async function chatRound(sdk, config, messages, { tools = null, onDelta } = {}) {
  if (!String(config?.endpoint || '').trim()) throw new Error('MISSING_ENDPOINT');
  const model = String(config?.model || '').trim();
  if (!model) throw new Error('MISSING_MODEL');
  const path = chatPath(config);
  const body = {
    model,
    messages,
    temperature: clampNumber(config?.temperature, 0, 2, 0.2),
    max_tokens: Math.round(clampNumber(config?.maxTokens, 256, 8192, 4096)),
  };
  const withTools = Array.isArray(tools) && tools.length > 0;
  if (withTools) {
    body.tools = tools;
    body.tool_choice = 'auto';
  }
  try {
    if (typeof onDelta === 'function' && typeof sdk.net.stream === 'function')
      return await streamChat(sdk, path, body, onDelta);
    return await requestChat(sdk, path, body);
  } catch (error) {
    // Servers without function-calling support usually reject the request outright.
    const status = Number(String(error?.message || '').match(/^HTTP_(\d{3})\b/)?.[1] || 0);
    if (withTools && TOOL_UNSUPPORTED_STATUS.has(status))
      throw new Error(`TOOLS_UNSUPPORTED: ${String(error?.message || error).slice(0, 300)}`);
    throw error;
  }
}

/**
 * Native OpenAI function-calling loop. Runs the model, executes requested
 * tools, feeds results back, and repeats until the model answers in text.
 */
export async function chatWithTools(
  sdk,
  config,
  messages,
  { tools, execute, onDelta, onTool, maxRounds = 8 } = {},
) {
  const conversation = [...messages];
  for (let round = 1; round <= maxRounds; round += 1) {
    const { content, toolCalls } = await chatRound(sdk, config, conversation, { tools, onDelta });
    if (!toolCalls.length) {
      const text = content.trim();
      if (!text) throw new Error('EMPTY_RESPONSE');
      return text;
    }
    conversation.push({ role: 'assistant', content: content || null, tool_calls: toolCalls });
    for (const call of toolCalls) {
      const name = call.function.name;
      let args = {};
      let result;
      let failed = false;
      try {
        args = call.function.arguments ? JSON.parse(call.function.arguments) : {};
      } catch {
        failed = true;
        result = { error: 'INVALID_ARGUMENTS' };
      }
      onTool?.({ phase: 'start', id: call.id, name, arguments: args });
      if (!failed) {
        try {
          result = await execute(name, args);
        } catch (error) {
          failed = true;
          result = { error: String(error?.message || error || 'TOOL_FAILED') };
        }
      }
      onTool?.({ phase: 'end', id: call.id, name, result, failed });
      conversation.push({
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify(result ?? null).slice(0, 16000),
      });
    }
  }
  throw new Error('TOOL_ROUNDS_EXCEEDED');
}

export async function chat(sdk, config, messages, { onDelta } = {}) {
  const { content } = await chatRound(sdk, config, messages, { onDelta });
  if (!content.trim()) throw new Error('EMPTY_RESPONSE');
  return content;
}

export function friendlyError(error) {
  const message = String(error?.message || error || '').trim() || '未知错误';
  if (message === 'MISSING_ENDPOINT') return '请先在右侧 Moki Agent 面板（齿轮）或插件设置中填写 API 地址';
  if (message === 'MISSING_MODEL') return '请先在右侧 Moki Agent 面板（齿轮）或插件设置中填写模型名称';
  if (message === 'EMPTY_RESPONSE') return '模型没有返回内容，请重试或更换模型';
  if (message === 'INVALID_CHAT_PATH') return '补全路径必须以 / 开头，且不能包含反斜杠';
  if (message === 'INVALID_ENDPOINT') return 'API 地址需要是以 http:// 或 https:// 开头的有效地址';
  if (message === 'NO_DOCUMENT') return '请先打开一个文档';
  if (message === 'NO_SELECTION') return '请先在源码模式下选中要润色或改写的文本';
  if (message === 'EMPTY_DOCUMENT') return '当前文档为空';
  if (message === 'EDIT_DISABLED') return '编辑权限未开启：请打开右侧 Agent 面板的齿轮，勾选「允许修改文档」并保存';
  if (message === 'INVALID_ACTION') return '对比操作缺少文档信息，请重新生成';
  if (message === 'DOCUMENT_CHANGED') return '文档在生成期间发生了变化，请重新执行';
  if (message === 'BUSY') return 'Moki Agent 正在处理，请稍候';
  if (message.startsWith('TOOLS_UNSUPPORTED'))
    return `当前模型不支持工具调用（function calling），无法读取或修改工作区文件。请更换支持工具的模型。${message.includes(':') ? `\n${message.slice(message.indexOf(':') + 1).trim()}` : ''}`;
  if (message === 'TOOL_ROUNDS_EXCEEDED') return '工具调用轮次超过上限（8 轮），请把任务拆小后重试';
  if (message === 'PATH_REQUIRED') return '该工具需要提供文件路径';
  if (message === 'QUERY_REQUIRED') return '该工具需要提供检索关键词';
  if (message === 'EDITS_REQUIRED') return '该工具需要提供修改内容';
  if (message === 'CONTENT_REQUIRED') return '写入文件需要提供完整内容（content 可以为空字符串）';
  if (message.startsWith('NO_MATCH')) return `没有找到可替换的文本，find 必须在目标中逐字出现且只出现一次${message.includes('(') ? `（${message.slice(message.indexOf('(') + 1, message.lastIndexOf(')'))}）` : ''}`;
  if (message === 'WORKSPACE_WRITE_DISABLED') return '工作区写入未开启：请打开右侧 Agent 面板的齿轮，勾选「允许修改工作区文件」并保存';
  if (message === 'FILE_NOT_FOUND') return '找不到该文件（可能已删除或类型不在插件权限内）';
  if (message === 'Choose a workspace first') return '请先打开文件夹（工作区）后再使用该能力';
  if (message.startsWith('UNKNOWN_TOOL')) return '模型请求了未知工具，请重试或更换模型';
  if (message === 'INVALID_ARGUMENTS') return '模型返回的工具参数不是有效 JSON，请重试';
  const tooLong = message.match(/^INPUT_TOO_LONG:(\d+):(\d+)$/);
  if (tooLong) return `内容过长（${tooLong[1]} 字符，上限 ${tooLong[2]}），请选中部分内容或调大「最大输入字符数」`;
  if (message.startsWith('NETWORK:')) return `无法连接模型服务：${message.slice(8).trim()}`;
  if (message.startsWith('HTTP_')) return `模型服务返回错误：${message.replace(/^HTTP_/, 'HTTP ')}`;
  if (message === 'SOURCE_EDITOR_REQUIRED') return '该操作需要在源码模式下进行，请切换到源码编辑';
  if (message === 'DOCUMENT_NOT_MODIFIED') return '文档已被修改，请重新读取后再执行';
  if (/Configure the plugin access key first/i.test(message)) return '请先在插件设置中填写访问密钥（本地模型可填任意占位符）';
  if (/Plugin request timed out|timed out/i.test(message)) return '请求超时，请缩短内容、检查服务状态或换用更快的模型';
  if (/SERVICE_TIMEOUT|连接超时/.test(message)) return '连接模型服务超时，请检查网络、代理或服务状态';
  if (/exceeds 4 MiB/i.test(message)) return '模型响应超过 4 MiB，请减少输出长度';
  if (/PERMISSION_DENIED/.test(message)) return '插件缺少所需权限，请检查 manifest 声明';
  if (/Plugin stopped/.test(message)) return '插件已停止运行';
  if (/INVALID_MODEL_JSON/.test(message)) return '模型没有按 JSON 格式返回，请重试或更换模型';
  return message.slice(0, 300);
}
