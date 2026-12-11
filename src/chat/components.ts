import { z } from 'zod';

/**
 * What the app draws in the chat. Every message the backend sends is one component; the app has
 * one renderer per `type`. Components that take an answer carry the `stepId` the answer is for,
 * so the app sends it back with the tap.
 *
 * Names follow the "Input patterns" in the Figma designs. Add new components here as flows need
 * them; the app team gets this file's schemas as JSON Schema (see `componentJsonSchema`).
 */

const option = z.object({
  label: z.string(),
  value: z.string(),
});
export type Option = z.infer<typeof option>;

const text = z.object({
  type: z.literal('text'),
  text: z.string(),
});

/** A user's own message, as shown in the transcript: what they typed or the label they tapped. */
const userText = z.object({
  type: z.literal('user_text'),
  text: z.string(),
  /** True when the text is the transcript of a voice note. */
  voice: z.boolean().optional(),
});

/** 1.1 "Here's how I can help": a titled list of short items. */
const infoCard = z.object({
  type: z.literal('info_card'),
  title: z.string(),
  items: z.array(z.object({ icon: z.string(), title: z.string(), subtitle: z.string() })),
});

/** The ⓘ notes in the designs. `warning` is the amber style. */
const note = z.object({
  type: z.literal('note'),
  tone: z.enum(['info', 'warning']),
  text: z.string(),
});

/** Tappable chips under a question. */
const quickReplies = z.object({
  type: z.literal('quick_replies'),
  stepId: z.string(),
  options: z.array(option),
});

/** 1.2: top picks as chips, plus a searchable sheet with every option. */
const searchPicker = z.object({
  type: z.literal('search_picker'),
  stepId: z.string(),
  title: z.string(),
  placeholder: z.string(),
  topPicks: z.array(option),
  options: z.array(option),
  selected: z.string().nullable(),
  /** Shown under the list, e.g. "Not seeing your country? Type it and I'll add it." */
  otherHint: z.string().optional(),
  confirmLabel: z.string(),
});

/** 1.3: checkboxes with a sticky "Done · n selected" button. Sends an array of values. */
const multiSelect = z.object({
  type: z.literal('multi_select'),
  stepId: z.string(),
  title: z.string(),
  hint: z.string().optional(),
  options: z.array(option),
  selected: z.array(z.string()),
  /** The "None of these" row. Choosing it sends an empty array. */
  noneLabel: z.string().optional(),
  doneLabel: z.string(),
});

/** 1.4 "All set. Here's what I saved": rows with ✎ that reopen the step they came from. */
const recapCard = z.object({
  type: z.literal('recap_card'),
  title: z.string(),
  rows: z.array(
    z.object({
      label: z.string(),
      value: z.string(),
      /** Send `{ action: 'edit', stepId }` to change this row. */
      editStepId: z.string().optional(),
    }),
  ),
  footnote: z.string().optional(),
});

/** 1.4 "What would you like to do first?": large cards that start another flow. */
const pathCards = z.object({
  type: z.literal('path_cards'),
  stepId: z.string(),
  options: z.array(
    option.extend({
      subtitle: z.string(),
      icon: z.string(),
      badge: z.string().optional(),
    }),
  ),
});

export const componentSchema = z.discriminatedUnion('type', [
  text,
  userText,
  infoCard,
  note,
  quickReplies,
  searchPicker,
  multiSelect,
  recapCard,
  pathCards,
]);

export type Component = z.infer<typeof componentSchema>;

/** For the app team: every component as JSON Schema. */
export const componentJsonSchema = () => z.toJSONSchema(componentSchema);
