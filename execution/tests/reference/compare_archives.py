"""Exact synthetic Cohort Generator comparison except for clocks and run metadata."""

import csv
import io
import sys
import zipfile


def contents(path):
    with zipfile.ZipFile(path) as archive:
        data = {}
        for name in archive.namelist():
            if name in ("manifest.json", "execution.json"):
                continue
            raw = archive.read(name)
            if name.endswith("/cg_cohort_generation.csv"):
                rows = list(csv.DictReader(io.StringIO(raw.decode())))
                data[name] = [
                    {
                        k: v
                        for k, v in row.items()
                        if k
                        not in (
                            "start_time",
                            "execution_time",
                            "execution_duration",
                            "end_time",
                        )
                    }
                    for row in rows
                ]
            else:
                data[name] = raw
        return data


if __name__ == "__main__":
    a, b = map(contents, sys.argv[1:])
    assert a and any(k.endswith("/cg_cohort_count.csv") for k in a)
    assert a == b, [k for k in set(a) | set(b) if a.get(k) != b.get(k)]
