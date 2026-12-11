import { HttpError } from '../http-error.js';
import { assist } from './assist.js';
import type { Component } from './components.js';
import {
  keyOf,
  type Answers,
  type Flow,
  type FlowContext,
  type Handoff,
  type Outcome,
  type Step,
} from './flow.js';

/**
 * Runs flows: takes the conversation's saved state and the user's input, works out the answer,
 * and returns the new state plus the messages to show. It doesn't touch the database itself;
 * steps that save data do it through `ctx.services`.
 */

export type ConversationStatus = 'active' | 'paused' | 'completed';

export interface ConversationState {
  /** The step waiting for an answer; null once the flow has finished. */
  stepId: string | null;
  answers: Answers;
  scratch: Record<string, unknown>;
  /** Set when the user is editing from a recap: where to go back to after this answer. */
  returnTo: string | null;
}

/** The user's input for one turn. */
export type TurnInput =
  /** A tap: the value for the step it was shown with. */
  | { type: 'answer'; stepId: string; value: unknown }
  /** Typed text for the current step, or the transcript of a voice note (`voice: true`). */
  | { type: 'text'; text: string; stepId?: string; voice?: boolean }
  /** ✎ on a recap row: answer that step again, then come back. */
  | { type: 'edit'; stepId: string }
  /** "All sections": jump to the start of a part. */
  | { type: 'goto'; partId: string }
  /** "Maybe later" / "Later": keep the place and stop for now. */
  | { type: 'pause' }
  /** Coming back: show the current step again. */
  | { type: 'resume' };

export interface OutMessage {
  role: 'user' | 'assistant';
  stepId: string | null;
  component: Component;
}

export interface TurnResult {
  state: ConversationState;
  status: ConversationStatus;
  messages: OutMessage[];
  handoff?: Handoff;
}

/** A tap meant for a step that is no longer the current one, e.g. a double tap. */
export class StaleStepError extends HttpError {
  constructor(currentStepId: string | null) {
    super(409, 'That question has already been answered', { currentStepId });
  }
}

export const UNCLEAR: Component = {
  type: 'text',
  text: 'Sorry, I didn’t quite get that. You can tap an option, or say it another way.',
};

export const PAUSED: Component = {
  type: 'text',
  text: 'No problem. I’ll keep your place, so you can pick up where you left off.',
};

function stepById(flow: Flow, id: string): Step {
  const step = flow.steps.find((s) => s.id === id);
  if (!step) throw new Error(`Flow ${flow.id} has no step ${id}`);
  return step;
}

const applies = (step: Step, ctx: FlowContext) => !step.detour && (step.when?.(ctx) ?? true);

/** The next step in order after `afterId` (or the first), skipping detours and unmet `when`s. */
function nextStepId(flow: Flow, afterId: string | null, ctx: FlowContext): string | null {
  const from = afterId === null ? 0 : flow.steps.findIndex((s) => s.id === afterId) + 1;
  return flow.steps.slice(from).find((s) => applies(s, ctx))?.id ?? null;
}

const assistant = (stepId: string | null, components: Component[]): OutMessage[] =>
  components.map((component) => ({ role: 'assistant', stepId, component }));

/** The components of a step that take an answer, to show again after "Sorry…". */
const inputsOf = (components: Component[]) => {
  const inputs = components.filter((c) => 'stepId' in c);
  return inputs.length > 0 ? inputs : components;
};

async function enter(flow: Flow, stepId: string, ctx: FlowContext): Promise<OutMessage[]> {
  const step = stepById(flow, stepId);
  await step.enter?.(ctx);
  return assistant(stepId, step.render(ctx));
}

export interface PartProgress {
  id: string;
  label: string;
  status: 'not_started' | 'in_progress' | 'done';
}

export interface Progress {
  title: string;
  /** The part the current step belongs to, e.g. Part 1 of 2. Null outside any part. */
  current: { id: string; label: string; number: number; of: number } | null;
  parts: PartProgress[];
}

