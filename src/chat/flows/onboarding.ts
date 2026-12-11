import type { Component, Option } from '../components.js';
import {
  acceptChoice,
  interpretChoice,
  labelOf,
  type Flow,
  type FlowContext,
  type Step,
} from '../flow.js';
import { isNone, matchList, matchOption } from '../parse.js';
import {
  COUNTRIES,
  COUNTRY_ALIASES,
  CURRENCY_ALIASES,
  CURRENCY_CODES,
  currencyLabel,
  findCountry,
  isCurrency,
} from '../reference.js';
import { HOW_GHINA_DECIDES } from '../content.js';

/**
 * Epic 1, Figma 1.1–1.4: introduce Ghina, then collect country, display currency and extra
 * currencies as quick taps, save them to the profile and offer where to go next.
 */

/** A country from the list, or a name we don't have that the user asked us to keep. */
export type CountryAnswer = { code: string } | { other: string };

const DEFAULT_CURRENCY = 'NGN';
const TOP_COUNTRIES = ['NG', 'GB', 'US', 'AE', 'SA'];
const TOP_CURRENCIES = ['USD', 'GBP', 'EUR', 'SAR', 'AED', 'NGN'];

const countryOptions: Option[] = COUNTRIES.map((c) => ({ label: c.name, value: c.code }));
const currencyOptions: Option[] = CURRENCY_CODES.map((code) => ({
  label: currencyLabel(code),
  value: code,
}));
const currencyOption = (code: string): Option => ({ label: currencyLabel(code), value: code });

const text = (t: string): Component => ({ type: 'text', text: t });

function firstName(name: string | null): string | null {
  const first = name?.trim().split(/\s+/)[0];
  return first ? first : null;
}

const countryAnswer = (ctx: FlowContext) => ctx.answers.country as CountryAnswer | undefined;

/** The currency of the chosen country; Naira when we don't know it. */
function localCurrency(ctx: FlowContext): string {
  const answer = countryAnswer(ctx);
  const code = answer && 'code' in answer ? answer.code : ctx.user.countryOfResidence;
  return (code && findCountry(code)?.currency) || DEFAULT_CURRENCY;
}

const displayCurrency = (ctx: FlowContext): string =>
  (ctx.answers.display_currency as string | undefined) ?? ctx.user.displayCurrency;

const countryName = (answer: CountryAnswer): string =>
  'code' in answer ? (findCountry(answer.code)?.name ?? answer.code) : answer.other;

/** "Which one do you mean?" with the matches as chips, for typed text that fits several. */
function narrowDown(stepId: string, values: string[], options: Option[]) {
  return {
    kind: 'outcome' as const,
    outcome: {
      kind: 'stay' as const,
      reask: false,
      say: [
        text('Which one do you mean?'),
        {
          type: 'quick_replies' as const,
          stepId,
          options: values.slice(0, 8).map((v) => ({ label: labelOf(v, options), value: v })),
        },
      ],
    },
  };
}

const INTRO_OPTIONS: Option[] = [
  { label: 'Let’s set up', value: 'start' },
  { label: 'How Ghina decides', value: 'how' },
  { label: 'Maybe later', value: 'later' },
];

