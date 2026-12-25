import { expect, it } from 'vitest';
import { createPlpModelSettings, readPlpModelType } from '../src/services/PlpModelDefaults';

it.each([
  ['lassoLogisticRegression', 'fitCyclopsModel', 'logistic'],
  ['gradientBoosting', 'fitGradientBoostingMachine', 'BRT'],
  ['randomForest', 'fitRandomForest', 'RandomForest'],
  ['adaBoost', 'fitAdaBoost', 'adaBoost'],
  ['decisionTree', 'fitDecisionTree', 'decisionTree'],
  ['mlp', 'fitMLP', 'MLP'],
])('exports %s and imports older specifications without model metadata', (model, fitFunction, modelType) => {
  const settings = createPlpModelSettings(model);
  expect(settings).toMatchObject({ fitFunction, param: { attr_settings: { modelType } } });
  expect(readPlpModelType(settings)).toBe(model);
  expect(readPlpModelType({ fitFunction })).toBe(model);
});

it('uses logistic regression for unrecognized model types', () => {
  expect(readPlpModelType({ param: { attr_settings: { modelType: 'unknown' } } })).toBe('lassoLogisticRegression');
  expect(createPlpModelSettings('unknown')).toEqual(createPlpModelSettings('lassoLogisticRegression'));
});

it.each([
  ['randomForest', { ntrees: [500], maxDepth: [4, 17], minRows: [1], mtries: [-1], varImp: [true] }],
  ['gradientBoosting', { ntrees: [100, 300], maxDepth: [4, 6, 8], minRows: [20], learnRate: [0.01, 0.1, 0.3], varSampRate: [0.6, 0.8] }],
  ['adaBoost', { nEstimators: [50, 200], learningRate: [1] }],
  ['decisionTree', { maxDepth: [4, 10, 17], minSamplesSplit: [2], minSamplesLeaf: [1], minImpurityDecrease: [0.000001] }],
  ['mlp', { size: [4], alpha: [0.00001] }],
] as const)('keeps the default search grid and seed for %s', (name, grid) => {
  expect(createPlpModelSettings(name)).toMatchObject({
    attr_class: 'modelSettings', param: { seed: 1234, ...grid },
  });
});

it('uses the specified model over a conflicting legacy fitting function', () => {
  expect(readPlpModelType({ param: { attr_settings: { modelType: 'BRT' } }, fitFunction: 'fitMLP' }))
    .toBe('gradientBoosting');
});