/** Where the user is in the flow, for the progress bar and "All sections". */
export function progressOf(flow: Flow, state: ConversationState, ctx: FlowContext): Progress {
  const parts = flow.parts.map((part): PartProgress => {
    const keys = [
      ...new Set(flow.steps.filter((s) => s.part === part.id && applies(s, ctx)).map(keyOf)),
    ];
    const answered = keys.filter((k) => k in state.answers).length;
    const status =
      keys.length > 0 && answered === keys.length
        ? 'done'
        : answered > 0
          ? 'in_progress'
          : 'not_started';
    return { ...part, status };
  });
  const partId = state.stepId ? stepById(flow, state.stepId).part : undefined;
  const index = flow.parts.findIndex((p) => p.id === partId);
  return {
    title: flow.title,
    current: index >= 0 ? { ...flow.parts[index], number: index + 1, of: flow.parts.length } : null,
    parts,
  };
}

/** Starts a flow at its first step. */
export async function startFlow(flow: Flow, ctx: FlowContext): Promise<TurnResult> {
  const stepId = nextStepId(flow, null, ctx);
  if (!stepId) throw new Error(`Flow ${flow.id} has no steps`);
  const state: ConversationState = { stepId, answers: ctx.answers, scratch: {}, returnTo: null };
  ctx.scratch = state.scratch;
  const messages = await enter(flow, stepId, ctx);
  return { state, status: 'active', messages };
}

/** Plays one turn. `ctx.answers` and `ctx.scratch` must be the state's own objects. */
export async function playTurn(
  flow: Flow,
  current: ConversationState,
  status: ConversationStatus,
  input: TurnInput,
  ctx: FlowContext,
): Promise<TurnResult> {
  if (status === 'completed' || current.stepId === null) {
    throw new HttpError(409, 'This conversation has finished. Start a new one.');
  }
  const state: ConversationState = structuredClone(current);
  ctx.answers = state.answers;
  ctx.scratch = state.scratch;
  const stepId = state.stepId!;
  const step = stepById(flow, stepId);

  switch (input.type) {
    case 'pause':
      return { state, status: 'paused', messages: assistant(stepId, [PAUSED]) };

    case 'resume':
      return { state, status: 'active', messages: assistant(stepId, step.render(ctx)) };

    case 'edit': {
      const target = flow.steps.find((s) => s.id === input.stepId);
      if (!target || target.detour) throw new HttpError(400, `There is no step ${input.stepId}`);
      state.returnTo = state.returnTo ?? stepId;
      state.stepId = target.id;
      return { state, status: 'active', messages: await enter(flow, target.id, ctx) };
    }

    case 'goto': {
      const target = flow.steps.find((s) => s.part === input.partId && applies(s, ctx));
      if (!target) throw new HttpError(400, `There is no part ${input.partId}`);
      state.returnTo = null;
      state.stepId = target.id;
      return { state, status: 'active', messages: await enter(flow, target.id, ctx) };
    }

    case 'answer': {
      if (input.stepId !== stepId) throw new StaleStepError(stepId);
      const value = step.accept(input.value, ctx);
      if (value === undefined) throw new HttpError(400, `That isn’t a valid answer for ${stepId}`);
      const echo: OutMessage = {
        role: 'user',
        stepId,
        component: { type: 'user_text', text: step.describe(value, ctx) },
      };
      return apply(flow, state, step, value, step.onAnswer?.(value, ctx) ?? { kind: 'next' }, ctx, [
        echo,
      ]);
    }

    case 'text': {
      if (input.stepId !== undefined && input.stepId !== stepId) {
        throw new StaleStepError(stepId);
      }
      const echo: OutMessage = {
        role: 'user',
        stepId,
        component: { type: 'user_text', text: input.text, ...(input.voice ? { voice: true } : {}) },
      };
      const sorry = (reply?: string): TurnResult => ({
        state,
        status: 'active',
        messages: [
          echo,
          ...assistant(stepId, [
            reply ? { type: 'text', text: reply } : UNCLEAR,
            ...inputsOf(step.render(ctx)),
          ]),
        ],
      });

      const own = step.interpret(input.text, ctx);
      if (own.kind === 'outcome')
        return apply(flow, state, step, undefined, own.outcome, ctx, [echo]);
      let raw: unknown;
      let byAi = false;
      let reply: string | undefined;
      if (own.kind === 'answer') {
        raw = own.value;
      } else {
        // Our parser couldn't read it: let the AI try before giving up.
        const helped = await assist(step, input.text, ctx);
        if (helped?.read.kind === 'answer') {
          raw = helped.read.value;
          byAi = true;
        } else {
          reply = helped?.reply;
        }
      }
      const value = raw === undefined ? undefined : step.accept(raw, ctx);
      if (value === undefined) {
        if (own.kind === 'unclear' && own.otherwise) {
          return apply(flow, state, step, undefined, own.otherwise, ctx, [echo]);
        }
        return sorry(reply);
      }
      const messages = [echo];
      // Say how the AI read it, so the user can catch a wrong guess (and ✎ it on the recap).
      if (byAi) {
        messages.push(
          ...assistant(stepId, [
            { type: 'text', text: `I took that as “${step.describe(value, ctx)}”.` },
          ]),
        );
      }
      return apply(
        flow,
        state,
        step,
        value,
        step.onAnswer?.(value, ctx) ?? { kind: 'next' },
        ctx,
        messages,
      );
    }
  }
}

