# Learning rules

Only Markdown files present in `learning_rule/approved/` on `main` are active rules. A contributor's review branch places its proposed generic rule there, but it remains inactive until `@kyomu-movie` merges the ready PR.

`learning_rule/successes/` stores short machine-readable metadata for merged examples. None of these learning directories may contain source scripts, generated images, extracted labels, private references, or credentials.

`learning_rule/candidates/` is an optional tracked staging or archive location for generic proposals that are not yet submitted. The standard chat workflow keeps the approved proposal privately under `export/`, then copies it directly to `approved/` on the review branch; that file is still inactive until the owner merge.

Review files use `<project-id>-<github-login>` as their basename. Do not promote or edit a rule outside the owner-reviewed merge flow.
