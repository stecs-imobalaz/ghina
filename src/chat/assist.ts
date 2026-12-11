import type { ChoiceOption, ResolveRequest } from '../ai/types.js';
import type { Component } from './components.js';
import type { FlowContext, Interpretation, Step } from './flow.js';

/**
 * The AI fallback for typed (or spoken) replies our parser couldn't read. It builds the request
 * from what the step showed the user, so flows need no extra code. Any failure (no AI set up,
 * timeout, provider error) counts as "couldn't read it", never as an error for the user.
 */

export interface Assisted {
  read: Interpretation;
  /** A clarifying question from the AI, shown instead of the stock "Sorry…". */
  reply?: string;
}

/** The question and choices a step showed, as the AI should see them. */
export function requestFor(step: Step, text: string, ctx: FlowContext): ResolveRequest | null {
  const components = step.render(ctx);
  const question = components
    .flatMap((c: Component) => {
      if (c.type === 'text') return [c.text];
      if (c.type === 'multi_select') return [c.title, c.hint ?? ''];
      if (c.type === 'search_picker') return [c.title];
      return [];
    })
    .filter(Boolean)
    .join(' ');
  const input = components.find(
    (c) =>
      c.type === 'quick_replies' ||
      c.type === 'search_picker' ||
      c.type === 'multi_select' ||
      c.type === 'path_cards',
  );
  if (!input || !('options' in input)) return null;
  const options: ChoiceOption[] = input.options.map((o) => ({ label: o.label, value: o.value }));
  const multiple = input.type === 'multi_select';
  return {
    question,
    options,
    multiple,
    ...(multiple && input.noneLabel ? { noneLabel: input.noneLabel } : {}),
    text,
  };
}

export async function assist(
  step: Step,
  text: string,
  ctx: FlowContext,
  timeoutMs = 10_000,
): Promise<Assisted | null> {
  const ai = ctx.services.ai;
  if (!ai) return null;
  const request = requestFor(step, text, ctx);
  if (!request) return null;
  let timer: NodeJS.Timeout | undefined;
  try {
    const resolution = await Promise.race([
      ai.resolve(request),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('AI resolver timed out')), timeoutMs);
      }),
    ]);
    if (resolution.kind === 'unclear')
      return { read: { kind: 'unclear' }, reply: resolution.reply };
    const value = request.multiple ? resolution.values : resolution.values[0];
    return { read: { kind: 'answer', value } };
  } catch (err) {
    console.error('AI resolver failed:', err instanceof Error ? err.message : err);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
