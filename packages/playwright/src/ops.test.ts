import { errors } from 'playwright';
import { describe, expect, it } from 'vitest';
import { formatActionError } from './ops.ts';

describe('formatActionError', () => {
  it('extracts tag with id, class, and role attributes', () => {
    const error = new errors.TimeoutError(
      `locator.click: Timeout 5000ms exceeded.
Call log:
  - waiting for locator('aria-ref=c1')
  - attempting click action
    - <div id="modal" class="backdrop fade" role="dialog" style="display:block">...</div> intercepts pointer events`,
    );
    expect(formatActionError(error)).toBe(
      'the control is covered by <div id="modal" class="backdrop fade" role="dialog">',
    );
  });

  it('reports a click whose page is slow to load, as arXiv logged it', () => {
    const error = new errors.TimeoutError(
      `locator.click: Timeout 5000ms exceeded.
Call log:
  - waiting for locator('aria-ref=f2e74')
    - locator resolved to <a href="/search/cs?searchtype=author">Muhammad Jawad Chowdhury</a>
  - attempting click action
    - performing click action
    - click action done
    - waiting for scheduled navigations to finish`,
    );
    expect(formatActionError(error)).toBe('the page took too long to load after the click');
  });
});
