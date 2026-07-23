---
name: step-video
description: Create, revise, approve, render, and submit a Japanese script-driven step-animation MP4 with native image generation and the step-animation project CLIs. Use when the user sends `$step-video` with a script, gives a script in chat and wants a diagram animation, requests image or motion corrections, or wants an approved result submitted for owner review on GitHub.
---

# Step Video

Treat the text following `$step-video` as the source script. Keep the source script in chat. Never write it, generated images, extracted labels, or private references to Git-tracked files.

Read and write every Markdown and JSON file as UTF-8. On Windows, specify UTF-8 explicitly when a shell command reads text. Always use the exact Unicode background path `items/黒板.png`; never copy a mojibake rendering of that path into JSON.

Installed plugin build: `0.1.0+codex.20260723062250`.

## Workflow

1. Run `npm run codex:new -- --plugin-version 0.1.0+codex.20260723062250` before planning. It checks the GitHub `main` commit, downloads approved rules only when it changed, records `ruleSnapshot` in the project, and prints `rules.rulesDirectory`. Read `approved/*.md` and `successes/*.json` only from that printed directory; never use an unmerged branch or a local candidate as active. If `rules.status` is `offline-cache`, tell the user that the last approved cache is being used. If the command cannot reach main and no cache exists, or detects a newer main but cannot download its snapshot, stop before creating a project.
2. Read [references/style-and-schema.md](references/style-and-schema.md), select one `diagramType`, and route to at most two closest examples total. Use the project ID returned by `codex:new` thereafter. A rule-only update never requires a plugin update; update the plugin only when this workflow, schema, or renderer changes.
3. Before any image generation, fill `<id>_構造/image-plan.json` with the complete layout and motion plan. Give every text element a `textRole`, reserve a non-overlapping title box, set text size/spacing, and give every icon and its corresponding text the same `syncGroup`, `order`, `delayMs`, and `durationMs`. Run `npm run codex:validate-plan -- --project <id>` and fix every error before continuing. Do not ask for an extra approval at this internal preflight.
4. Make exactly one initial built-in native image-generation call for the planned icons and pictograms. Apply the reference palette hierarchy and diagram-type arrow rules, and render every human figure as a pictogram, but ask the image model to render no text, no letters, no numbers, and no arrows; keep every JSON-reserved text and relation area empty. Use a flat removable chroma background, copy the selected output from `$CODEX_HOME/generated_images` into the ignored project workspace, remove the key with the installed imagegen helper, and validate alpha before importing it. This workflow never uses an image API, API key, or CLI fallback; if the built-in operation is unavailable, report the failure and stop.
5. Import the versioned image with `npm run codex:prepare-image -- --project <id> --source <path>`. This derives `structure.json` and `animation.json` from `image-plan.json`, then composites the exact bundled Noto text and JSON arrows into the review image. Show it and ask for an explicit **画像OK**. For corrections, update `image-plan.json` when layout or text changes, or follow the chat/Adobe round trip for artwork changes; rerun plan validation and image preparation, display the new revision, and require a fresh image OK. After that OK, persist it with `npm run codex:validate -- --project <id> --approve image`. Do not use HyperFrames, InVideo, or Whimsical.
6. Run `npm run codex:extract-layers -- --project <id>` followed by `npm run codex:validate -- --project <id>`. Display `generated-image.png`, `contact-sheet.png`, and any arrow previews that exist before presenting a short visual-order and timing summary—not raw JSON—and asking for an explicit **構成OK**. After that OK, run `npm run codex:validate -- --project <id> --approve structure`.
7. Finish all reveals by 10 seconds and hold the completed diagram through 16 seconds. Run `npm run codex:render -- --project <id>`; this command also performs the full video verification. Show `<id>.mp4` and ask for an explicit **動画OK**. After that OK, run `npm run codex:validate -- --project <id> --approve video`. Apply corrections at the earliest affected gate. Use `codex:verify` only as an optional diagnostic when rechecking existing files.
8. Draft one reusable motion rule in `<id>_構造/rule-proposal.md`. Exclude the script, wording, labels, image descriptions, and project-specific facts. Run `npm run codex:validate -- --project <id> --rule-ready`, show the exact proposal, and ask for an explicit **ルールOK**. After that OK, run `npm run codex:validate -- --project <id> --approve rule`.
9. Only after the persisted project state records the four approvals, run `npm run codex:prepare-review -- <id>` and `npm run codex:open-pr -- <id>`. Return the ready-for-review PR URL.

## Gates and review

- Treat only the named OK for the current revision as approval. A correction invalidates that gate and every dependent later gate.
- Do not infer approval from praise, silence, or a request to continue.
- Publish only the final MP4, sanitized motion summary, review request, approved proposal, and short success metadata.
- Create the ready PR against `kyomu-movie/step-animation:main`. The proposed rule becomes active only when `@kyomu-movie` merges it.
- If a command or image operation fails, report the failure; never fabricate an artifact or approval.
