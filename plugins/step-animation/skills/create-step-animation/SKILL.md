---
name: create-step-animation
description: Create, revise, approve, render, and submit a Japanese script-driven step-animation MP4 with native image generation and the step-animation project CLIs. Use when a user gives a script in chat and wants a diagram animation, requests image or motion corrections, or wants an approved result submitted for owner review on GitHub.
---

# Create Step Animation

Keep the source script in chat. Never write it, generated images, extracted labels, or private references to Git-tracked files.

## Workflow

1. Read `learning_rule/approved/*.md` and `learning_rule/successes/*.json` from the current `main` branch. Treat nothing from an unmerged review branch as active.
2. Read [references/style-and-schema.md](references/style-and-schema.md), select one `diagramType`, and route to at most two closest examples total. Run `npm run codex:new` and use its project ID thereafter.
3. Turn the chat script into one complete 16:9 diagram with exactly one initial built-in native image-generation call. Use a flat removable chroma background, copy the selected output from `$CODEX_HOME/generated_images` into the ignored project workspace, remove the key with the installed imagegen helper, and validate alpha before importing it. This workflow never uses an image API, API key, or CLI fallback; if the built-in operation is unavailable, report the failure and stop.
4. Import the versioned image with `npm run codex:prepare-image -- --project <id> --source <path>`, show it, and ask for an explicit **画像OK**. For corrections, follow the chat or Adobe round trip in the reference, import the new revision, display it, and require a fresh image OK. After that OK, persist it with `npm run codex:validate -- --project <id> --approve image`. Do not use HyperFrames, InVideo, or Whimsical.
5. Create or update `structure.json` and `animation.json`, then run `npm run codex:extract-layers -- --project <id>` followed by `npm run codex:validate -- --project <id>`. Display `generated-image.png`, `contact-sheet.png`, and the arrow previews before presenting a short visual-order and timing summary—not raw JSON—and asking for an explicit **構成OK**. After that OK, run `npm run codex:validate -- --project <id> --approve structure`.
6. Finish all reveals by 10 seconds and hold the completed diagram through 16 seconds. Run `npm run codex:render -- --project <id>`; this command also performs the full video verification. Show `<id>.mp4` and ask for an explicit **動画OK**. After that OK, run `npm run codex:validate -- --project <id> --approve video`. Apply corrections at the earliest affected gate. Use `codex:verify` only as an optional diagnostic when rechecking existing files.
7. Draft one reusable motion rule in `<id>_構造/rule-proposal.md`. Exclude the script, wording, labels, image descriptions, and project-specific facts. Run `npm run codex:validate -- --project <id> --rule-ready`, show the exact proposal, and ask for an explicit **ルールOK**. After that OK, run `npm run codex:validate -- --project <id> --approve rule`.
8. Only after the persisted project state records the four approvals, run `npm run codex:prepare-review -- <id>` and `npm run codex:open-pr -- <id>`. Return the ready-for-review PR URL.

## Gates and review

- Treat only the named OK for the current revision as approval. A correction invalidates that gate and every dependent later gate.
- Do not infer approval from praise, silence, or a request to continue.
- Publish only the final MP4, sanitized motion summary, review request, approved proposal, and short success metadata.
- Create the ready PR against `kyomu-movie/step-animation:main`. The proposed rule becomes active only when `@kyomu-movie` merges it.
- If a command or image operation fails, report the failure; never fabricate an artifact or approval.
