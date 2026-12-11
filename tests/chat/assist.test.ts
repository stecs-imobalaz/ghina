import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it, vi } from 'vitest';
import { createClaudeResolver } from '../../src/ai/claude.js';
import type { AnswerResolver, ResolveRequest, Resolution } from '../../src/ai/types.js';
import { componentSchema, type Component } from '../../src/chat/components.js';
import {
  playTurn,
  startFlow,
  UNCLEAR,
  type ConversationState,
  type ConversationStatus,
  type TurnInput,
  type TurnResult,
} from '../../src/chat/engine.js';
import type { FlowContext } from '../../src/chat/flow.js';
import { onboardingFlow } from '../../src/chat/flows/onboarding.js';
import type { UserRow } from '../../src/db/schema.js';
import type { UserRepository } from '../../src/repositories/users.js';

const user: UserRow = {
  id: 'u1',
  stecsCustomerId: '1042',
  email: 'aisha@example.com',
  name: 'Aisha Bello',
  countryOfResidence: null,
  countryOfResidenceOther: null,
  displayCurrency: 'NGN',
  hawlStartDate: null,
  additionalCurrencies: [],
  createdAt: new Date(),
  updatedAt: new Date(),
};

/** A resolver that answers from a script and records what it was asked. */
function fakeAi(answer: (req: ResolveRequest) => Resolution | Promise<Resolution>) {
  const asked: ResolveRequest[] = [];
  const ai: AnswerResolver = {
    resolve: async (req) => {
      asked.push(req);
      return answer(req);
    },
  };
  return { ai, asked };
}

function harness(ai?: AnswerResolver) {
  let current = user;
  const users = {
    update: async (_id: string, p: Partial<UserRow>) => (current = { ...current, ...p }),
  } as unknown as UserRepository;
  let state: ConversationState;
  let status: ConversationStatus;
  const ctx = (): FlowContext => ({
    user: current,
    answers: state?.answers ?? {},
    scratch: state?.scratch ?? {},
    services: { users, ai },
  });
  const keep = (r: TurnResult) => {
    state = r.state;
    status = r.status;
    for (const m of r.messages) componentSchema.parse(m.component);
    return r;
  };
  return {
    get state() {
      return state;
    },
    start: async () => keep(await startFlow(onboardingFlow, ctx())),
    send: async (input: TurnInput) =>
      keep(await playTurn(onboardingFlow, state, status, input, ctx())),
    tap: async (value: unknown) =>
      keep(
        await playTurn(
          onboardingFlow,
          state,
          status,
          { type: 'answer', stepId: state.stepId!, value },
          ctx(),
        ),
      ),
    say: async (text: string) =>
      keep(await playTurn(onboardingFlow, state, status, { type: 'text', text }, ctx())),
  };
}

const components = (r: TurnResult): Component[] => r.messages.map((m) => m.component);
const texts = (r: TurnResult) =>
  components(r)
    .filter((c) => c.type === 'text')
    .map((c) => (c as { text: string }).text);

