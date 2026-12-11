/**
 * What the chat asks of AI providers. The chat only depends on these interfaces, so a provider
 * can be swapped (or faked in tests) without touching the flows.
 */

export interface ChoiceOption {
  label: string;
  value: string;
}

/** One step's question and the user's reply that our own parser couldn't read. */
export interface ResolveRequest {
  /** What the step asked, e.g. "Which country do you live in?". */
  question: string;
  /** The answers the step accepts. The AI may only pick from these. */
  options: ChoiceOption[];
  /** True when several options may be picked (multi_select). */
  multiple: boolean;
  /** What "none of these" is called on this step, if it allows none. */
  noneLabel?: string;
  /** What the user typed, or what their voice note said. */
  text: string;
}

export type Resolution =
  /** The option values the reply means: exactly one, or any number (0 = none) when `multiple`. */
  | { kind: 'choice'; values: string[] }
  /** The reply doesn't answer the question. `reply` is a short clarifying question, if any. */
  | { kind: 'unclear'; reply?: string };

/** Maps an unpredictable reply onto one of a step's options. */
export interface AnswerResolver {
  resolve(request: ResolveRequest): Promise<Resolution>;
}

/** Turns a voice note into text. */
export interface Transcriber {
  transcribe(audio: Buffer, mimeType: string): Promise<string>;
}
