/**
 * Round-trip tests against real OHDSI study spec fixtures.
 *
 * These tests verify that the plugin can import (deserialize) a real-world
 * Strategus analysis specification and re-export (serialize) it without
 * losing meaningful data: module set, cohort IDs, negative control counts.
 *
 * The goal is NOT byte-identical round-trips — the plugin intentionally
 * normalises certain fields (e.g. adds CohortGeneratorModule, rebuilds
 * subset definitions from comparisons). The goal is structural fidelity.
 *
 * All 14 study fixtures are checked in. The field-level comparisons live in
 * round-trip-deep.spec.ts.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useStrategusStore } from '../src/store/useStrategusStore';
import { deserializeSpec } from '../src/services/SpecDeserializer';
import { serializeSpec } from '../src/services/SpecSerializer';
import type { AnalysisSpecification } from '../src/models/AnalysisSpec';

const FIXTURES_DIR = join(__dirname, 'fixtures');

function loadFixture(name: string): AnalysisSpecification {
  const parsed = JSON.parse(readFileSync(join(FIXTURES_DIR, name), 'utf8'));
  if (!Array.isArray(parsed.moduleSpecifications) || !Array.isArray(parsed.sharedResources)) {
    throw new Error('Invalid study fixture ' + name);
  }
  return parsed;
}

function extractCohorts(spec: AnalysisSpecification): Array<{ cohortId: number }> {
  const sr = spec.sharedResources.find(
    (r) =>
      Array.isArray((r as Record<string, unknown>).attr_class) &&
      ((r as Record<string, unknown>).attr_class as string[]).includes('CohortDefinitionSharedResources')
  ) as { cohortDefinitions?: Array<{ cohortId: number }> } | undefined;
  return sr?.cohortDefinitions ?? [];
}

function extractNcs(spec: AnalysisSpecification): Array<{ cohortId: number }> {
  const sr = spec.sharedResources.find(
    (r) =>
      Array.isArray((r as Record<string, unknown>).attr_class) &&
      ((r as Record<string, unknown>).attr_class as string[]).includes('NegativeControlOutcomeSharedResources')
  ) as { negativeControlOutcomes?: { negativeControlOutcomeCohortSet?: Array<{ cohortId: number }> } } | undefined;
  return sr?.negativeControlOutcomes?.negativeControlOutcomeCohortSet ?? [];
}

function getModuleSet(spec: AnalysisSpecification): Set<string> {
  return new Set(spec.moduleSpecifications.map((m) => m.module));
}

// ---------------------------------------------------------------------------
// Fixture catalogue
// ---------------------------------------------------------------------------

// Use an explicit catalogue so a missing fixture fails the suite instead of
// quietly reducing the set of studies tested.
const FIXTURES = [
  'anti-vegf-kidney.json',
  'breast-cancer-screen.json',
  'dr-screening.json',
  'endo-pcos.json',
  'glp1-dili.json',
  'howoften.json',
  'mtx-sample.json',
  'semaglutide-naion-cd.json',
  'semaglutide-naion-es.json',
  'strategus-template-es.json',
  'strategus-template-full.json',
  'testing-nc-legend.json',
  'tutorial-demo-2024.json',
  'tutorial-strategus-study.json',
];

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Real OHDSI spec round-trip', () => {
  beforeEach(() => setActivePinia(createPinia()));

  for (const file of FIXTURES) {
    const spec = loadFixture(file);
    const synthesisOnly = spec.moduleSpecifications.length === 1 &&
      spec.moduleSpecifications[0].module === 'EvidenceSynthesisModule';

    describe(file, () => {
      it('deserializes without throwing', () => {
        const store = useStrategusStore();
        expect(() => deserializeSpec(spec, store)).not.toThrow();
      });

      it('preserves the set of modules', () => {
        const store = useStrategusStore();
        deserializeSpec(spec, store);
        const reserialized = serializeSpec(store);

        const origModules = getModuleSet(spec);
        const newModules = getModuleSet(reserialized);

        // CohortGeneratorModule is always injected by our serializer —
        // remove it from both sides before comparing.
        origModules.delete('CohortGeneratorModule');
        newModules.delete('CohortGeneratorModule');

        expect(newModules).toEqual(origModules);
      });

      if (synthesisOnly) {
        it('exports an empty cohort resource for an evidence synthesis study', () => {
          const store = useStrategusStore();
          expect(spec.sharedResources).toEqual([]);
          deserializeSpec(spec, store);
          expect(serializeSpec(store).sharedResources).toEqual([{
            attr_class: ['CohortDefinitionSharedResources', 'SharedResources'],
            cohortDefinitions: [],
          }]);
        });
      } else {
        it('preserves the cohort definitions', () => {
          const store = useStrategusStore();
          deserializeSpec(spec, store);
          const reserialized = serializeSpec(store);

          const origIds = extractCohorts(spec).map((c) => c.cohortId).sort((a, b) => a - b);
          const newIds = extractCohorts(reserialized).map((c) => c.cohortId).sort((a, b) => a - b);
          expect(newIds).toEqual(origIds);
        });
      }

      it('preserves the negative control outcomes', () => {
        const store = useStrategusStore();
        deserializeSpec(spec, store);
        const origNcs = extractNcs(spec);
        if (origNcs.length === 0) {
          // Spec has no NCs — verify the reserialised spec also has none.
          const newNcs = extractNcs(serializeSpec(store));
          expect(newNcs.length).toBe(0);
          return;
        }
        const newNcs = extractNcs(serializeSpec(store));
        expect(newNcs.length).toBe(origNcs.length);
      });

      it('produces a structurally valid spec', () => {
        const store = useStrategusStore();
        deserializeSpec(spec, store);
        const reserialized = serializeSpec(store);

        expect(reserialized.attr_class).toBe('AnalysisSpecifications');
        expect(Array.isArray(reserialized.sharedResources)).toBe(true);
        expect(Array.isArray(reserialized.moduleSpecifications)).toBe(true);
        const order = spec.moduleSpecifications.map(m => m.module);
        if (!order.includes('CohortGeneratorModule')) order.unshift('CohortGeneratorModule');
        expect(reserialized.moduleSpecifications.map(m => m.module)).toEqual(order);
      });

      it('loads the original cohort count into the store', () => {
        const store = useStrategusStore();
        deserializeSpec(spec, store);
        const origCohortCount = extractCohorts(spec).length;
        expect(store.cohorts.length).toBe(origCohortCount);
      });

      it('loads the original negative control count into the store', () => {
        const store = useStrategusStore();
        deserializeSpec(spec, store);
        const origNcs = extractNcs(spec);
        expect(store.negativeControls.length).toBe(origNcs.length);
      });
    });
  }
});

// ---------------------------------------------------------------------------
// Documented gaps
// ---------------------------------------------------------------------------
//
// 1. Subset definitions with definitionId < 1000:
//    Real study specs generated by Strategus R package use definitionId 1..N
//    for TCI-generated subset defs. The plugin skips those on import (only
//    reconstructs user-defined subsets with id >= 1000) and rebuilds them
//    from comparisons during export. This means subset def content may differ
//    from the original but the cohort set and structure are preserved.
//
// 2. semaglutide-naion-es.json — ES-only spec:
//    This spec has no sharedResources (no cohorts, no NCs). After round-trip,
//    the serializer adds an empty CohortDefinitionSharedResources. This is
//    structurally valid for Strategus even if the original had none.
//
// 3. CohortDiagnosticsModule attr_class order:
//    Some real specs have attr_class as ['CohortDiagnosticsModuleSpecifications',
//    'ModuleSpecifications'] (reversed vs our output). The deserializer only
//    uses modSpec.module (not attr_class) for dispatch, so this is harmless.