async function apply(
  flow: Flow,
  state: ConversationState,
  step: Step,
  value: unknown,
  outcome: Outcome,
  ctx: FlowContext,
  messages: OutMessage[],
): Promise<TurnResult> {
  switch (outcome.kind) {
    case 'stay': {
      const say = assistant(step.id, outcome.say);
      const again = outcome.reask === false ? [] : assistant(step.id, inputsOf(step.render(ctx)));
      return { state, status: 'active', messages: [...messages, ...say, ...again] };
    }
    case 'pause':
      return {
        state,
        status: 'paused',
        messages: [...messages, ...assistant(step.id, outcome.say)],
      };
    case 'goto': {
      Object.assign(state.scratch, outcome.scratch);
      state.stepId = outcome.stepId;
      return {
        state,
        status: 'active',
        messages: [...messages, ...(await enter(flow, outcome.stepId, ctx))],
      };
    }
    case 'finish': {
      if (value !== undefined) state.answers[keyOf(step)] = value;
      state.stepId = null;
      state.returnTo = null;
      return {
        state,
        status: 'completed',
        messages: [...messages, ...assistant(step.id, outcome.say ?? [])],
        handoff: outcome.handoff,
      };
    }
    case 'next': {
      if (value !== undefined) state.answers[keyOf(step)] = value;
      // Detour answers belong to the step they replace, so clear what the detour left behind.
      state.scratch = {};
      ctx.scratch = state.scratch;
      const next = state.returnTo ?? nextStepId(flow, nextAnchor(flow, step), ctx);
      state.returnTo = null;
      if (next === null) {
        state.stepId = null;
        return { state, status: 'completed', messages };
      }
      state.stepId = next;
      return {
        state,
        status: 'active',
        messages: [...messages, ...(await enter(flow, next, ctx))],
      };
    }
  }
}

/**
 * Where to continue from after a step. A detour continues after the step whose answer it gives
 * (same key), so the detour for "another currency" carries on like the currency question itself.
 */
function nextAnchor(flow: Flow, step: Step): string {
  if (!step.detour) return step.id;
  return flow.steps.find((s) => !s.detour && keyOf(s) === keyOf(step))?.id ?? step.id;
}
