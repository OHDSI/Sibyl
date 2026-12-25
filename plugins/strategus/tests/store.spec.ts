import { describe, it, expect, beforeEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { useStrategusStore } from '../src/store/useStrategusStore';
import { useValidation } from '../src/store/validation';

describe('useValidation', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('reports missing outcomes and updates the count as outcomes are added', () => {
    const store = useStrategusStore();
    const validation = useValidation();
    store.outcomes = [];
    expect(validation.statusFor('outcomes')).toEqual({ status: 'warning', message: 'Add at least 1 outcome' });
    store.outcomes.push({ cohortId: 2, cleanWindow: 0 }, { cohortId: 3, cleanWindow: 365 });
    expect(validation.statusFor('outcomes')).toEqual({ status: 'valid', message: '2 outcome(s) defined' });
  });

  it('tracks incidence eligibility as cohort roles and named windows change', () => {
    const store = useStrategusStore();
    const validation = useValidation();
    const incidence = () => validation.moduleStatus('cohortIncidence');
    store.enabledModules.CohortIncidence = false;
    expect(incidence()).toEqual({ status: 'neutral', message: 'Disabled' });
    store.enabledModules.CohortIncidence = true;
    store.timeAtRisk[0].label = '   ';
    store.cohorts = [];
    expect(incidence().message).toMatch(/Target cohort.*Outcome cohort.*time-at-risk window/);
    store.cohorts.push({ cohortId: 1, cohortName: 'A', role: 'Target', subjectCount: null, cohortDefinition: '{}' });
    expect(incidence().message).not.toContain('Target cohort');
    expect(incidence().message).toContain('Outcome cohort');
    store.cohorts.push({ ...store.cohorts[0], role: 'Outcome', cohortId: 2, cohortName: 'B' });
    expect(incidence()).toEqual({
      status: 'warning', message: 'To enable: define a time-at-risk window (Study Design → Time-at-Risk).',
    });
    store.timeAtRisk[0].label = 'Follow-up';
    expect(validation.statusFor('tar')).toEqual({ status: 'valid', message: '1 time-at-risk window defined' });
    expect(incidence()).toEqual({ status: 'valid', message: 'Design auto-built from cohorts and TAR.' });
    store.cohorts.shift();
    expect(incidence()).toEqual({
      status: 'warning', message: 'To enable: add a Target cohort (Study Design → Cohorts).',
    });
  });

  // 1. warns when study name is empty
  it('warns when study name is empty', () => {
    const store = useStrategusStore();
    const validation = useValidation();

    store.studyName = '';
    expect(validation.statusFor('setup').status).toBe('warning');
  });

  // 2. is valid when study name is set
  it('is valid when study name is set', () => {
    const store = useStrategusStore();
    const validation = useValidation();

    store.studyName = 'My Study';
    expect(validation.statusFor('setup').status).toBe('valid');
  });

  // 3. warns when no cohorts
  it('warns when no cohorts', () => {
    const store = useStrategusStore();
    const validation = useValidation();

    store.cohorts = [];
    expect(validation.statusFor('cohorts').status).toBe('warning');
  });

  // 4. cohort diagnostics is always valid when enabled
  it('cohort diagnostics is always valid when enabled', () => {
    const store = useStrategusStore();
    const validation = useValidation();

    // CohortDiagnostics is enabled by default
    expect(store.isModuleEnabled('CohortDiagnostics')).toBe(true);
    expect(validation.moduleStatus('cohortDiagnostics').status).toBe('valid');
  });

  // 5. characterization warns without targets/outcomes
  it('characterization warns without targets/outcomes', () => {
    const store = useStrategusStore();
    const validation = useValidation();

    store.cohorts = [];
    // Characterization is enabled by default
    expect(store.isModuleEnabled('Characterization')).toBe(true);
    expect(validation.moduleStatus('characterization').status).toBe('warning');
  });

  // 6. characterization valid with targets and outcomes
  it('characterization valid with targets and outcomes', () => {
    const store = useStrategusStore();
    const validation = useValidation();

    store.cohorts = [
      {
        cohortId: 1,
        cohortName: 'Target Cohort',
        role: 'Target',
        subjectCount: null,
        cohortDefinition: '',
      },
      {
        cohortId: 2,
        cohortName: 'Outcome Cohort',
        role: 'Outcome',
        subjectCount: null,
        cohortDefinition: '',
      },
    ];

    expect(validation.moduleStatus('characterization').status).toBe('valid');
  });

  // 7. cohort method warns without comparisons (when outcomes exist but no comparisons)
  it('cohort method warns without comparisons', () => {
    const store = useStrategusStore();
    const validation = useValidation();

    store.outcomes = [{ cohortId: 1, cleanWindow: 365 }];
    store.comparisons = [];

    // CohortMethod is enabled by default
    expect(store.isModuleEnabled('CohortMethod')).toBe(true);
    expect(validation.moduleStatus('cohortMethod').status).toBe('warning');
  });

  // 8. disabled modules show neutral status
  it('disabled modules show neutral status', () => {
    const store = useStrategusStore();
    const validation = useValidation();

    // PLP is disabled by default
    expect(store.isModuleEnabled('PLP')).toBe(false);
    expect(validation.moduleStatus('plp').status).toBe('neutral');

    // PLPValidation is disabled by default
    expect(store.isModuleEnabled('PLPValidation')).toBe(false);
    expect(validation.moduleStatus('plpValidation').status).toBe('neutral');

    // EvidenceSynthesis is disabled by default
    expect(store.isModuleEnabled('EvidenceSynthesis')).toBe(false);
    expect(validation.moduleStatus('evidenceSynthesis').status).toBe('neutral');
  });

  // 9. comparisons valid when no estimation modules enabled
  it('comparisons valid when no estimation modules enabled', () => {
    const store = useStrategusStore();
    const validation = useValidation();

    // Disable CM and SCCS
    store.enabledModules.CohortMethod = false;
    store.enabledModules.SCCS = false;

    // No comparisons defined
    store.comparisons = [];

    expect(validation.statusFor('comparisons').status).toBe('valid');
  });

  // 10. canExport is false when study name missing
  it('canExport is false when study name missing', () => {
    const store = useStrategusStore();
    const validation = useValidation();

    store.studyName = '';
    expect(validation.canExport.value).toBe(false);
  });
});

