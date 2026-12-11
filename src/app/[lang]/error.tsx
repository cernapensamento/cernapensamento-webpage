'use client';

import { useEffect } from 'react';
import { initSentryClient } from '@/instrumentation-client';
import { LiteraryError } from '@/components/errors/LiteraryError';
import { ERROR_CODES } from '@/lib/constants';

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    void initSentryClient()
      .then((Sentry) => {
        Sentry?.captureException(error);
      })
      .catch(() => {
        // Non-critical: console.error below still records the failure
      });
    console.error(error);
  }, [error]);

  return (
    <LiteraryError code={ERROR_CODES.SERVER_ERROR} onAction={() => reset()} />
  );
}
