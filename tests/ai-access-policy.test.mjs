import test from 'node:test';
import assert from 'node:assert/strict';
import {authorizeAI} from '../src/ai-access.mjs';

test('AI credentials cannot read sensitive audit/timeline/notification endpoints', () => {
  const conn = {scopes: ['read','manage']};
  for (const p of ['/api/audit','/api/audit/verify','/api/audit/export','/api/timeline','/api/notifications/config','/api/notifications/history','/api/operations/secrets']) {
    assert.throws(() => authorizeAI(conn, 'GET', p), /requires a signed-in person|not permitted/);
  }
  // normal read endpoint remains allowed
  assert.doesNotThrow(() => authorizeAI(conn, 'GET', '/api/jobs'));
});

test('AI credentials still require scope for mutating endpoints', () => {
  const readOnly = {scopes: ['read']};
  assert.throws(() => authorizeAI(readOnly, 'POST', '/api/docker/action'), /does not have manage permission/);
});
