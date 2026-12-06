import { secret } from '@gut.run/playwright';
import { describe, expect, it } from 'vitest';
import { type BenchmarkTask, hideSecrets, observeValues } from './tasks.ts';

describe("a task's secrets", () => {
  const task: BenchmarkTask = {
    name: 'login',
    instruction: 'Log in',
    goal: 'Logged in',
    isDone: async () => true,
    values: { username: 'standard_user' },
    secrets: { password: 'secret_sauce' },
  };

  it('are hidden as JSON escapes them and as a URL encodes them', () => {
    const quoted: BenchmarkTask = { ...task, secrets: { password: 'p"a\\ss word' } };
    const saved = JSON.stringify({
      typed: 'p"a\\ss word',
      url: `/login?pw=${encodeURIComponent('p"a\\ss word')}`,
    });
    expect(hideSecrets(quoted, saved)).toBe('{"typed":"[secret]","url":"/login?pw=[secret]"}');
  });

  it('reach observe wrapped in secret(), beside the plain values', () => {
    const values = observeValues(task);
    expect(values.username).toBe('standard_user');
    expect(values.password).toEqual(secret('secret_sauce'));
    expect(JSON.stringify(values)).not.toContain('secret_sauce');
  });
});
