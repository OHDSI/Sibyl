# Study and result archives

Run `npm test` here on Node 22.13+ to exercise the browser and Deno-compatible TypeScript without installing dependencies. The study tests read the repository's pinned HADES lockfile.

A study ZIP includes a JSON specification, expanded cohort and concept definitions, a lockfile, a site configuration example and runner instructions. The revision is the SHA-256 digest of the exact specification bytes. Changing a study and exporting it again makes a new revision. The browser retains the revision, environment digest, study name and ID for later result matching.

In Studies, **Import study copy** creates a new site definition. **Results → Register study.zip** records the expected revision locally without creating a site definition. **Import result** checks the returned archive against the selected revision before caching its viewer payload in IndexedDB. Reimporting the same study, revision and run does not create another row. Upload to the site is a separate explicit action. Legacy archives and databases have no verified revision.

Checksums detect mismatched bytes. They cannot establish the identity of the sender. Only open artifacts from trusted sources. The ZIP32 reader supports stored and deflated entries, at most 4096 paths and 256 MiB of compressed and expanded data per archive. It rejects encrypted files, symlinks, unsafe paths, duplicate names, CRC failures, ZIP64 and archive comments. Study exports also respect the runner's 64 MiB limit.
