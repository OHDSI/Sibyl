import type { ValidationResult } from '../models/Validation';

export function readiness({ status }: ValidationResult) {
  switch (status) {
    case 'valid': return { label: 'Ready', tone: 'success' } as const;
    case 'warning': return { label: 'Needs input', tone: 'warning' } as const;
    case 'error': return { label: 'Needs input', tone: 'danger' } as const;
    case 'neutral': return undefined;
  }
}
