# Moki Agent（MokiDown 插件）

命令驱动 + 差异审阅的 AI 写作 Agent，附带 VS Code Copilot Chat 式的右侧聊天面板。

## 入口

- 底栏药丸：仅一个 `Moki Agent`（点击打开/关闭右栏；未配置模型时显示为警示色）
- 右侧面板：消息流 + 输入框（Enter 发送、Shift+Enter 换行）；聊天与总结流式输出；快捷按钮「总结本文 / 审阅本文 / 润色（选区/全文）」；输入框旁齿轮为快速配置
- 面板可拖宽（300–720px，双击分隔条复位），标题栏右侧的按钮可随时开合

## 工作流

1. **润色**：有选区时改写选区，预览模式或无选区时润色全文 → 模型返回改写 → 先写入编辑器缓冲区 → 弹出 diff（左原文 / 右修改后）
2. **审阅**：有选区审阅选区，否则审阅全文；模型返回 `find/replace` 列表，逐字唯一匹配后应用 → diff
3. **总结**：选区或全文；面板内流式显示；开启剪贴板权限则复制，否则通知展示前 400 字
4. **diff 操作**：「保留修改」按草稿覆盖文档，「恢复原文」回到生成前内容（需保存）

聊天面板与所有网络请求都走宿主代理：密钥保存在系统钥匙串，插件本身接触不到；面板 iframe 的 CSP 为 `connect-src 'none'`。文本回复使用宿主流式接口（SSE 增量解析），审阅/润色这类 JSON 输出仍为整段返回。

## 配置

| 字段 | 说明 |
| --- | --- |
| `endpoint` | OpenAI 兼容 API 地址（含版本段），如 `https://api.deepseek.com`、`https://api.openai.com/v1` |
| `credential` | API Key（本地模型可填任意占位符，如 `ollama`） |
| `model` | 模型名称，如 `deepseek-chat` |
| `chatPath` | 补全路径，默认 `/chat/completions` |
| `temperature` / `maxTokens` / `maxInputChars` | 采样参数与输入上限（默认 12000 字符） |
| `instructions` | 可选的自定义改写/审阅偏好 |
| `allowDocumentEdits` | 允许修改文档（默认开；关闭时润色/审阅会提示 `EDIT_DISABLED`，可在面板齿轮内一键开启） |
| `allowClipboard` | 允许写系统剪贴板（默认关） |

修改面板内可编辑的配置会即时生效（`endpoint` 变化会重新加载插件并清空当前对话）；API Key 只能通过宿主设置写入钥匙串。

## 本地 mock 验证

```bash
npm run mock        # 127.0.0.1:8787，OpenAI 兼容
npm run dev         # 127.0.0.1:3141/package，填到 MokiDown → 语言服务 → 插件开发
```

插件设置：`http://127.0.0.1:8787/v1` + 模型 `mock` + 任意密钥；打开 `allowDocumentEdits`。mock 服务在请求体 `stream: true` 时返回 SSE（每 25ms 一小段），聊天可直接观察流式渲染。

## 构建与测试

```bash
npm test            # 单元测试（edits 解析 / UTF-16 偏移 / SSE 解析与流式回退）
npm run build       # 生成 releases/*.mokiplugin.json（带校验和）
```

## 限制

- 流式仅用于纯文本输出（聊天、总结）；审阅/润色的 JSON 结果仍为整段返回
- 宿主要求响应为 UTF-8；不支持 OpenAI 之外的鉴权方式
- 预览模式（Milkdown）下可写入文档与审阅全文，但无法读取源码选区：润色会回退为全文；恢复源码模式后可精确润色选区
- `allowDocumentEdits` / `allowClipboard` 是插件侧的配置门控；manifest 权限在安装时声明、包级生效
