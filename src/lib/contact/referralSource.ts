export const REFERRAL_SOURCE_VALUES = [
  'social_media',
  'friend',
  'search_engine',
  'event',
  'press',
  'other',
] as const;

export type ReferralSource = (typeof REFERRAL_SOURCE_VALUES)[number];

export const MAX_REFERRAL_SOURCE_OTHER_LENGTH = 200;

export function isValidReferralSource(value: string): value is ReferralSource {
  return (REFERRAL_SOURCE_VALUES as readonly string[]).includes(value);
}
