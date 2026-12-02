import { useCallback, useEffect, useState } from 'react';
import {
  loadThresholds,
  resetThresholds as clearThresholds,
  saveThresholds,
} from './priorityStorage';
import { defaultThresholds, validateThresholds, type PriorityThresholds } from './responsePriority';

interface State {
  countryCode: string;
  thresholds: PriorityThresholds;
  isCustom: boolean;
}

/**
 * The priority thresholds for one country. Switching country loads that
 * country's own saved values (or the defaults) and never shows another's.
 */
export function usePriorityThresholds(countryCode: string) {
  const [state, setState] = useState<State>(() => ({
    countryCode,
    thresholds: defaultThresholds(),
    isCustom: false,
  }));

  useEffect(() => {
    setState({ countryCode, ...loadThresholds(countryCode) });
  }, [countryCode]);

  // Between a country switch and the load above, show the defaults, not the previous country's
  const current: State =
    state.countryCode === countryCode
      ? state
      : { countryCode, thresholds: defaultThresholds(), isCustom: false };

  const update = useCallback(
    (thresholds: PriorityThresholds) => {
      // Checked again on every edit, so a rule that has been fixed stops being unknown and the list of
      // problems is always current. Only a clean configuration is saved (see saveThresholds).
      const checked = validateThresholds(JSON.parse(JSON.stringify(thresholds)));
      saveThresholds(countryCode, checked);
      setState({ countryCode, thresholds: checked, isCustom: true });
    },
    [countryCode]
  );

  const reset = useCallback(() => {
    clearThresholds(countryCode);
    setState({ countryCode, thresholds: defaultThresholds(), isCustom: false });
  }, [countryCode]);

  return { thresholds: current.thresholds, isCustom: current.isCustom, update, reset };
}
