# Synthetic submission contract v1

`submission.v1.json` describes a fictional two-cohort incidence study at site
`north`. It contains no patient records or credentials. The cohort definitions
are placeholders. The fixture tests the wire format, not clinical computation.

- Strategus builds the editor state from independent inputs and compares the
  GraphQL create payload and reopened export with `spec`.
- Central receives `reserve` through its Lambda entry point. Its package,
  reservation and completion responses must match `package`, `pending` and
  `complete` exactly. AWS clients and signing are simulated.
- Network Playwright routes serve those same responses and the exported
  `spec`. The test checks the ordered requests to the simulated execution,
  upload and Central services. A separate store test deliberately renames
  `url` and requires rejection before any upload.

Keep these expectations hand-authored. Review intentional contract changes
against both producers and consumers. Add a new version for incompatible
changes while the previous contract is supported.
