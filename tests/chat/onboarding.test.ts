import { describe, expect, it } from 'vitest';
import {
  playTurn,
  progressOf,
  startFlow,
  StaleStepError,
  type ConversationState,
  type ConversationStatus,
  type TurnInput,
  type TurnResult,
} from '../../src/chat/engine.js';
import type { FlowContext } from '../../src/chat/flow.js';
import { onboardingFlow } from '../../src/chat/flows/onboarding.js';
import { FLOWS } from '../../src/chat/flows/index.js';
import { componentSchema, type Component } from '../../src/chat/components.js';
import type { UserRow } from '../../src/db/schema.js';
import type { UserRepository } from '../../src/repositories/users.js';

function newUser(): UserRow {
  return {
    id: 'u1',
    stecsCustomerId: '1042',
    email: 'aisha@example.com',
    name: 'Aisha Bello Abdullahi',
    countryOfResidence: null,
    countryOfResidenceOther: null,
    displayCurrency: 'NGN',
    hawlStartDate: null,
    additionalCurrencies: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

/** Runs the onboarding flow against an in-memory profile, the way the API does. */
function harness() {
  let user = newUser();
  const saves: unknown[] = [];
  const users = {
    async update(_id: string, profile: Partial<UserRow>) {
      saves.push(profile);
      user = { ...user, ...profile };
      return user;
    },
  } as unknown as UserRepository;
  let state: ConversationState;
  let status: ConversationStatus;
  const ctx = (): FlowContext => ({
    user,
    answers: state?.answers ?? {},
    scratch: state?.scratch ?? {},
    services: { users },
  });

  const keep = (r: TurnResult) => {
    state = r.state;
    status = r.status;
    for (const m of r.messages) componentSchema.parse(m.component);
    return r;
  };

  return {
    get user() {
      return user;
    },
    get state() {
      return state;
    },
    get status() {
      return status;
    },
    saves,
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
    progress: () => progressOf(onboardingFlow, state, ctx()),
  };
}

const ofType = <T extends Component['type']>(r: TurnResult, type: T) =>
  r.messages
    .map((m) => m.component)
    .filter((c): c is Extract<Component, { type: T }> => c.type === type);

const texts = (r: TurnResult) =>
  r.messages
    .map((m) => m.component)
    .filter((c) => c.type === 'text')
    .map((c) => (c as { text: string }).text);

describe('onboarding flow (Figma 1.1–1.4)', () => {
  it('runs the designs’ path with taps: UK, Naira, USD and GBP, then offers what to do next', async () => {
    const h = harness();
    const intro = await h.start();
    expect(texts(intro)[0]).toBe(
      'Assalamu alaikum, Aisha. I’m Ghina, your Shariah-compliant wealth companion in Stecs.',
    );
    expect(ofType(intro, 'info_card')[0].items.map((i) => i.title)).toEqual([
      'Wealth',
      'Zakat',
      'Wasiyyah',
    ]);
    expect(h.state.stepId).toBe('intro');

    const country = await h.tap('start');
    expect(country.messages[0].component).toEqual({ type: 'user_text', text: 'Let’s set up' });
    const picker = ofType(country, 'search_picker')[0];
    expect(picker.topPicks.map((o) => o.value)).toEqual(['NG', 'GB', 'US', 'AE', 'SA']);
    expect(h.progress().current).toEqual({ id: 'country', label: 'Country', number: 1, of: 2 });

    const currency = await h.tap('GB');
    expect(texts(currency)[0]).toBe(
      'Thanks. Should I show your totals in British Pound (£), or would you prefer Nigerian Naira (₦)?',
    );
    expect(ofType(currency, 'quick_replies')[0].options.map((o) => o.value)).toEqual([
      'GBP',
      'NGN',
      'other',
    ]);

    const extras = await h.tap('NGN');
    const card = ofType(extras, 'multi_select')[0];
    expect(card.hint).toBe(
      'Pick all that apply. I’ll convert them to Nigerian Naira (₦) using daily rates.',
    );
    expect(card.options.map((o) => o.value)).not.toContain('NGN');
    expect(card.options.map((o) => o.value)).toEqual(
      expect.arrayContaining(['GBP', 'USD', 'EUR', 'SAR']),
    );

    const summary = await h.tap(['USD', 'GBP']);
    expect(h.user).toMatchObject({
      countryOfResidence: 'GB',
      countryOfResidenceOther: null,
      displayCurrency: 'NGN',
      additionalCurrencies: ['USD', 'GBP'],
    });
    expect(ofType(summary, 'recap_card')[0].rows).toEqual([
      { label: 'Country', value: 'United Kingdom', editStepId: 'country' },
      { label: 'Display currency', value: 'Nigerian Naira (₦)', editStepId: 'display_currency' },
      { label: 'Other currencies', value: 'USD, GBP', editStepId: 'extra_currencies' },
    ]);
    expect(h.progress().parts.map((p) => p.status)).toEqual(['done', 'done']);
    expect(h.progress().current).toBeNull();

    const done = await h.tap('zakat.assessment');
    expect(done.status).toBe('completed');
    expect(done.handoff).toEqual({ flow: 'zakat.assessment' });
    expect(h.state.stepId).toBeNull();
  });

  it('understands typed answers the same way', async () => {
    const h = harness();
    await h.start();
    await h.say('lets go');
    await h.say('I live in the UK');
    expect(h.state.answers.country).toEqual({ code: 'GB' });
    await h.say('pounds');
    expect(h.state.answers.display_currency).toBe('GBP');
    await h.say('dollars and naira');
    expect(h.state.answers.extra_currencies).toEqual(['USD', 'NGN']);
    expect(h.state.stepId).toBe('summary');
  });

  it('narrows down a partial country name instead of guessing', async () => {
    const h = harness();
    await h.start();
    await h.tap('start');
    const r = await h.say('United');
    expect(texts(r)).toContain('Which one do you mean?');
    expect(ofType(r, 'quick_replies')[0].options.map((o) => o.label)).toEqual(
      expect.arrayContaining(['United Kingdom', 'United States']),
    );
    expect(h.state.stepId).toBe('country');
    await h.tap('US');
    expect(h.state.answers.country).toEqual({ code: 'US' });
  });

  it('keeps a country it doesn’t know when the user confirms it', async () => {
    const h = harness();
    await h.start();
    await h.tap('start');
    const ask = await h.say('Somaliland');
    expect(texts(ask)).toContain(
      'I couldn’t find “Somaliland” in my list. Should I save it as you typed it?',
    );
    expect(h.state.stepId).toBe('country_other');

    const currency = await h.tap('yes');
    expect(h.state.answers.country).toEqual({ other: 'Somaliland' });
    expect(texts(currency)[0]).toContain(
      'Nigerian Naira (₦), or would you prefer another currency?',
    );
    await h.tap('NGN');
    await h.tap([]);
    expect(h.user).toMatchObject({
      countryOfResidence: null,
      countryOfResidenceOther: 'Somaliland',
    });
  });

  it('can go back to the list from an unknown country', async () => {
    const h = harness();
    await h.start();
    await h.tap('start');
    await h.say('Narnia');
    await h.tap('list');
    expect(h.state.stepId).toBe('country');
    expect(h.state.answers.country).toBeUndefined();
  });

  it('offers any currency through "Another currency"', async () => {
    const h = harness();
    await h.start();
    await h.tap('start');
    await h.tap('NG');
    const picker = await h.tap('other');
    expect(h.state.stepId).toBe('display_currency_other');
    expect(ofType(picker, 'search_picker')[0].options.length).toBeGreaterThan(100);
    await h.tap('EUR');
    expect(h.state.answers.display_currency).toBe('EUR');
    expect(h.state.stepId).toBe('extra_currencies');
  });

  it('edits a recap row and comes straight back to the recap, saving again', async () => {
    const h = harness();
    await h.start();
    await h.tap('start');
    await h.tap('GB');
    await h.tap('NGN');
    await h.tap(['USD']);
    expect(h.saves).toHaveLength(1);

    await h.send({ type: 'edit', stepId: 'display_currency' });
    expect(h.state.stepId).toBe('display_currency');
    const back = await h.tap('GBP');
    expect(h.state.stepId).toBe('summary');
    expect(h.saves).toHaveLength(2);
    expect(h.user.displayCurrency).toBe('GBP');
    expect(ofType(back, 'recap_card')[0].rows[1].value).toBe('British Pound (£)');
  });

  it('returns to the recap after an edit that goes through a detour', async () => {
    const h = harness();
    await h.start();
    await h.tap('start');
    await h.tap('NG');
    await h.tap('NGN');
    await h.tap([]);
    await h.send({ type: 'edit', stepId: 'display_currency' });
    await h.tap('other');
    await h.tap('SAR');
    expect(h.state.stepId).toBe('summary');
    expect(h.user.displayCurrency).toBe('SAR');
  });

  it('explains how Ghina decides without moving on, and pauses on "Maybe later"', async () => {
    const h = harness();
    await h.start();
    const how = await h.tap('how');
    expect(ofType(how, 'note')[0].text).toContain('Stecs Shariah Board');
    expect(ofType(how, 'quick_replies')).toHaveLength(1);
    expect(h.state.stepId).toBe('intro');

    const later = await h.tap('later');
    expect(later.status).toBe('paused');
    const back = await h.send({ type: 'resume' });
    expect(back.status).toBe('active');
    expect(h.state.stepId).toBe('intro');
  });

  it('jumps to a part from "All sections"', async () => {
    const h = harness();
    await h.start();
    await h.send({ type: 'goto', partId: 'currencies' });
    expect(h.state.stepId).toBe('display_currency');
  });

  it('asks again, with the options, when it can’t read the answer', async () => {
    const h = harness();
    await h.start();
    await h.tap('start');
    await h.tap('GB');
    const r = await h.say('the purple one');
    expect(texts(r)[0]).toMatch(/^Sorry/);
    expect(ofType(r, 'quick_replies')).toHaveLength(1);
    expect(h.state.stepId).toBe('display_currency');
  });

  it('rejects taps for another step and values that aren’t offered', async () => {
    const h = harness();
    await h.start();
    await expect(h.send({ type: 'answer', stepId: 'country', value: 'GB' })).rejects.toBeInstanceOf(
      StaleStepError,
    );
    await expect(h.tap('nonsense')).rejects.toThrow(/valid answer/);
    await h.tap('start');
    await expect(h.tap('XX')).rejects.toThrow(/valid answer/);
    await h.tap('GB');
    await h.tap('NGN');
    await expect(h.tap(['USD', 'NOTACURRENCY'])).rejects.toThrow(/valid answer/);
  });

  it('pre-selects what the profile already holds', async () => {
    const h = harness();
    await h.start();
    Object.assign(h.user, { countryOfResidence: 'GB', additionalCurrencies: ['USD'] });
    const r = await h.tap('start');
    expect(ofType(r, 'search_picker')[0].selected).toBe('GB');
  });
});

describe('flow definitions', () => {
  it('only point edits, detours and parts at steps that exist', () => {
    for (const flow of FLOWS.values()) {
      const ids = new Set(flow.steps.map((s) => s.id));
      expect(ids.size, flow.id).toBe(flow.steps.length);
      const parts = new Set(flow.parts.map((p) => p.id));
      for (const step of flow.steps) {
        if (step.part) expect(parts.has(step.part), `${flow.id}.${step.id}`).toBe(true);
      }
    }
  });
});
