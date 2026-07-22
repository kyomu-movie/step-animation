# Visual and motion contract

## Image routing

Set `diagramType` to exactly one of `flow`, `cycle`, `comparison`, `steps`, or `freeform`. Choose no more than two closest examples total from `reference/` and successful review videos named by `learning_rule/successes/*.json`. If any selected example is an MP4, extract only its completed frame into the ignored workspace; do not create a tracked poster. View each selected still or final frame first, label it as a layout/style reference rather than an edit target, and include only those selected references in the generation call. Never reproduce their wording.

Generate the initial diagram in one built-in native image-generation call on a perfectly flat removable chroma background: use `#00ff00`, or `#ff00ff` when the artwork contains green. Keep the key color out of the subject. Include these negative constraints: no color bleeding, no visual noise, no truncated shapes, and no clipped or truncated text.

Copy the selected generated file from `$CODEX_HOME/generated_images` into the ignored project workspace with a new versioned name. Run the installed imagegen `remove_chroma_key.py` helper with border auto-key, soft matte, and despill; validate an alpha channel, transparent corners, useful subject coverage, and clean edges before importing it. Do not overwrite an earlier version. The built-in tool does not provide true native transparency or a destination-path guarantee. Never use an image API, API key, or CLI fallback in this workflow; report a built-in-tool failure instead.

For a chat correction, first view the current local image, edit it with the built-in tool, save a new version, repeat chroma removal when needed, validate it, and import that version.

For an explicitly requested Adobe correction, use the available Adobe connector to upload the current revision, apply only the requested edits, download the result to a new versioned path under the ignored workspace, normalize and re-import it, display it, and require a fresh image OK. If the connector is unavailable, say so and offer the chat-native edit. Never substitute a manual overwrite as the normal correction flow.

Use only:

- Background: exact `items/黒板.png`
- Palette: `#f9f9f9`, `#030303`, `#CF6767`, `#FFCE1F`, `#68a9cf`
- Main text: Noto Sans JP Black
- Supporting text: Noto Sans JP Bold

Keep all important content inside the 16:9 safe area. For `cycle`, place nodes at equal angles and use circular relation arrows.

## Motion contract

- Fade text and icons into place without changing their final geometry.
- Draw arrows along their own paths; do not fade a complete arrow in as one object.
- Complete all animation by `10.0s` and preserve the exact completed diagram through `16.0s`.
- Keep the last keyframe of every element identical to the approved image state.

Store private working data only below `export/<id>/<id>_構造/`. Keep `structure.json`, `animation.json`, and `project.json` there. Use the repository validator as the schema authority; fix its errors before asking for structure approval.