const intro: Step = {
  id: 'intro',
  placeholder: 'Ask Ghina anything…',
  render(ctx) {
    const name = firstName(ctx.user.name);
    return [
      text(
        `Assalamu alaikum${name ? `, ${name}` : ''}. I’m Ghina, your Shariah-compliant wealth companion in Stecs.`,
      ),
      {
        type: 'info_card',
        title: 'Here’s how I can help',
        items: [
          {
            icon: 'wealth',
            title: 'Wealth',
            subtitle: 'Record what you own and owe, in any currency',
          },
          {
            icon: 'zakat',
            title: 'Zakat',
            subtitle: 'Check Nisab, track your Hawl and calculate what’s due',
          },
          {
            icon: 'wasiyyah',
            title: 'Wasiyyah',
            subtitle: 'Prepare and download your Islamic will',
          },
        ],
      },
      {
        type: 'note',
        tone: 'info',
        text: 'My calculations follow the methodology approved by the Stecs Shariah Board. Tap “How Ghina decides” to read it.',
      },
      text('Setup takes about 2 minutes. You can stop at any time and pick up where you left off.'),
      { type: 'quick_replies', stepId: 'intro', options: INTRO_OPTIONS },
    ];
  },
  accept: (value) => acceptChoice(value, INTRO_OPTIONS),
  interpret: (t) =>
    interpretChoice(t, INTRO_OPTIONS, {
      'lets go': 'start',
      start: 'start',
      'set up': 'start',
      setup: 'start',
      later: 'later',
      'not now': 'later',
    }),
  onAnswer(value) {
    if (value === 'how')
      return { kind: 'stay', say: [{ type: 'note', tone: 'info', text: HOW_GHINA_DECIDES }] };
    if (value === 'later') {
      return {
        kind: 'pause',
        say: [text('No problem. Come back whenever you’re ready and I’ll pick up from here.')],
      };
    }
    return { kind: 'next' };
  },
  describe: (value) => labelOf(value, INTRO_OPTIONS),
};

const country: Step = {
  id: 'country',
  part: 'country',
  placeholder: 'Type your country…',
  render(ctx) {
    const answer = countryAnswer(ctx);
    const selected =
      answer && 'code' in answer ? answer.code : (ctx.user.countryOfResidence ?? null);
    return [
      text(
        'Great. Which country do you live in? This sets your default currency and how I show values.',
      ),
      {
        type: 'search_picker',
        stepId: 'country',
        title: 'Country of residence',
        placeholder: 'Search countries',
        topPicks: TOP_COUNTRIES.map((code) => ({ label: findCountry(code)!.name, value: code })),
        options: countryOptions,
        selected,
        otherHint: 'Not seeing your country? Type it and I’ll add it.',
        confirmLabel: 'Confirm country',
      },
    ];
  },
  accept: (value) =>
    typeof value === 'string' && findCountry(value)
      ? ({ code: value } satisfies CountryAnswer)
      : undefined,
  interpret: (t) =>
    interpretChoice(t, countryOptions, COUNTRY_ALIASES, {
      onMany: (values) => narrowDown('country', values, countryOptions),
      // Maybe a city, nickname or misspelling the AI can place; if not, offer to save it as typed.
      onNone: () => ({
        kind: 'unclear',
        otherwise: { kind: 'goto', stepId: 'country_other', scratch: { typedCountry: t.trim() } },
      }),
    }),
  describe: (value) => countryName(value as CountryAnswer),
};

const OTHER_COUNTRY_OPTIONS: Option[] = [
  { label: 'Yes, save it', value: 'yes' },
  { label: 'Show me the list', value: 'list' },
];

/** "Not seeing your country? Type it and I'll add it." */
const countryOther: Step = {
  id: 'country_other',
  key: 'country',
  part: 'country',
  detour: true,
  render: (ctx) => [
    text(
      `I couldn’t find “${String(ctx.scratch.typedCountry)}” in my list. Should I save it as you typed it?`,
    ),
    { type: 'quick_replies', stepId: 'country_other', options: OTHER_COUNTRY_OPTIONS },
  ],
  accept(value, ctx) {
    if (value === 'list') return 'list';
    const typed = ctx.scratch.typedCountry;
    if (value !== 'yes' || typeof typed !== 'string' || !typed) return undefined;
    return { other: typed.slice(0, 100) } satisfies CountryAnswer;
  },
  interpret: (t) => interpretChoice(t, OTHER_COUNTRY_OPTIONS, { no: 'list' }),
  onAnswer: (value) => (value === 'list' ? { kind: 'goto', stepId: 'country' } : { kind: 'next' }),
  describe: (value) => (value === 'list' ? 'Show me the list' : 'Yes, save it'),
};

