"""Exercise image selection without contacting GitHub or Docker."""

import os
import subprocess
import tempfile
import unittest
from pathlib import Path


class ResolveTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        repo = self.root / "_d2e"
        repo.mkdir()

        def git(*args):
            return subprocess.check_output(
                [
                    "git",
                    "-c",
                    "user.name=CI",
                    "-c",
                    "user.email=ci@example.org",
                    *args,
                ],
                cwd=repo,
                text=True,
            ).strip()

        git("init", "-q")
        (repo / "docker-compose.yml").write_text(
            "image: ${DOCKER_IMAGE_PREFIX:-ghcr.io/ohdsi/}d2e-trex:${DOCKER_TAG_NAME:-develop}\n"
            "image: ${DOCKER_IMAGE_PREFIX:-ghcr.io/ohdsi/}d2e-logto:${DOCKER_TAG_NAME:-develop}\n"
        )
        (repo / "docker-compose-ci.yml").touch()
        for root, version in (
            (repo / "plugins/flows", "3.6.10"),
            (self.root / "execution", "3.9.9"),
        ):
            (root / "hades").mkdir(parents=True)
            (root / "hades/pyproject.toml").write_text(
                f"prefect[docker,shell]=={version}\n"
            )
        git("add", ".")
        git("commit", "-qm", "published")
        self.published = git("rev-parse", "HEAD")
        git("commit", "--allow-empty", "-qm", "in progress")
        self.head = git("rev-parse", "HEAD")
        docker = self.root / "docker"
        docker.write_text(
            "#!/bin/bash\n[[ $1 == manifest && $2 == inspect && $3 != *logto:develop-"
            + self.head[:7]
            + " ]]\n"
        )
        docker.chmod(0o755)

    def resolve(self, ref, tag="", event="push"):
        output = self.root / "out"
        result = subprocess.run(
            ["bash", Path(__file__).resolve().with_name("resolve.sh")],
            cwd=self.root,
            check=False,
            env=dict(
                os.environ,
                PATH=f"{self.root}:{os.environ['PATH']}",
                GITHUB_EVENT_NAME=event,
                D2E_REF=ref,
                D2E_TAG=tag,
                GITHUB_OUTPUT=str(output),
                GITHUB_SHA="candidate",
                GITHUB_STEP_SUMMARY=str(self.root / "summary"),
            ),
        )
        if result.returncode:
            self.assertFalse(output.exists())
            return None
        return dict(line.split("=", 1) for line in output.read_text().splitlines())

    def test_partial_image_set_uses_previous_revision(self):
        self.assertEqual(
            self.resolve("develop"),
            {"revision": self.published, "tag": "develop-" + self.published[:7]},
        )

    def test_pull_request_requires_compatible_images(self):
        # No origin exists in this fixture. Selecting the pinned PR must
        # fail instead of silently running the old worker.
        self.assertIsNone(self.resolve("develop", event="pull_request"))

    def test_schedule_stays_on_develop(self):
        self.assertEqual(
            self.resolve("develop", event="schedule")["revision"], self.published
        )

    def test_specific_commit_never_falls_back(self):
        self.assertIsNone(self.resolve(self.head))

    def test_custom_tag_pins_requested_commit(self):
        self.assertEqual(
            self.resolve("feature", "custom"), {"revision": self.head, "tag": "custom"}
        )

    def test_reject_multiline_tag(self):
        self.assertIsNone(self.resolve("feature", "tag\nother=value"))


if __name__ == "__main__":
    unittest.main()
