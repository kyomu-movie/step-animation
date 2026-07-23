# Learning rules

Only Markdown files present in `learning_rule/approved/` on `main` are active rules. A contributor's review branch places its proposed generic rule there, but it remains inactive until `@kyomu-movie` merges the ready PR.
Each member caches a snapshot of those `main` rules in their Codex home directory. Before `codex:new`, the tool checks only the remote `main` commit. It downloads rule files only after that commit changes, records the chosen commit in the private project state, and falls back to the last valid cache only when the remote cannot be reached. If a newer `main` is known but its replacement snapshot cannot be downloaded, it stops rather than silently using stale rules.

`learning_rule/successes/` stores short machine-readable metadata for merged examples. None of these learning directories may contain source scripts, generated images, extracted labels, private references, or credentials.

`learning_rule/candidates/` is an optional tracked staging or archive location for generic proposals that are not yet submitted. The standard chat workflow keeps the approved proposal privately under `export/`, then copies it directly to `approved/` on the review branch; that file is still inactive until the owner merge.

Generated review files use `<project-id>-<github-login>` as their basename. Owner-maintained baseline rules may use a stable descriptive basename, such as `visual-style.md`, but still require an owner-reviewed merge before they become active. Do not promote or edit a rule outside that flow.
