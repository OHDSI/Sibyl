"""Build a synthetic observation-period study against the repository's locked runtime."""

import hashlib
import json
import pathlib
import sys
import zipfile

expression = {
    "PrimaryCriteria": {
        "CriteriaList": [{"ObservationPeriod": {}}],
        "ObservationWindow": {"PriorDays": 0, "PostDays": 0},
        "PrimaryCriteriaLimit": {"Type": "All"},
    },
    "ConceptSets": [],
    "InclusionRules": [],
    "QualifiedLimit": {"Type": "First"},
    "ExpressionLimit": {"Type": "First"},
    "CensoringCriteria": [],
    "CollapseSettings": {"CollapseType": "ERA", "EraPad": 0},
}
spec = {
    "sharedResources": [
        {
            "cohortDefinitions": [
                {
                    "cohortId": 1,
                    "cohortName": "Observed",
                    "cohortDefinition": json.dumps(expression),
                }
            ],
            "attr_class": ["CohortDefinitionSharedResources", "SharedResources"],
        }
    ],
    "moduleSpecifications": [
        {
            "module": "CohortGeneratorModule",
            "settings": {"generateStats": True},
            "attr_class": [
                "ModuleSpecifications",
                "CohortGeneratorModuleSpecifications",
            ],
        }
    ],
    "attr_class": "AnalysisSpecifications",
}

if __name__ == "__main__":
    spec_path = "specification/strategus.json"
    lock_path = "environment/renv.lock"
    files = {
        spec_path: json.dumps(spec).encode(),
        lock_path: (
            pathlib.Path(__file__).resolve().parents[2] / "hades/renv.lock"
        ).read_bytes(),
    }
    hashes = {k: hashlib.sha256(v).hexdigest() for k, v in files.items()}
    manifest = {
        "schemaVersion": "1.0",
        "studyId": "observed",
        "name": "Synthetic observation periods",
        "revision": hashes[spec_path],
        "specificationSha256": hashes[spec_path],
        "specification": spec_path,
        "environment": lock_path,
        "files": hashes,
    }
    with zipfile.ZipFile(sys.argv[1], "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("manifest.json", json.dumps(manifest))
        for path, content in files.items():
            archive.writestr(path, content)