describe('AI fallback for replies our parser can’t read', () => {
  it('is not called when our parser reads the reply', async () => {
    const { ai, asked } = fakeAi(() => ({ kind: 'unclear' }));
    const h = harness(ai);
    await h.start();
    await h.tap('start');
    await h.say('Nigeria');
    expect(asked).toHaveLength(0);
    expect(h.state.answers.country).toEqual({ code: 'NG' });
  });

  it('places a city in its country and says how it read it', async () => {
    const { ai, asked } = fakeAi(() => ({ kind: 'choice', values: ['NG'] }));
    const h = harness(ai);
    await h.start();
    await h.tap('start');
    const r = await h.say('I dey stay for Lagos');
    expect(asked[0].text).toBe('I dey stay for Lagos');
    expect(asked[0].question).toContain('Which country do you live in?');
    expect(asked[0].multiple).toBe(false);
    expect(asked[0].options).toContainEqual({ label: 'Nigeria', value: 'NG' });
    expect(components(r)[0]).toEqual({ type: 'user_text', text: 'I dey stay for Lagos' });
    expect(texts(r)[0]).toBe('I took that as “Nigeria”.');
    expect(h.state.answers.country).toEqual({ code: 'NG' });
    expect(h.state.stepId).toBe('display_currency');
  });

  it('still offers to save an unknown country when the AI can’t place it', async () => {
    const { ai } = fakeAi(() => ({ kind: 'unclear' }));
    const h = harness(ai);
    await h.start();
    await h.tap('start');
    await h.say('Wakanda');
    expect(h.state.stepId).toBe('country_other');
    expect(h.state.scratch.typedCountry).toBe('Wakanda');
  });

  it('shows the AI’s clarifying question, then the step’s inputs again', async () => {
    const reply = 'Do you mean the US Dollar or the Canadian Dollar?';
    const { ai } = fakeAi(() => ({ kind: 'unclear', reply }));
    const h = harness(ai);
    await h.start();
    await h.tap('start');
    await h.tap('NG');
    await h.tap('NGN');
    const r = await h.say('the green one, you know');
    expect(texts(r)).toEqual([reply]);
    expect(components(r).at(-1)?.type).toBe('multi_select');
    expect(h.state.stepId).toBe('extra_currencies');
  });

  it('reads a list from multi_select, and an empty pick as none', async () => {
    const picks: string[][] = [['USD', 'GBP'], []];
    const { ai, asked } = fakeAi(() => ({ kind: 'choice', values: picks.shift()! }));
    const h = harness(ai);
    await h.start();
    await h.tap('start');
    await h.tap('NG');
    await h.tap('NGN');
    await h.say('the green notes and the queen’s money');
    expect(asked[0].multiple).toBe(true);
    expect(asked[0].noneLabel).toBe('None of these');
    expect(h.state.answers.extra_currencies).toEqual(['USD', 'GBP']);

    await h.send({ type: 'edit', stepId: 'extra_currencies' });
    const r = await h.say('nothing like that abeg');
    expect(texts(r)[0]).toBe('I took that as “None of these”.');
    expect(h.state.answers.extra_currencies).toEqual([]);
  });

  it('does not save an AI pick the step itself rejects', async () => {
    const { ai } = fakeAi(() => ({ kind: 'choice', values: ['XYZ'] }));
    const h = harness(ai);
    await h.start();
    await h.tap('start');
    await h.tap('NG');
    const r = await h.say('the coin of my village');
    expect(components(r)[1]).toEqual(UNCLEAR);
    expect(h.state.stepId).toBe('display_currency');
  });

  it('falls back to “Sorry…” when the AI fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { ai } = fakeAi(() => {
      throw new Error('overloaded');
    });
    const h = harness(ai);
    await h.start();
    await h.tap('start');
    await h.tap('NG');
    const r = await h.say('hmm');
    expect(components(r)[1]).toEqual(UNCLEAR);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('marks a voice transcript in the transcript echo', async () => {
    const h = harness();
    await h.start();
    await h.tap('start');
    const r = await h.send({ type: 'text', text: 'Nigeria', voice: true });
    expect(components(r)[0]).toEqual({ type: 'user_text', text: 'Nigeria', voice: true });
  });
});

describe('Claude resolver', () => {
  const request: ResolveRequest = {
    question: 'Which country do you live in?',
    options: [
      { label: 'Nigeria', value: 'NG' },
      { label: 'Ghana', value: 'GH' },
    ],
    multiple: false,
    text: 'Lagos',
  };

  function withOutput(parsed: unknown, stop_reason = 'end_turn') {
    const parse = vi.fn().mockResolvedValue({ stop_reason, parsed_output: parsed });
    const client = { messages: { parse } } as unknown as Anthropic;
    return { resolver: createClaudeResolver({ client }), parse };
  }

  it('asks Claude Haiku 5.5 with the question, options and reply, at low effort', async () => {
    const { resolver, parse } = withOutput({ outcome: 'choice', values: ['NG'], reply: '' });
    expect(await resolver.resolve(request)).toEqual({ kind: 'choice', values: ['NG'] });
    const params = parse.mock.calls[0][0];
    expect(params.model).toBe('claude-haiku-5-5');
    expect(params.output_config.effort).toBe('low');
    expect(params.messages[0].content).toContain('NG: Nigeria');
    expect(params.messages[0].content).toContain('<reply>\nLagos\n</reply>');
  });

  it('drops values that weren’t offered', async () => {
    const { resolver } = withOutput({ outcome: 'choice', values: ['US'], reply: 'Which one?' });
    expect(await resolver.resolve(request)).toEqual({ kind: 'unclear', reply: 'Which one?' });
  });

  it('needs exactly one value for a single choice', async () => {
    const { resolver } = withOutput({ outcome: 'choice', values: ['NG', 'GH'], reply: '' });
    expect(await resolver.resolve(request)).toEqual({ kind: 'unclear' });
  });

  it('treats a refusal as unclear', async () => {
    const { resolver } = withOutput(null, 'refusal');
    expect(await resolver.resolve(request)).toEqual({ kind: 'unclear' });
  });

  it('only allows none where the step does', async () => {
    const none = { outcome: 'none', values: [], reply: '' };
    expect(await withOutput(none).resolver.resolve(request)).toEqual({ kind: 'unclear' });
    expect(
      await withOutput(none).resolver.resolve({ ...request, multiple: true, noneLabel: 'None' }),
    ).toEqual({ kind: 'choice', values: [] });
  });
});
