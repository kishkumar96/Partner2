'use client';

import { useT, type MessageKey } from '@/i18n';

/** One translated label in JSX, for components that otherwise need no hook (TC11) */
export default function T({ k, vars }: { k: MessageKey; vars?: Record<string, string | number> }) {
  const t = useT();
  return <>{t(k, vars)}</>;
}
