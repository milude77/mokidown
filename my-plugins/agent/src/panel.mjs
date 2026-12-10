const STYLES = `
  :root {
    color-scheme: light;
    --bubble: #f5f5f7;
    --border: #e5e5e7;
    --text: #2c2c2e;
    --sec: #6d6d6f;
    --hover: #f0f0f2;
    --accent: #4091ff;
    --accent-contrast: #ffffff;
    --error: #ff3b30;
  }
  html[data-theme='dark'] {
    color-scheme: dark;
    --bubble: #2a2a2c;
    --border: #3a3a3c;
    --text: #f5f5f7;
    --sec: #98989d;
    --hover: rgba(255, 255, 255, 0.06);
    --accent: #5a9fff;
    --accent-contrast: #0b1220;
    --error: #ff453a;
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; }
  body {
    margin: 0;
    display: flex;
    flex-direction: column;
    /* 宿主右栏在壁纸模式下是透明的；面板文档保持透明，
       工作区底色/壁纸才能透过消息区显示出来。 */
    background: transparent;
    color: var(--text);
    font: 13px/1.55 'Poppins', 'Source-HanSan', system-ui, -apple-system, sans-serif;
  }
  .messages {
    flex: 1;
    overflow-y: auto;
    padding: 14px 14px 6px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .msg { max-width: 100%; word-break: break-word; }
  .msg-user {
    align-self: flex-end;
    max-width: 86%;
    padding: 7px 11px;
    border-radius: 12px 12px 2px 12px;
    background: var(--accent);
    color: var(--accent-contrast);
    white-space: pre-wrap;
  }
  .msg-assistant { align-self: stretch; }
  .msg-assistant p { margin: 0 0 6px; }
  .msg-assistant p:last-child { margin-bottom: 0; }
  .msg-assistant pre {
    margin: 6px 0;
    padding: 8px 10px;
    border-radius: 8px;
    background: var(--bubble);
    overflow-x: auto;
    font-family: 'JetBrains Mono', 'Source-HanSan', monospace;
    font-size: 12px;
  }
  .msg-assistant code {
    font-family: 'JetBrains Mono', 'Source-HanSan', monospace;
    font-size: 12px;
    background: var(--bubble);
    border-radius: 4px;
    padding: 1px 4px;
  }
  .msg-assistant pre code { background: none; padding: 0; }
  .msg-assistant a { color: var(--accent); }
  .msg-assistant.streaming::after {
    content: '▍';
    margin-left: 2px;
    color: var(--accent);
    animation: caret-blink 1s step-start infinite;
  }
  @keyframes caret-blink { 50% { opacity: 0; } }
  .msg-notice {
    align-self: stretch;
    padding: 6px 10px;
    border-radius: 8px;
    background: var(--bubble);
    color: var(--sec);
    font-size: 12px;
  }
  .msg-error {
    align-self: stretch;
    padding: 6px 10px;
    border-radius: 8px;
    background: color-mix(in srgb, var(--error) 10%, transparent);
    color: var(--error);
    font-size: 12px;
  }
  .msg-step {
    align-self: stretch;
    display: flex;
    gap: 8px;
    align-items: flex-start;
    padding: 7px 10px;
    border: 1px solid var(--border);
    border-radius: 10px;
    color: var(--sec);
    font-size: 12px;
  }
  .msg-step .dot {
    flex-shrink: 0;
    width: 7px;
    height: 7px;
    margin-top: 5px;
    border-radius: 50%;
    background: var(--accent);
    animation: pulse 1.2s infinite ease-in-out;
  }
  .msg-step.done .dot { animation: none; background: #34c759; }
  .msg-step.failed .dot { animation: none; background: var(--error); }
  .msg-step .step-name { color: var(--text); font-weight: 600; }
  .msg-step .step-error { margin-top: 2px; color: var(--error); }
  .thinking {
    display: inline-flex;
    gap: 4px;
    align-items: center;
    padding: 8px 12px;
    border-radius: 10px;
    background: var(--bubble);
  }
  .thinking i {
    width: 6px; height: 6px; border-radius: 50%;
    background: var(--sec);
    animation: pulse 1.2s infinite ease-in-out;
  }
  .thinking i:nth-child(2) { animation-delay: 0.15s; }
  .thinking i:nth-child(3) { animation-delay: 0.3s; }
  @keyframes pulse { 0%, 80%, 100% { opacity: 0.25; } 40% { opacity: 1; } }
  .quick {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 0 14px 8px;
  }
  .quick button {
    border: 1px solid var(--border);
    border-radius: 999px;
    background: transparent;
    color: var(--sec);
    font-size: 12px;
    padding: 4px 10px;
    cursor: pointer;
  }
  .quick button:hover:not(:disabled) { background: var(--hover); color: var(--text); }
  .quick button:disabled { opacity: 0.5; cursor: default; }
  .composer {
    flex-shrink: 0;
    padding: 8px 12px 10px;
    border-top: 1px solid var(--border);
  }
  .ctx {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    margin-bottom: 6px;
    color: var(--sec);
    font-size: 11px;
  }
  .ctx b { color: var(--text); font-weight: 600; }
  .ctx label { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }
  .ctx input { margin: 0; }
  .input-row { display: flex; gap: 8px; align-items: flex-end; }
  textarea {
    flex: 1;
    min-width: 0;
    resize: none;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: transparent;
    color: var(--text);
    font: inherit;
    padding: 8px 10px;
    outline: none;
  }
  textarea:focus { border-color: var(--accent); }
  .send {
    flex-shrink: 0;
    width: 32px;
    height: 32px;
    border: none;
    border-radius: 10px;
    background: var(--accent);
    color: var(--accent-contrast);
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .send:disabled { opacity: 0.45; cursor: default; }
  .send svg { width: 16px; height: 16px; }
  .hint { margin-top: 4px; color: var(--sec); font-size: 11px; opacity: 0.8; }
  .gear {
    margin-left: auto;
    flex-shrink: 0;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: transparent;
    color: var(--sec);
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .gear:hover, .gear.open { background: var(--hover); color: var(--text); }
  .gear svg { width: 14px; height: 14px; }
  .config {
    flex-shrink: 0;
    display: none;
    flex-direction: column;
    gap: 8px;
    max-height: 48%;
    overflow-y: auto;
    padding: 10px 12px 8px;
    border-top: 1px solid var(--border);
  }
  .config.open { display: flex; }
  .config label { display: flex; flex-direction: column; gap: 3px; color: var(--sec); font-size: 11px; }
  .config input[type='text'], .config input[type='number'], .config textarea {
    border: 1px solid var(--border);
    border-radius: 8px;
    background: transparent;
    color: var(--text);
    font: inherit;
    font-size: 12px;
    padding: 5px 8px;
    outline: none;
    min-width: 0;
  }
  .config input:focus, .config textarea:focus { border-color: var(--accent); }
  .config textarea { resize: vertical; min-height: 44px; }
  .config-row { display: flex; gap: 10px; align-items: flex-end; flex-wrap: wrap; }
  .config-row > label:first-child { width: 84px; }
  .config-check { flex-direction: row; align-items: center; gap: 5px; cursor: pointer; padding-bottom: 6px; }
  .config-check input { margin: 0; }
  .config-foot { display: flex; align-items: flex-end; justify-content: space-between; gap: 8px; padding-bottom: 4px; }
  .config-note { color: var(--sec); font-size: 11px; line-height: 1.45; }
  .config-save {
    flex-shrink: 0;
    border: none;
    border-radius: 8px;
    background: var(--accent);
    color: var(--accent-contrast);
    font-size: 12px;
    padding: 5px 14px;
    cursor: pointer;
  }
  .config-save:disabled { opacity: 0.45; cursor: default; }
`;

