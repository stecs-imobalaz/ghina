import type { Flow } from '../flow.js';
import { onboardingFlow } from './onboarding.js';

/** Every flow the chat can run, by id. Later phases add Wealth, Zakat and Wasiyyah here. */
export const FLOWS: ReadonlyMap<string, Flow> = new Map(
  [onboardingFlow].map((flow) => [flow.id, flow]),
);
