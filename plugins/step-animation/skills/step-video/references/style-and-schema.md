# Visual and motion contract

All JSON and Markdown is UTF-8. The only valid `backgroundAsset` value is the exact Unicode string `items/黒板.png`. If a terminal displays mojibake, reread the file with explicit UTF-8 instead of copying the corrupted text.

Before reading this reference, run `npm run codex:new -- --plugin-version 0.1.0+codex.20260723062250` and read active approved rules only from its printed `rules.rulesDirectory`. That cache is a snapshot of GitHub `main`; never treat local edits or candidate branches as active rules.

## Image routing
Set `diagramType` to exactly one of `flow`, `cycle`, `comparison`, `steps`, or `freeform`. Choose no more than two closest examples total from `reference/` and successful review videos named by `learning_rule/successes/*.json`. If any selected example is an MP4, extract only its completed frame into the ignored workspace; do not create a tracked poster. View each selected still or final frame first, label it as a layout/style reference rather than an edit target, and include only those selected references in the generation call. Never reproduce their wording. The current palette, pictogram, font, and diagram-type arrow contract always overrides a reference; never copy a conflicting color hierarchy, person style, or arrow pattern from an example.

Before image generation, make `image-plan.json` the private source of truth. It contains nested `structure` and `animation` documents. Use `textRole=title` for exactly one title, `label` or `supporting` for every other text, and a shared `syncGroup` on each icon, its corresponding text, and their animation items. Keep `asset` out of the plan. Run `codex:validate-plan`; never continue with title overlap, insufficient spacing, text overflow, unsafe margins, or unsynchronized groups.

Generate the initial artwork in one built-in native image-generation call on a perfectly flat removable chroma background: use `#00ff00`, or `#ff00ff` when the artwork contains green. Generate only the planned icons and pictograms inside their boxes. Render no text, letters, numbers, or arrows, and keep their reserved boxes empty because the local compositor adds them exactly from JSON. Keep the key color out of the subject. Include these negative constraints: no color bleeding, no visual noise, no truncated shapes, and no clipped artwork. When people appear, also prohibit photos, portraits, faces, realistic anatomy, anime characters, and 3D characters.

Copy the selected generated file from `$CODEX_HOME/generated_images` into the ignored project workspace with a new versioned name. Run the installed imagegen `remove_chroma_key.py` helper with border auto-key, soft matte, and despill; validate an alpha channel, transparent corners, useful subject coverage, and clean edges before importing it. Do not overwrite an earlier version. The built-in tool does not provide true native transparency or a destination-path guarantee. Never use an image API, API key, or CLI fallback in this workflow; report a built-in-tool failure instead.

For a chat correction, first view the current local image, edit it with the built-in tool, save a new version, repeat chroma removal when needed, validate it, and import that version.

For an explicitly requested Adobe correction, use the available Adobe connector to upload the current revision, apply only the requested edits, download the result to a new versioned path under the ignored workspace, normalize and re-import it, display it, and require a fresh image OK. If the connector is unavailable, say so and offer the chat-native edit. Never substitute a manual overwrite as the normal correction flow.

Use only:

- Background: exact `items/黒板.png`
- Default foreground colors: white `#f9f9f9` plus chalk red `#CF6767`; chalk red is the main accent, and a normal diagram must work with these two colors alone.
- Secondary color: chalk blue `#68a9cf`, used only when a second semantic distinction or visual grouping is useful.
- Exceptional optional color: chalk yellow `#FFCE1F`; omit it by default and use it only when a rare third distinction or critical highlight cannot be communicated clearly with white, red, and blue.
- Utility color: black `#030303`, allowed only for contrast, cutouts, or outlines; it is not a default generated foreground color.
- Main text: Noto Sans JP Black
- Supporting text: Noto Sans JP Bold
- Title tracking: default to 8% of font size; label/supporting tracking: default to 4%. Use a default line-height multiplier of 1.35. Increase the JSON text box instead of compressing or clipping text.
- People: every person or group must be a simple flat pictogram. Never generate a photo, portrait, facial depiction, realistic person, anime person, or 3D character.

Keep all important content inside the 16:9 safe area. For `cycle`, place nodes at equal angles and use circular relation arrows.

Apply arrows by diagram type:

- `comparison`: use a parallel side-by-side layout with alignment, spacing, dividers, or headings; never use an arrow.
- `flow`: use at least one directional arrow to communicate the flow.
- `cycle`: use one curved relation arrow per node and align all arrows into one clean circular ring.
- `steps` and `freeform`: prefer numbering, grouping, and layout; add an arrow only when the script explicitly asks for a directional relationship.

## Motion contract

- Fade text and icons into place without changing their final geometry.
- Assign one shared `syncGroup` (for example, `pair-01`) to every icon and all label or supporting text that describes it. Every item in that group must use identical `order`, `delayMs`, and `durationMs`, so the icon and text start and finish fading at the same frames. Keep independent titles and headings outside the group.
- Draw arrows along their own paths; do not fade a complete arrow in as one object.
- Complete all animation by `10.0s` and preserve the exact completed diagram through `16.0s`.
- Keep the last keyframe of every element identical to the approved image state.

Store private working data only below `export/<id>/<id>_構造/`. Keep `structure.json`, `animation.json`, and `project.json` there. Use the repository validator as the schema authority; fix its errors before asking for structure approval.
