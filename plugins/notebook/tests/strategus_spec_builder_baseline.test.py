"""Check the Python builder against the same R-generated fixture used by WebR."""
import json
import sys
from pathlib import Path

tests = Path(__file__).resolve().parent
sys.path.insert(0, str(tests.parent / "src/kernels/pyodide"))
from strategus_spec_builder import create_fit_outcome_model_args

baseline = json.loads((tests / "fixtures/strategus-baseline.json").read_text())
module = next(m for m in baseline["moduleSpecifications"] if m["module"] == "CohortMethodModule")
expected = module["settings"]["cmAnalysisList"][0]["fitOutcomeModelArgs"]
actual = create_fit_outcome_model_args()
for key in ("modelType", "stratified", "useCovariates", "inversePtWeighting"):
    assert actual[key] == expected[key], (key, actual[key], expected[key])
for key in ("maxIterations", "tolerance", "fold", "seed", "cvRepetitions"):
    assert actual["control"][key] == expected["control"][key], key
# The fixture stores bounds rounded by R's JSON writer.
assert [round(x, 4) for x in actual["profileBounds"]] == expected["profileBounds"]