function displayCurrencyOptions(ctx: FlowContext): Option[] {
  const local = localCurrency(ctx);
  const picks = [local, DEFAULT_CURRENCY].filter((c, i, all) => all.indexOf(c) === i);
  return [...picks.map(currencyOption), { label: 'Another currency', value: 'other' }];
}

const displayCurrencyStep: Step = {
  id: 'display_currency',
  part: 'currencies',
  placeholder: 'Type a currency…',
  render(ctx) {
    const local = localCurrency(ctx);
    const question =
      local === DEFAULT_CURRENCY
        ? `Thanks. Should I show your totals in ${currencyLabel(local)}, or would you prefer another currency?`
        : `Thanks. Should I show your totals in ${currencyLabel(local)}, or would you prefer ${currencyLabel(DEFAULT_CURRENCY)}?`;
    return [
      text(question),
      { type: 'quick_replies', stepId: 'display_currency', options: displayCurrencyOptions(ctx) },
    ];
  },
  accept: (value) =>
    value === 'other' || (typeof value === 'string' && isCurrency(value)) ? value : undefined,
  interpret(t, ctx) {
    const choice = interpretChoice(t, displayCurrencyOptions(ctx), CURRENCY_ALIASES);
    if (choice.kind === 'answer') return choice;
    return interpretChoice(t, currencyOptions, CURRENCY_ALIASES, {
      onMany: (values) => narrowDown('display_currency', values, currencyOptions),
    });
  },
  onAnswer: (value) =>
    value === 'other' ? { kind: 'goto', stepId: 'display_currency_other' } : { kind: 'next' },
  describe: (value) => (value === 'other' ? 'Another currency' : currencyLabel(String(value))),
};

const displayCurrencyOther: Step = {
  id: 'display_currency_other',
  key: 'display_currency',
  part: 'currencies',
  detour: true,
  placeholder: 'Type a currency…',
  render: (ctx) => [
    text('Which currency would you like to see your totals in?'),
    {
      type: 'search_picker',
      stepId: 'display_currency_other',
      title: 'Display currency',
      placeholder: 'Search currencies',
      topPicks: TOP_CURRENCIES.map(currencyOption),
      options: currencyOptions,
      selected: displayCurrency(ctx),
      confirmLabel: 'Confirm currency',
    },
  ],
  accept: (value) => (typeof value === 'string' && isCurrency(value) ? value : undefined),
  interpret: (t) =>
    interpretChoice(t, currencyOptions, CURRENCY_ALIASES, {
      onMany: (values) => narrowDown('display_currency_other', values, currencyOptions),
    }),
  describe: (value) => currencyLabel(String(value)),
};

function extraCurrencyOptions(ctx: FlowContext, selected: string[]): Option[] {
  const display = displayCurrency(ctx);
  const codes = [localCurrency(ctx), DEFAULT_CURRENCY, ...TOP_CURRENCIES.slice(0, 4), ...selected];
  return [...new Set(codes)]
    .filter((c) => c !== display)
    .slice(0, 8)
    .map(currencyOption);
}

function selectedExtras(ctx: FlowContext): string[] {
  const saved =
    (ctx.answers.extra_currencies as string[] | undefined) ?? ctx.user.additionalCurrencies;
  return saved.filter((c) => c !== displayCurrency(ctx));
}

