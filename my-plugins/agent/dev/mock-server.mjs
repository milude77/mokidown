/* global process, console, setInterval, clearInterval */
import { createServer } from 'node:http';

const port = Number(process.env.PORT || 8787);
const limit = 4 * 1024 * 1024;

const readBody = (req) => new Promise((resolve, reject) => {
  let body = '';
  req.setEncoding('utf8');
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > limit) req.destroy(new Error('body too large'));
  });
  req.on('end', () => resolve(body));
  req.on('error', reject);
});

const between = (text, tag) => {
  const match = text.match(new RegExp(`<${tag}>\\n?([\\s\\S]*?)\\n?</${tag}>`));
  return match ? match[1] : text;
};

const uniqueLine = (text) => {
  const lines = text.split('\n').filter((line) => line.trim());
  for (const line of lines) {
    if (text.indexOf(line) === text.lastIndexOf(line)) return line;
  }
  return '';
};

const reply = (content) => JSON.stringify({
  choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
});

createServer(async (req, res) => {
  if (req.method !== 'POST' || !req.url?.endsWith('/chat/completions')) {
    res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: { message: 'mock: POST /v1/chat/completions only' } }));
    return;
  }
  let payload = {};
  try {
    payload = JSON.parse(await readBody(req));
  } catch {
    payload = {};
  }
  const messages = Array.isArray(payload.messages) ? payload.messages : [];
  const system = messages.filter((message) => message.role === 'system').map((message) => String(message.content || '')).join('\n');
  // Multi-turn chat replays history; intent belongs to the latest user turn.
  const userTurns = messages.filter((message) => message.role === 'user').map((message) => String(message.content || ''));
  const user = userTurns[userTurns.length - 1] || '';
  const task = (system.match(/任务代号：(rewrite|review|summary|chat|agent)/) || [])[1] || 'rewrite';
  const tools = Array.isArray(payload.tools) ? payload.tools : [];
  const toolResults = messages.filter((message) => message.role === 'tool');
  let content;

  // Simulate native function calling so the tool loop and step cards can be
  // exercised without a real model: first round picks a tool, then answers.
  const sendToolCall = (call) => {
    const toolCall = {
      id: `call_mock_${call.name}`,
      type: 'function',
      function: { name: call.name, arguments: JSON.stringify(call.args) },
    };
    console.log(`[mock] ${task} -> tool ${call.name}`);
    if (payload.stream === true) {
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      // Split the JSON arguments in two chunks to exercise fragment stitching.
      const args = toolCall.function.arguments;
      const half = Math.max(1, Math.floor(args.length / 2));
      const fragment = (part) =>
        `data: ${JSON.stringify({
          choices: [{ delta: { tool_calls: [{ index: 0, ...part }] } }],
        })}\n\n`;
      res.write(
        fragment({ id: toolCall.id, type: 'function', function: { name: call.name, arguments: args.slice(0, half) } }),
      );
      res.write(fragment({ function: { arguments: args.slice(half) } }));
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(
      JSON.stringify({
        choices: [{ message: { role: 'assistant', content: null, tool_calls: [toolCall] }, finish_reason: 'tool_calls' }],
      }),
    );
  };

  const editIntent = /修改|替换|改写|改一下|改成/.test(user);
  const createIntent = /创建|新建|生成|写一个|写出/.test(user);
  if (tools.length && !toolResults.length) {
    let call;
    if (editIntent) {
      const path = (user.match(/[\w./-]+\.(?:md|markdown|txt)/i) || [])[0];
      call = path ? { name: 'read_file', args: { path } } : { name: 'read_document', args: {} };
    } else if (createIntent) {
      const path = (user.match(/[\w./-]+\.(?:md|markdown|txt)/i) || [])[0] || 'notes/mock-note.md';
      const title = path.split('/').pop().replace(/\.[^.]+$/, '');
      call = { name: 'write_file', args: { path, content: `# ${title}\n\nmock 创建的内容。\n` } };
    } else if (/列出|目录|文件列表/.test(user)) call = { name: 'list_files', args: { path: '', depth: 2 } };
    else if (/搜索|查找|找到|提到/.test(user)) {
      const query = (user.match(/(?:搜索|查找|找到|提到)\s*[「"'《]?([^\s」"'》]+)/) || [])[1] || 'TODO';
      call = { name: 'search_files', args: { query } };
    } else if (/读取|读一下|查看|读出/.test(user)) {
      const path = (user.match(/[\w./-]+\.(?:md|markdown|txt)/i) || [])[0] || 'README.md';
      call = { name: 'read_file', args: { path } };
    } else call = { name: 'read_document', args: {} };
    sendToolCall(call);
    return;
  }

  if (tools.length && toolResults.length) {
    const last = toolResults[toolResults.length - 1];
    let parsed = null;
    try {
      parsed = JSON.parse(String(last.content || ''));
    } catch {
      parsed = null;
    }
    // After reading the target, ask for a one-line find/replace edit.
    if (editIntent && parsed && !parsed.error && !parsed.mode) {
      const fileContent =
        typeof parsed.content === 'string' && parsed.path
          ? parsed.content
          : parsed.document && typeof parsed.document.content === 'string'
            ? parsed.document.content
            : '';
      // Empty targets have nothing to find; exercise the full-write path.
      if (fileContent === '') {
        sendToolCall({
          name: 'write_file',
          args:
            typeof parsed.content === 'string' && parsed.path
              ? { path: parsed.path, content: '# mock 写入\n\n这是写入空文件的内容。\n' }
              : { content: '# mock 写入\n\n这是写入空文档的内容。\n' },
        });
        return;
      }
      const line = uniqueLine(fileContent);
      if (line) {
        const edit = { find: line, replace: `${line}（mock 修改）` };
        sendToolCall({
          name: 'edit_file',
          args:
            typeof parsed.content === 'string' && parsed.path
              ? { path: parsed.path, edits: [edit] }
              : { edits: [edit] },
        });
        return;
      }
    }
    const summary =
      parsed && parsed.error
        ? `工具返回错误：${parsed.error}`
        : `工具返回：${String(last.content || '').slice(0, 160)}`;
    content = `模拟工具调用完成。\n${summary}\n接入真实模型后会基于工具结果继续回答。`;
  } else if (task === 'review') {
    const find = uniqueLine(between(user, '文本'));
    content = JSON.stringify({ edits: find ? [{ find, replace: `${find}（模拟审阅）`, reason: '本地 mock' }] : [] });
  } else if (task === 'summary') {
    content = '模拟总结：\n- 这是本地 mock 服务返回的示例总结。\n- 接入真实模型后会替换为实际内容。';
  } else if (task === 'chat') {
    const documentMatch = system.match(/<文档>\n?([\s\S]*?)\n?<\/文档>/);
    const document = documentMatch ? documentMatch[1] : '';
    content = [
      '模拟对话回复：',
      `- 收到你的问题：${user.slice(0, 80)}`,
      document ? `- 已附带当前文档（${document.length} 字符）。` : '- 本次没有附带文档。',
      '- 接入真实模型后会返回实际回答。',
    ].join('\n');
  } else if (task === 'agent') {
    content = [
      '模拟 Agent 回复：',
      `- 收到你的问题：${user.slice(0, 80)}`,
      tools.length ? '- 本轮没有触发工具调用。' : '- 本次请求没有携带工具定义。',
      '- 接入真实模型后会自主选择工具。',
    ].join('\n');
  } else {
    content = JSON.stringify({ text: `${between(user, '原文')}\n\n（模拟改写）` });
  }
  console.log(`[mock] ${task} -> ${payload.model || 'unknown'} (${user.length} chars)`);
  if (payload.stream === true) {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    });
    const chars = Array.from(content);
    const pieces = [];
    for (let i = 0; i < chars.length; i += 4) pieces.push(chars.slice(i, i + 4).join(''));
    let index = 0;
    const timer = setInterval(() => {
      if (index >= pieces.length) {
        clearInterval(timer);
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: pieces[index++] } }] })}\n\n`);
    }, 25);
    req.on('close', () => clearInterval(timer));
    return;
  }
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
  res.end(reply(content));
}).listen(port, '127.0.0.1', () => {
  console.log(`Mock model server: http://127.0.0.1:${port}/v1/chat/completions`);
  console.log('插件设置：API 地址填 http://127.0.0.1:8787/v1，模型填 mock，密钥填任意占位符。');
});