describe('export eligibility after editing a valid study', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    const store = useStrategusStore();
    store.studyName = 'Incidence';
    store.enabledModules.CohortMethod = false;
    store.enabledModules.SCCS = false;
    store.cohorts = [
      { cohortId: 1, cohortName: 'Target', role: 'Target', subjectCount: null, cohortDefinition: '' },
      { cohortId: 2, cohortName: 'Outcome', role: 'Outcome', subjectCount: null, cohortDefinition: '' },
    ];
    store.outcomes = [{ cohortId: 2, cleanWindow: 0 }];
    store.timeAtRisk[0].label = 'Follow-up';
    expect(useValidation().canExport.value).toBe(true);
  });

  it('accepts zero clean days and prioritizes negative windows over a missing name', () => {
    const store = useStrategusStore();
    const validation = useValidation();
    store.outcomes[0].cleanWindow = -1;
    expect(validation.statusFor('outcomes').message).toBe('1 outcome(s) have cleanWindow < 0');
    expect(validation.canExport.value).toBe(false);
    store.studyName = '   ';
    expect(validation.statusFor('study').status).toBe('error');
    store.outcomes[0].cleanWindow = 0;
    expect(validation.statusFor('study').status).toBe('warning');
    expect(validation.canExport.value).toBe(false);
    store.studyName = 'Restored';
    expect(validation.canExport.value).toBe(true);
  });

  it('requires at least one labelled time-at-risk window', () => {
    const store = useStrategusStore();
    const validation = useValidation();
    store.timeAtRisk[0].label = '  ';
    expect(validation.statusFor('tar')).toEqual({ status: 'warning', message: 'Define at least 1 time-at-risk window' });
    expect(validation.moduleStatus('cohortIncidence').status).toBe('warning');
    expect(validation.canExport.value).toBe(false);
    store.timeAtRisk.push({ ...store.timeAtRisk[0], label: 'Second window' });
    expect(validation.statusFor('tar').message).toBe('2 time-at-risk windows defined');
    expect(validation.canExport.value).toBe(true);
  });

  it.each(['CohortMethod', 'SCCS'] as const)('requires a comparison when enabling %s', (name) => {
    const store = useStrategusStore();
    const validation = useValidation();
    store.toggleModule(name);
    expect(validation.statusFor('comparisons').status).toBe('warning');
    expect(validation.canExport.value).toBe(false);
    store.toggleModule(name);
    expect(validation.canExport.value).toBe(true);
  });

  it('blocks export when an enabled module is incomplete even with valid design sections', () => {
    const store = useStrategusStore();
    const validation = useValidation();
    store.cohorts = store.cohorts.filter(c => c.role !== 'Outcome');
    expect(validation.statusFor('study').status).toBe('valid');
    expect(validation.statusFor('modules').status).toBe('warning');
    expect(validation.canExport.value).toBe(false);
  });
});