const extraCurrencies: Step = {
  id: 'extra_currencies',
  part: 'currencies',
  placeholder: 'Type currencies, e.g. USD and GBP…',
  render(ctx) {
    const selected = selectedExtras(ctx);
    const display = displayCurrency(ctx);
    return [
      {
        type: 'multi_select',
        stepId: 'extra_currencies',
        title: 'Do you also hold money or assets in other currencies?',
        hint: `Pick all that apply. I’ll convert them to ${currencyLabel(display)} using daily rates.`,
        options: extraCurrencyOptions(ctx, selected),
        selected,
        noneLabel: 'None of these',
        doneLabel: 'Done',
      },
    ];
  },
  accept(value, ctx) {
    if (!Array.isArray(value) || !value.every((v) => typeof v === 'string' && isCurrency(v))) {
      return undefined;
    }
    return [...new Set(value as string[])].filter((c) => c !== displayCurrency(ctx)).slice(0, 20);
  },
  interpret(t) {
    if (isNone(t)) return { kind: 'answer', value: [] };
    const codes = matchList(t, currencyOptions, CURRENCY_ALIASES);
    return codes ? { kind: 'answer', value: codes } : { kind: 'unclear' };
  },
  describe: (value) =>
    (value as string[]).length > 0 ? (value as string[]).join(', ') : 'None of these',
};

const PATHS = [
  {
    label: 'Calculate my Zakat',
    value: 'zakat.assessment',
    subtitle: 'Around 5–8 minutes',
    icon: 'zakat',
    badge: 'Recommended',
  },
  {
    label: 'Record my wealth',
    value: 'wealth.add_asset',
    subtitle: 'Add what you own and owe',
    icon: 'wealth',
  },
  {
    label: 'Prepare my Wasiyyah',
    value: 'wasiyyah',
    subtitle: 'Save your progress as you go',
    icon: 'wasiyyah',
  },
];

const summary: Step = {
  id: 'summary',
  placeholder: 'Or tell me what you need…',
  async enter(ctx) {
    const answer = countryAnswer(ctx);
    const display = displayCurrency(ctx);
    const updated = await ctx.services.users.update(ctx.user.id, {
      ...(answer
        ? {
            countryOfResidence: 'code' in answer ? answer.code : null,
            countryOfResidenceOther: 'other' in answer ? answer.other : null,
          }
        : {}),
      displayCurrency: display,
      additionalCurrencies: selectedExtras(ctx),
    });
    if (updated) ctx.user = updated;
  },
  render(ctx) {
    const { user } = ctx;
    const country = user.countryOfResidence
      ? (findCountry(user.countryOfResidence)?.name ?? user.countryOfResidence)
      : (user.countryOfResidenceOther ?? 'Not given');
    return [
      {
        type: 'recap_card',
        title: 'All set. Here’s what I saved',
        rows: [
          { label: 'Country', value: country, editStepId: 'country' },
          {
            label: 'Display currency',
            value: currencyLabel(user.displayCurrency),
            editStepId: 'display_currency',
          },
          {
            label: 'Other currencies',
            value:
              user.additionalCurrencies.length > 0 ? user.additionalCurrencies.join(', ') : 'None',
            editStepId: 'extra_currencies',
          },
        ],
        footnote: 'You can change these anytime in Ghina settings.',
      },
      text('What would you like to do first?'),
      { type: 'path_cards', stepId: 'summary', options: PATHS },
    ];
  },
  accept: (value) => acceptChoice(value, PATHS),
  interpret(t) {
    const m = matchOption(t, PATHS, {
      zakat: 'zakat.assessment',
      'calculate zakat': 'zakat.assessment',
      wealth: 'wealth.add_asset',
      'add an asset': 'wealth.add_asset',
      will: 'wasiyyah',
      wasiyyah: 'wasiyyah',
    });
    return m.kind === 'one' ? { kind: 'answer', value: m.value } : { kind: 'unclear' };
  },
  onAnswer: (value) => ({ kind: 'finish', handoff: { flow: String(value) } }),
  describe: (value) => labelOf(value, PATHS),
};

export const onboardingFlow: Flow = {
  id: 'onboarding',
  title: 'Profile setup',
  parts: [
    { id: 'country', label: 'Country' },
    { id: 'currencies', label: 'Currencies' },
  ],
  steps: [
    intro,
    country,
    countryOther,
    displayCurrencyStep,
    displayCurrencyOther,
    extraCurrencies,
    summary,
  ],
};
