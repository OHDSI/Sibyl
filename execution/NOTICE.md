## Source provenance

The hades and cohort_discovery directories derive from OHDSI Data2Evidence, commit [98127fc](https://github.com/OHDSI/Data2Evidence/tree/98127fca2065dfb2ed896fef3440d34403c2a922/plugins/flows), under the [Apache License 2.0](../LICENSE). Prefix each original path under execution with plugins/flows in that repository. The original git object IDs and shared dependency watch list are in upstream.json. See Git history for Sibyl modifications. Third-party R, Python, driver and image licenses apply separately.

Run `python3 scripts/execution/check-upstream.py /path/to/Data2Evidence develop` from Sibyl to compare committed files, including additions and removals. Review each difference before updating the baseline.

D2E's jobplugins service dispatches strategus_plugin(json_graph, options) for kernel, graph, upload-results-from-storage and drop-results operations. Its Analytics integration uses cohort_generator_plugin(options). Scheduled Relay polling uses cohort_discovery_plugin(options). All run on the studies queue. D2E owns dataset resolution, operator scheduling and the existing deployment lifecycle. Keep the old entry points until their consumers have migrated.

The worker launchers, deployment checks, archive validation and associated
tests in execution/worker are adapted from
[OHDSI/Data2Evidence](https://github.com/OHDSI/Data2Evidence/tree/5f2c66106dc29c8e9a7d0e7e31e083279f562c20/services/alp-dataflow-gen-worker/sibyl)
under Apache-2.0. Sibyl packages local private archives, checks the installed
client and limits dispatch to the studies flows.
