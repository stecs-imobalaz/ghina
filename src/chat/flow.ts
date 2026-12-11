import type { AnswerResolver } from '../ai/types.js';
import type { UserRow } from '../db/schema.js';
import type { UserRepository } from '../repositories/users.js';
import type { Component, Option } from './components.js';
import { matchOption } from './parse.js';

/**
 * A flow is a fixed, ordered list of steps written in code. Our code, not the AI, decides what
 * to ask next: the step order, `when` conditions and `goto` detours below.
 */

/** Saved answers, keyed by each step's `key`. */
export type Answers = Record<string, unknown>;

/** What steps may read and write outside the conversation. */
export interface FlowServices {
  users: UserRepository;
  /** Reads replies our own parser can't. Optional: without it, those replies get "Sorry…". */
  ai?: AnswerResolver;
}

export interface FlowContext {
  user: UserRow;
  answers: Answers;
  /** Short-lived data one step leaves for another, e.g. a country name we couldn't find. */
  scratch: Record<string, unknown>;
  services: FlowServices;
}

/** Another flow to start when this one finishes, e.g. from 1.4's path cards. */
export interface Handoff {
  flow: string;
}

/** What happens after a valid answer. */
export type Outcome =
  /** Save the answer and move to the next step (or back to the recap the user came from). */
  | { kind: 'next' }
  /** Don't save; show `say`, then (unless `reask` is false) the step's inputs again. */
  | { kind: 'stay'; say: Component[]; reask?: boolean }
  /** Don't save; go to another step, e.g. a detour. */
  | { kind: 'goto'; stepId: string; scratch?: Record<string, unknown> }
  /** Don't save; the user stepped away. Their place is kept. */
  | { kind: 'pause'; say: Component[] }
  /** Save the answer and end the flow. */
  | { kind: 'finish'; say?: Component[]; handoff?: Handoff };

/** How a step read typed text. */
export type Interpretation =
  | { kind: 'answer'; value: unknown }
  | { kind: 'outcome'; outcome: Outcome }
  /**
   * Our parser couldn't read it; the AI gets a try. If the AI can't either, `otherwise` happens
   * (e.g. offer to save an unknown country as typed), or else "Sorry, I didn't quite get that".
   */
  | { kind: 'unclear'; otherwise?: Outcome };

export interface Step {
  id: string;
  /** Where the answer is saved. Steps that ask the same thing another way share a key. */
  key?: string;
  /** The part it belongs to, for "Part 1 of 2" and "All sections". */
  part?: string;
  /** Only reached by `goto` from another step, never in the normal order. */
  detour?: boolean;
  /** Skipped when this returns false. */
  when?(ctx: FlowContext): boolean;
  /** Runs when the step is reached, before it's shown, e.g. to save what was gathered. */
  enter?(ctx: FlowContext): Promise<void>;
  /** The messages that ask this step's question. */
  render(ctx: FlowContext): Component[];
  /** Placeholder for the free-text box while this step is waiting. */
  placeholder?: string;
  /** Checks a tapped answer. Returns the value to save, or undefined if it isn't valid. */
  accept(value: unknown, ctx: FlowContext): unknown;
  /** Reads a typed answer. */
  interpret(text: string, ctx: FlowContext): Interpretation;
  /** Decides what a valid answer leads to. Default: next. */
  onAnswer?(value: unknown, ctx: FlowContext): Outcome;
  /** How an answer reads in the transcript, e.g. "United Kingdom" for GB. */
  describe(value: unknown, ctx: FlowContext): string;
}

export interface Part {
  id: string;
  label: string;
}

export interface Flow {
  id: string;
  /** "Profile setup", shown above the progress bar. */
  title: string;
  parts: Part[];
  steps: Step[];
}

export const keyOf = (step: Step): string => step.key ?? step.id;

/** Reads typed text as one of `options`; several matches → `onMany`, none → `onNone`. */
export function interpretChoice(
  text: string,
  options: Option[],
  aliases: Record<string, string> = {},
  handlers: {
    onMany?: (values: string[]) => Interpretation;
    onNone?: () => Interpretation;
  } = {},
): Interpretation {
  const m = matchOption(text, options, aliases);
  if (m.kind === 'one') return { kind: 'answer', value: m.value };
  if (m.kind === 'many' && handlers.onMany) return handlers.onMany(m.values);
  if (handlers.onNone) return handlers.onNone();
  return { kind: 'unclear' };
}

/** Accepts a tapped value only if it is one of `options`. */
export function acceptChoice(value: unknown, options: Option[]): string | undefined {
  return typeof value === 'string' && options.some((o) => o.value === value) ? value : undefined;
}

export const labelOf = (value: unknown, options: Option[]): string =>
  options.find((o) => o.value === value)?.label ?? String(value);