const BODY = `
  <div class="messages" id="messages"></div>
  <div class="quick">
    <button type="button" data-action="summarize">总结本文</button>
    <button type="button" data-action="review">审阅本文</button>
    <button type="button" data-action="polish">润色（选区/全文）</button>
  </div>
  <div class="config" id="config">
    <label>API 地址（含版本段）<input type="text" id="cfg-endpoint" placeholder="https://api.deepseek.com/v1" /></label>
    <label>模型名称<input type="text" id="cfg-model" placeholder="deepseek-chat" /></label>
    <div class="config-row">
      <label>温度<input type="number" id="cfg-temperature" min="0" max="2" step="0.1" /></label>
      <label class="config-check"><input type="checkbox" id="cfg-edits" /> 允许修改文档</label>
      <label class="config-check"><input type="checkbox" id="cfg-writes" /> 允许修改工作区文件</label>
      <label class="config-check"><input type="checkbox" id="cfg-clipboard" /> 允许写剪贴板</label>
    </div>
    <label>自定义改写指令（可选）<textarea id="cfg-instructions" rows="2" placeholder="例如：语气更正式，保留专业术语"></textarea></label>
    <div class="config-foot">
      <span class="config-note">API Key 保存在系统钥匙串中，请到 设置 → 语言服务 → 服务插件 → 配置 填写。修改 API 地址会重新加载插件。「允许修改工作区文件」默认关闭；开启后 AI 工具可写回磁盘，宿主会先做历史快照。</span>
      <button type="button" class="config-save" id="cfg-save">保存</button>
    </div>
  </div>
  <div class="composer">
    <div class="ctx">
      <span id="doc-chip">未打开文档</span>
      <label><input type="checkbox" id="include-doc" checked /> 附带文档内容</label>
      <span id="model-chip"></span>
      <button type="button" class="gear" id="config-toggle" title="Agent 配置" aria-label="Agent 配置">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
        </svg>
      </button>
    </div>
    <div class="input-row">
      <textarea id="input" rows="2" placeholder="询问关于当前文档的问题…"></textarea>
      <button type="button" class="send" id="send" aria-label="发送">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M22 2 11 13" /><path d="M22 2 15 22 11 13 2 9 22 2Z" />
        </svg>
      </button>
    </div>
    <div class="hint">Enter 发送 · Shift+Enter 换行</div>
  </div>
`;

