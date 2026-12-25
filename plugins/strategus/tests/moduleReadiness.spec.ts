import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useStrategusStore } from '../src/store/useStrategusStore';
import { useValidation } from '../src/store/validation';

beforeEach(() => setActivePinia(createPinia()));

function validDesign() {
  const store = useStrategusStore();
  store.studyName = 'Incidence study';
  store.cohorts = [
    { cohortId: 1, cohortName: 'Exposed', cohortDefinition: '{}', role: 'Target', subjectCount: null },
    { cohortId: 2, cohortName: 'Event', cohortDefinition: '{}', role: 'Outcome', subjectCount: null },
  ];
  store.outcomes = [{ cohortId: 2, cleanWindow: 0 }];
  const keys = Object.keys(store.enabledModules) as Array<keyof typeof store.enabledModules>;
  for (const key of keys) store.enabledModules[key] = false;
  return store;
}

it('blocks export for a missing prediction role while keeping the design valid', () => {
  const store = validDesign();
  const validation = useValidation();
  expect(validation.statusFor('overview').status).toBe('neutral');
  expect(validation.statusFor('modules')).toEqual({ status: 'valid', message: 'No modules enabled' });
  expect(validation.canExport.value).toBe(true);

  store.enabledModules.PLP = true;
  store.cohorts[1].role = 'Comparator';
  expect(validation.moduleStatus('plp')).toMatchObject({ status: 'warning', message: expect.stringContaining('Outcome role') });
  expect(validation.statusFor('study').status).toBe('valid');
  expect(validation.canExport.value).toBe(false);

  store.cohorts[1].role = 'Outcome';
  store.cohorts[0].role = 'Comparator';
  expect(validation.moduleStatus('plp').message).toContain('Target role');
  store.cohorts[0].role = 'Target';
  expect(validation.canExport.value).toBe(true);
});

it('requires both target and event roles for treatment patterns and ignores exit-only entries', () => {
  const store = validDesign();
  const validation = useValidation();
  store.enabledModules.TreatmentPatterns = true;
  const roles = store.treatmentPatternsSettings.cohortRoles;
  roles.push({ type: 'exit', cohortId: 2, cohortName: 'Event' });
  expect(validation.moduleStatus('treatmentPatterns').status).toBe('warning');
  roles.push({ type: 'target', cohortId: 1, cohortName: 'Exposed' });
  expect(validation.canExport.value).toBe(false);
  roles[0].type = 'event';
  expect(validation.statusFor('modules').status).toBe('valid');
  expect(validation.canExport.value).toBe(true);
  roles.shift();
  expect(validation.canExport.value).toBe(false);
  store.enabledModules.TreatmentPatterns = false;
  expect(validation.canExport.value).toBe(true);
});
