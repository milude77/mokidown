import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseReviewResult,
  parseRewriteResult,
  replaceAllEdit,
  resolveFindReplace,
  stripFence,
} from '../src/edits.mjs';

test('stripFence removes a surrounding code fence', () => {
  assert.equal(stripFence('```json\n{"text":"hi"}\n```'), '{"text":"hi"}');
  assert.equal(stripFence('plain text'), 'plain text');
});

test('parseRewriteResult reads the JSON contract', () => {
  assert.equal(parseRewriteResult('{"text":"改写结果"}'), '改写结果');
  assert.equal(parseRewriteResult('```json\n{"text":"fenced"}\n```'), 'fenced');
});

test('parseRewriteResult falls back to plain text', () => {
  assert.equal(parseRewriteResult('  直接返回的文本  '), '直接返回的文本');
});

test('parseRewriteResult rejects a JSON object without text', () => {
  assert.throws(() => parseRewriteResult('{"other":"value"}'), /INVALID_MODEL_JSON/);
});

test('parseReviewResult requires an edits array', () => {
  assert.deepEqual(parseReviewResult('{"edits":[{"find":"a","replace":"b"}]}'), [
    { find: 'a', replace: 'b' },
  ]);
  assert.throws(() => parseReviewResult('{"edits":"nope"}'), /INVALID_MODEL_JSON/);
});

test('resolveFindReplace returns UTF-16 ranges', () => {
  const content = 'first 😀 second';
  const { edits, skipped } = resolveFindReplace(content, [{ find: '😀', replace: 'X' }]);
  assert.equal(skipped.length, 0);
  assert.deepEqual(edits, [{ from: 6, to: 8, text: 'X' }]);
  assert.equal(content.slice(edits[0].from, edits[0].to), '😀');
});

test('resolveFindReplace skips ambiguous, missing and overlapping proposals', () => {
  const content = 'alpha beta alpha\ngamma';
  const { edits, skipped } = resolveFindReplace(content, [
    { find: 'alpha', replace: 'A' },
    { find: 'missing', replace: 'M' },
    { find: 'beta', replace: 'B' },
    { find: 'beta alpha', replace: 'overlap' },
  ]);
  assert.deepEqual(edits, [{ from: 6, to: 10, text: 'B' }]);
  assert.deepEqual(skipped.map((item) => item.reason), ['ambiguous', 'not-found', 'overlap']);
});

test('replaceAllEdit replaces the whole buffer', () => {
  assert.deepEqual(replaceAllEdit('old text', 'new text'), { from: 0, to: 8, text: 'new text' });
});
