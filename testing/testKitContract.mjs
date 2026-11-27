import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runAs, getRunAs } from '@agentpulselabs/test-kit/runAs';
import { mockLlmProvider } from '@agentpulselabs/test-kit/mocks';

test('[T1] runAs propagates persona context via getRunAs() and restores on exit', async () => {
  assert.equal(getRunAs(), null);

  await runAs(
    {
      teamId: '00000000-0000-4000-8000-000000000001',
      userId: '00000000-0000-4000-8000-000000000002',
      scopes: ['pulse:read'],
    },
    async () => {
      const ctx = getRunAs();
      assert.ok(ctx);
      assert.equal(ctx.teamId, '00000000-0000-4000-8000-000000000001');
      assert.equal(ctx.userId, '00000000-0000-4000-8000-000000000002');
      assert.deepEqual(ctx.scopes, ['pulse:read']);
    },
  );

  assert.equal(getRunAs(), null);
});

test('[T3] hermetic network blocks unmocked hosts and mockLlmProvider returns 200', async () => {
  await assert.rejects(() => fetch('https://unmocked.example.com/v1/models'));

  mockLlmProvider({
    baseUrl: 'https://llm.test.local',
    structuredOutput: { status: 'ok' },
  });

  const res = await fetch('https://llm.test.local/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'ping' }] }),
  });
  assert.equal(res.status, 200);
});
