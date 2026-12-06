import { describe, expect, it } from 'vitest';
import type { Run, Turn } from '../state/inspector-state.ts';
import { runBudget } from './run-budget.ts';

const turn = (outcome: Turn['outcome']): Turn => ({
  turn: 1,
  request: { state: { goal: 'g' }, questions: {} },
  edits: [],
  optionInfo: {},
  retries: [],
  outcome,
});

const runOf = (turns: Turn[]): Run => ({
  runId: 'r1',
  name: 'n',
  model: null,
  inputTokenBudget: 50_000,
  isGoalCheckedInCode: false,
  rounds: [
    {
      round: 1,
      context: { goal: 'g' },
      ops: [],
      picks: [],
      dropped: { inputTokens: 0, requests: 0 },
      turns,
    },
  ],
});

describe('runBudget', () => {
  it('sums the turns the model answered, not yours', () => {
    expect(
      runBudget(
        runOf([
          turn({
            status: 'answered',
            by: { kind: 'model', name: 'clef', endpoint: 'http://x' },
            answers: {},
            inputTokens: 1000,
            ms: 1,
          }),
          turn({
            status: 'answered',
            by: { kind: 'you' },
            answers: {},
            inputTokens: 0,
            ms: 1,
          }),
          turn({
            status: 'answered',
            by: { kind: 'model', name: 'clef', endpoint: 'http://x' },
            answers: {},
            inputTokens: 400,
            ms: 1,
          }),
          turn({ status: 'asked' }),
          turn({ status: 'dropped', reason: 'budget' }),
        ]),
      ),
    ).toEqual({ inputTokens: 1400, requests: 2, budget: 50_000 });
  });

  it("counts the model's answer waiting for you or kept by you, and what was dropped", () => {
    const suggestion = {
      by: { kind: 'model' as const, name: 'clef', endpoint: 'http://x' },
      answers: {},
      inputTokens: 300,
      ms: 1,
    };
    const kept: Turn = {
      ...turn({ status: 'answered', by: suggestion.by, answers: {}, inputTokens: 300, ms: 1 }),
      suggestion,
    };
    const waiting: Turn = { ...turn({ status: 'asked' }), turn: 2, suggestion };
    const run = runOf([kept, waiting]);
    const [round] = run.rounds;
    if (round === undefined) throw new Error('no round');
    const withDropped = {
      ...run,
      rounds: [{ ...round, dropped: { inputTokens: 50, requests: 1 } }],
    };
    expect(runBudget(withDropped)).toMatchObject({ inputTokens: 650, requests: 3 });
  });
});