const SCRIPT = `
(function () {
  var view = window.mokidownView;
  var messagesEl = document.getElementById('messages');
  var inputEl = document.getElementById('input');
  var sendEl = document.getElementById('send');
  var docChip = document.getElementById('doc-chip');
  var modelChip = document.getElementById('model-chip');
  var includeDocEl = document.getElementById('include-doc');
  var quickButtons = Array.prototype.slice.call(document.querySelectorAll('.quick button'));
  var configEl = document.getElementById('config');
  var configToggle = document.getElementById('config-toggle');
  var cfgEndpoint = document.getElementById('cfg-endpoint');
  var cfgModel = document.getElementById('cfg-model');
  var cfgTemperature = document.getElementById('cfg-temperature');
  var cfgInstructions = document.getElementById('cfg-instructions');
  var cfgEdits = document.getElementById('cfg-edits');
  var cfgWrites = document.getElementById('cfg-writes');
  var cfgClipboard = document.getElementById('cfg-clipboard');
  var cfgSave = document.getElementById('cfg-save');
  var document_ = null;
  var config = {};
  var history = [];
  var busy = false;
  var thinkingEl = null;
  var streamEl = null;
  var streamText = '';
  var streamTimer = null;
  var greeted = false;

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderMarkdown(text) {
    var source = escapeHtml(text);
    var blocks = [];
    source = source.replace(/\`\`\`[a-zA-Z0-9_-]*\\n([\\s\\S]*?)\`\`\`/g, function (_, code) {
      blocks.push('<pre><code>' + code.replace(/\\n$/, '') + '</code></pre>');
      return '\\u0000BLOCK' + (blocks.length - 1) + '\\u0000';
    });
    source = source.replace(/^#{1,3}\\s+(.+)$/gm, '<p><strong>$1</strong></p>');
    source = source.replace(/\\*\\*([^*]+)\\*\\*/g, '<strong>$1</strong>');
    source = source.replace(/\`([^\`]+)\`/g, '<code>$1</code>');
    source = source.replace(/\\[([^\\]]+)\\]\\((https?:\\/\\/[^\\s)]+)\\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
    source = source.replace(/^\\s*[-*]\\s+(.+)$/gm, '• $1');
    source = source.replace(/\\n{2,}/g, '</p><p>');
    source = source.replace(/\\n/g, '<br>');
    var html = '<p>' + source + '</p>';
    html = html.replace(/\\u0000BLOCK(\\d+)\\u0000/g, function (_, index) { return blocks[Number(index)]; });
    html = html.replace(/<p>\\s*<\\/p>/g, '');
    return html;
  }

  function scrollToEnd() {
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function addUser(text) {
    var el = document.createElement('div');
    el.className = 'msg msg-user';
    el.textContent = text;
    messagesEl.appendChild(el);
    scrollToEnd();
  }

  function addAssistant(text) {
    var el = document.createElement('div');
    el.className = 'msg msg-assistant';
    el.innerHTML = renderMarkdown(text);
    messagesEl.appendChild(el);
    scrollToEnd();
  }

  function addNotice(text, tone) {
    var el = document.createElement('div');
    el.className = tone === 'error' ? 'msg msg-error' : 'msg msg-notice';
    el.textContent = text;
    messagesEl.appendChild(el);
    scrollToEnd();
  }

  function setThinking(on) {
    if (on && !thinkingEl) {
      thinkingEl = document.createElement('div');
      thinkingEl.className = 'msg thinking';
      thinkingEl.innerHTML = '<i></i><i></i><i></i>';
      messagesEl.appendChild(thinkingEl);
      scrollToEnd();
    } else if (!on && thinkingEl) {
      thinkingEl.remove();
      thinkingEl = null;
    }
  }

  var stepEls = {};

  function stepErrorText(code) {
    var text = String(code || '');
    if (/^EDIT_DISABLED/.test(text)) return '未开启「允许修改文档」';
    if (/^WORKSPACE_WRITE_DISABLED/.test(text)) return '未开启「允许修改工作区文件」';
    if (/^FILE_NOT_FOUND/.test(text)) return '文件不存在或类型不在插件权限内';
    if (/^NO_MATCH/.test(text)) return '查找片段未唯一命中：' + text;
    if (/^(PATH_REQUIRED|QUERY_REQUIRED|EDITS_REQUIRED|CONTENT_REQUIRED)/.test(text)) return '工具参数缺失：' + text;
    if (/^INVALID_ARGUMENTS/.test(text)) return '模型给出的工具参数不是有效 JSON';
    if (/^UNKNOWN_TOOL/.test(text)) return '模型请求了未知工具';
    return text;
  }

  function stepDetail(payload) {
    var args = payload.arguments || {};
    if (args.path) return String(args.path);
    if (args.query) return '「' + String(args.query) + '」';
    return '';
  }

  function addStep(payload) {
    var el = stepEls[payload.id];
    if (!el) {
      el = document.createElement('div');
      el.className = 'msg msg-step';
      el.innerHTML =
        '<span class="dot"></span><div><span class="step-name"></span><span class="step-detail"></span><div class="step-error"></div></div>';
      el.querySelector('.step-name').textContent = payload.label || payload.name || '工具';
      messagesEl.appendChild(el);
      stepEls[payload.id] = el;
    }
    var detailEl = el.querySelector('.step-detail');
    if (payload.phase === 'start') {
      var detail = stepDetail(payload);
      if (detail) detailEl.textContent = ' · ' + detail;
    } else {
      el.classList.add(payload.failed ? 'failed' : 'done');
      if (payload.summary) detailEl.textContent = ' · ' + payload.summary;
      if (payload.error) el.querySelector('.step-error').textContent = stepErrorText(payload.error);
      delete stepEls[payload.id];
    }
    scrollToEnd();
  }

  function flushStream() {
    streamTimer = null;
    if (!streamEl) return;
    streamEl.innerHTML = renderMarkdown(streamText);
    scrollToEnd();
  }

  function appendStream(text) {
    setThinking(false);
    if (!streamEl) {
      streamEl = document.createElement('div');
      streamEl.className = 'msg msg-assistant streaming';
      messagesEl.appendChild(streamEl);
    }
    streamText += text;
    if (!streamTimer) streamTimer = setTimeout(flushStream, 60);
    scrollToEnd();
  }

  function finishStream(finalText) {
    if (streamTimer) {
      clearTimeout(streamTimer);
      streamTimer = null;
    }
    if (!streamEl) {
      streamText = '';
      return false;
    }
    var el = streamEl;
    el.classList.remove('streaming');
    el.innerHTML = renderMarkdown(typeof finalText === 'string' ? finalText : streamText);
    streamEl = null;
    streamText = '';
    scrollToEnd();
    return true;
  }

  function setBusy(on) {
    busy = on;
    sendEl.disabled = on;
    quickButtons.forEach(function (button) { button.disabled = on; });
    if (on) setThinking(true);
  }

  function renderContext() {
    docChip.innerHTML = document_
      ? '当前文档：<b>' + escapeHtml(document_.name) + '</b>'
      : '未打开文档';
    modelChip.textContent = config && config.model ? '模型：' + config.model : '未配置模型';
  }

  function fillConfig() {
    cfgEndpoint.value = config.endpoint || '';
    cfgModel.value = config.model || '';
    cfgTemperature.value =
      config.temperature === null || config.temperature === undefined ? '' : String(config.temperature);
    cfgInstructions.value = config.instructions || '';
    cfgEdits.checked = config.allowDocumentEdits === true;
    cfgWrites.checked = config.allowWorkspaceWrites === true;
    cfgClipboard.checked = config.allowClipboard === true;
  }

  function saveConfig() {
    var endpoint = cfgEndpoint.value.trim();
    if (endpoint && !/^https?:\\/\\//i.test(endpoint)) {
      addNotice('API 地址需要以 http:// 或 https:// 开头', 'error');
      return;
    }
    var temperature = Number(cfgTemperature.value);
    cfgSave.disabled = true;
    view.postMessage({
      type: 'chat.config.update',
      config: {
        endpoint: endpoint,
        model: cfgModel.value.trim(),
        temperature: Number.isFinite(temperature) ? temperature : undefined,
        instructions: cfgInstructions.value.trim(),
        allowDocumentEdits: cfgEdits.checked === true,
        allowWorkspaceWrites: cfgWrites.checked === true,
        allowClipboard: cfgClipboard.checked === true,
      },
    });
  }

  function send() {
    var text = inputEl.value.trim();
    if (!text || busy) return;
    inputEl.value = '';
    addUser(text);
    var previous = history.slice(-10);
    history.push({ role: 'user', content: text });
    setBusy(true);
    view.postMessage({
      type: 'chat.send',
      text: text,
      includeDocument: includeDocEl.checked === true && !!document_,
      history: previous.map(function (item) { return { role: item.role, content: item.content.slice(0, 4000) }; }),
    });
  }

  function quickAction(action) {
    if (busy) return;
    setBusy(true);
    view.postMessage({ type: 'chat.action', action: action });
  }

  sendEl.addEventListener('click', send);
  inputEl.addEventListener('keydown', function (event) {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      send();
    }
  });
  Array.prototype.forEach.call(quickButtons, function (button) {
    button.addEventListener('click', function () { quickAction(button.getAttribute('data-action')); });
  });
  configToggle.addEventListener('click', function () {
    var open = configEl.classList.toggle('open');
    configToggle.classList.toggle('open', open);
    if (open) fillConfig();
  });
  cfgSave.addEventListener('click', saveConfig);

  view.onMessage(function (event) {
    if (!event || typeof event !== 'object') return;
    if (event.type === 'mokidown:view-init') {
      config = event.config || {};
      document_ = event.document || null;
      renderContext();
      fillConfig();
      if (!greeted) {
        greeted = true;
        addAssistant('你好，我是 Moki Agent。可以读取、搜索当前工作区里的文件，修改已打开的文档，也能按需写回工作区文件（默认关闭）。试试总结本文，或直接说「把第 3 段的语气改正式」。');
        if (!config.model) addNotice('尚未配置模型：点输入框旁的齿轮快速填写 API 地址与模型；API Key 请到 设置 → 语言服务 → 服务插件 中填写。', 'error');
        else if (config.allowDocumentEdits !== true) addNotice('「允许修改文档」当前关闭：点齿轮勾选并保存后，AI 才能修改编辑区文档。', 'info');
      }
      return;
    }
    if (event.type === 'mokidown:view-document') {
      document_ = event.document || null;
      renderContext();
      return;
    }
    if (event.type === 'mokidown:view-config') {
      config = event.config || {};
      renderContext();
      fillConfig();
      return;
    }
    if (event.type !== 'mokidown:view-message') return;
    var payload = event.payload || {};
    if (payload.type === 'chat.step') {
      if (payload.phase === 'start') {
        finishStream();
        setThinking(false);
      }
      addStep(payload);
      if (payload.phase === 'start') setThinking(true);
      return;
    }
    if (payload.type === 'chat.delta') {
      var delta = String(payload.text || '');
      if (delta) appendStream(delta);
      return;
    }
    if (payload.type === 'chat.reply') {
      var text = String(payload.text || '');
      if (text) {
        if (!finishStream(text)) addAssistant(text);
        history.push({ role: 'assistant', content: text });
      }
      return;
    }
    if (payload.type === 'chat.notice') {
      addNotice(String(payload.text || ''), payload.tone === 'error' ? 'error' : 'info');
      return;
    }
    if (payload.type === 'chat.error') {
      finishStream();
      addNotice(String(payload.text || '请求失败'), 'error');
      return;
    }
    if (payload.type === 'chat.config') {
      config = payload.config || {};
      fillConfig();
      renderContext();
      cfgSave.disabled = false;
      return;
    }
    if (payload.type === 'chat.done') {
      finishStream();
      setBusy(false);
      setThinking(false);
      cfgSave.disabled = false;
    }
  });
})();
`;

export const PANEL_HTML = `<!doctype html>
<html data-theme="light">
<head><style>${STYLES}</style></head>
<body>
${BODY}
<script>${SCRIPT}</script>
</body>
</html>`;
