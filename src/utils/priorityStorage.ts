import {
  defaultThresholds,
  thresholdsAreValid,
  validateThresholds,
  type PriorityThresholds,
} from './responsePriority';

/**
 * Priority thresholds are kept per country, under a key that names the
 * country, so what is set for one country never applies to another.
 */
export const priorityStorageKey = (countryCode: string) =>
  `pdie.priorityThresholds.v1.${countryCode.toUpperCase()}`;

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const browserStorage = (): StorageLike | null => {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
};

/**
 * What this country has saved, or the defaults. Never throws. What was saved is checked as it is read (TD-017):
 * anything wrong is listed in `thresholds.issues` for the panel to show, an invalid rule is kept as written but
 * evaluates to unknown, and nothing is repaired in silence.
 */
export function loadThresholds(
  countryCode: string,
  storage: StorageLike | null = browserStorage()
): { thresholds: PriorityThresholds; isCustom: boolean } {
  let raw: string | null | undefined;
  try {
    raw = storage?.getItem(priorityStorageKey(countryCode));
  } catch {
    return { thresholds: defaultThresholds(), isCustom: false }; // blocked storage: nothing was saved to read
  }
  if (!raw) return { thresholds: defaultThresholds(), isCustom: false };
  try {
    return { thresholds: validateThresholds(JSON.parse(raw)), isCustom: true };
  } catch {
    return {
      thresholds: {
        ...defaultThresholds(),
        issues: [
          {
            where: 'Saved thresholds',
            message: 'could not be read, so the starting thresholds are in use',
          },
        ],
      },
      isCustom: false,
    };
  }
}

/** Saves only a clean configuration: an invalid one is refused (returns false) and nothing is stored. */
export function saveThresholds(
  countryCode: string,
  thresholds: PriorityThresholds,
  storage: StorageLike | null = browserStorage()
): boolean {
  try {
    if (!thresholdsAreValid(thresholds)) return false;
    const { issues: _issues, ...clean } = thresholds;
    void _issues;
    storage?.setItem(priorityStorageKey(countryCode), JSON.stringify(clean));
    return !!storage;
  } catch {
    return false;
  }
}

export function resetThresholds(
  countryCode: string,
  storage: StorageLike | null = browserStorage()
): void {
  try {
    storage?.removeItem(priorityStorageKey(countryCode));
  } catch {
    // Nothing to clear
  }
}
