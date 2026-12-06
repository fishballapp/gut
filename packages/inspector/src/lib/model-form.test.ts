import type { ModelInfo } from '@gut.run/core/inspector';
import { describe, expect, it } from 'vitest';
import {
  chooseProvider,
  chooseSource,
  forgetSent,
  formFor,
  type ModelForm,
  type ModelProblems,
  readAction,
} from './model-form.ts';

const formOf = (overrides: Partial<ModelForm>): ModelForm => ({
  ...chooseProvider('custom'),
  ...overrides,
});

const CLEF: ModelInfo = {
  name: 'clef-flash',
  endpoint: 'http://localhost:11434/v1/systemone',
  maxOptions: 26,
};

const ACCOUNT_ID = '0123456789abcdef0123456789abcdef';

const problemsOf = (form: ModelForm): ModelProblems => {
  const read = readAction(form);
  if (read.ok) throw new Error('expected the form to have problems');
  return read.problems;
};

describe('formFor', () => {
  it('reads the account out of a Cloudflare endpoint', () => {
    const cloudflare: ModelInfo = {
      name: 'clef',
      endpoint: `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/ai/run/@cf/cloudflare/clef`,
      maxOptions: 255,
    };
    expect(formFor(cloudflare)).toMatchObject({
      source: 'byok',
      provider: 'cloudflare',
      accountId: ACCOUNT_ID,
      name: 'clef',
    });
  });

  it('keeps a named model with a different option limit as custom', () => {
    const smaller: ModelInfo = { ...CLEF, maxOptions: 9 };
    expect(formFor(smaller)).toMatchObject({ source: 'byok', provider: 'custom', maxOptions: '9' });
  });
});

describe('chooseSource and chooseProvider', () => {
  it('clears the key when the source changes, so it never reaches another source', () => {
    const typed = formOf({ apiKey: 'sk-secret' });
    expect(chooseSource('ollama').apiKey).toBe('');
    expect(typed.apiKey).toBe('sk-secret');
  });

  it('clears the key when the provider changes, so it never reaches another provider', () => {
    const typed = formOf({ provider: 'openrouter', apiKey: 'sk-or-secret' });
    expect(chooseProvider('typesafe')).toMatchObject({ provider: 'typesafe', apiKey: '' });
    expect(typed.apiKey).toBe('sk-or-secret');
  });
});

describe('readAction for a hosted provider', () => {
  it('builds the Cloudflare endpoint from the account and the model, and sends the model as the name', () => {
    const form = {
      ...chooseProvider('cloudflare'),
      accountId: ACCOUNT_ID,
      name: 'clef',
      apiKey: 'cf-token',
    };
    expect(readAction(form)).toEqual({
      ok: true,
      action: {
        type: 'setModel',
        model: {
          endpoint: `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/ai/run/@cf/cloudflare/clef`,
          name: 'clef',
          maxOptions: 255,
          apiKey: 'cf-token',
        },
      },
    });
  });

  it('asks for an account ID that is 32 hex characters, since it goes into the endpoint path', () => {
    const form = { ...chooseProvider('cloudflare'), accountId: 'a/b', apiKey: 'cf-token' };
    expect(problemsOf(form)).toEqual({
      accountId: 'Enter the account ID from the Cloudflare dashboard, 32 hex characters',
    });
  });
});

describe('readAction for a custom endpoint', () => {
  const custom = chooseProvider('custom');

  it('sends the typed endpoint, name and options, and the key if there is one', () => {
    const form = formOf({
      ...custom,
      endpoint: 'http://h:1/v1/systemone?x=1',
      name: ' m ',
      maxOptions: '9',
      apiKey: 'k',
    });
    expect(readAction(form)).toEqual({
      ok: true,
      action: {
        type: 'setModel',
        model: { endpoint: 'http://h:1/v1/systemone?x=1', name: 'm', maxOptions: 9, apiKey: 'k' },
      },
    });
  });

  it('reads the endpoint path, not the whole URL, to check it ends in /v1/systemone', () => {
    const form = formOf({ ...custom, endpoint: 'https://h/v1/systemone/extra', name: 'm' });
    expect(Object.keys(problemsOf(form))).toEqual(['endpoint']);
  });

  it('rejects a non-http endpoint', () => {
    const form = formOf({ ...custom, endpoint: 'ftp://h/v1/systemone', name: 'm' });
    expect(Object.keys(problemsOf(form))).toEqual(['endpoint']);
  });
});

describe('forgetSent', () => {
  it('drops the key once the form is sent, and keeps the rest', () => {
    const sent = forgetSent({
      ...chooseProvider('typesafe'),
      apiKey: 'tk-secret',
      name: 'jev-preview',
    });
    expect(sent).toMatchObject({
      apiKey: '',
      name: 'jev-preview',
      provider: 'typesafe',
    });
  });
});

describe('Cloudflare account IDs', () => {
  const UPPER = '0123456789ABCDEF0123456789ABCDEF';
  const LOWER = UPPER.toLowerCase();

  it('resubmits a reopened uppercase account without rejecting it', () => {
    const saved: ModelInfo = {
      name: 'clef',
      endpoint: `https://api.cloudflare.com/client/v4/accounts/${UPPER}/ai/run/@cf/cloudflare/clef`,
      maxOptions: 255,
    };
    expect(readAction({ ...formFor(saved), apiKey: 'cf-token' })).toMatchObject({
      ok: true,
      action: {
        type: 'setModel',
        model: { endpoint: expect.stringContaining(`/accounts/${LOWER}/`) },
      },
    });
  });

  it('sends the account lowercased even when the form still holds an uppercase one', () => {
    const form = { ...chooseProvider('cloudflare'), accountId: UPPER, apiKey: 'cf-token' };
    expect(readAction(form)).toMatchObject({
      ok: true,
      action: {
        type: 'setModel',
        model: { endpoint: expect.stringContaining(`/accounts/${LOWER}/`) },
      },
    });
  });
});
