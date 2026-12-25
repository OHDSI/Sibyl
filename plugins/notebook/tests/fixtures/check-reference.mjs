import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const baseline = JSON.parse(readFileSync(new URL('./strategus-baseline.json', import.meta.url), 'utf8'))

// The fixture has real OHDSI expressions, the scenarios use synthetic cohorts.
// Compare the full module settings, and IDs and field names for every cohort.
function comparable(spec) {
  const { moduleSpecifications, sharedResources } = structuredClone(spec)
  const plp = moduleSpecifications.find(m => m.module === 'PatientLevelPredictionModule')
  for (const design of plp.settings.modelDesignList) {
    assert.ok(Number.isInteger(design.splitSettings.seed), 'Missing or invalid random split seed')
    delete design.splitSettings.seed
  }
  return {
    moduleSpecifications,
    sharedResources: sharedResources.map(resource => ({
      keys: Object.keys(resource).sort(),
      cohorts: resource.cohortDefinitions.map(row => ({
        id: row.cohortId, keys: Object.keys(row).sort(),
      })).sort((a, b) => a.id - b.id),
    })),
  }
}

// R stores class and function markers as attributes. jsonlite strips them,
// rounds profile bounds and unboxes singleton vectors in the reference.
function pythonOutput(spec) {
  const result = JSON.parse(JSON.stringify(spec, (key, value) =>
    key === '_class' || key === '_fun' ? undefined : value))
  const settings = name => result.moduleSpecifications.find(m => m.module === name).settings
  const fit = settings('CohortMethodModule').cmAnalysisList[0].fitOutcomeModelArgs
  fit.profileBounds = fit.profileBounds.map(bound => Number(bound.toFixed(4)))
  assert.deepEqual(fit.prior.exclude, [])
  fit.prior.exclude = null
  const design = settings('PatientLevelPredictionModule').modelDesignList[0]
  const param = design.modelSettings.param
  assert.equal(param.attr_settings.modelName, 'lassoLogisticRegression')
  assert.equal(param.attr_settings.cyclopsModelType, 'logistic')
  assert.ok(Number.isInteger(param.attr_settings.seed))
  delete param.attr_settings
  assert.deepEqual(param.includeCovariateIds, [])
  param.includeCovariateIds = null
  assert.deepEqual(param.priorParams.exclude, [0])
  param.priorParams.exclude = 0
  assert.deepEqual(design.featureEngineeringSettings, [{}])
  design.featureEngineeringSettings = [[]]
  return result
}

export function checkReference(spec, language) {
  const actual = language === 'python' ? pythonOutput(spec) : spec
  assert.deepStrictEqual(comparable(actual), comparable(baseline))
}
