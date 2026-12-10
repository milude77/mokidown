import test from 'node:test';
import assert from 'node:assert/strict';
import { createPanelStream } from '../src/agent.mjs';

test('panel stream flushes deltas through microtasks without relying on timers', async (t) => {
  // 插件主域 iframe 是隐藏的，setTimeout 会被节流到约 1 次/秒；
  // 增量必须在没有任何定时器推进的情况下送达面板。
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const posted = [];
  const stream = createPanelStream((payload) => posted.push(payload));
  stream.push('你');
  stream.push('好');
  await Promise.resolve();
  assert.deepEqual(posted, [{ type: 'chat.delta', text: '你好' }]);
  stream.push('世');
  await Promise.resolve();
  assert.deepEqual(posted, [
    { type: 'chat.delta', text: '你好' },
    { type: 'chat.delta', text: '世' },
  ]);
  stream.push('界');
  stream.end();
  assert.deepEqual(posted.at(-1), { type: 'chat.delta', text: '界' });
  assert.equal(posted.length, 3);
  await Promise.resolve();
  assert.equal(posted.length, 3, 'flush must not duplicate pending text after end()');
});
