# Repository instructions

This is the public `kyomu-movie/step-animation` repository.

- Keep scripts and source wording in chat. Keep generated images, extracted labels, intermediate video, and project state under ignored `export/`; never commit them.
- Use Codex native image generation and native chat image editing. Use an Adobe connector only when the user requests it. Do not add HyperFrames, InVideo, or Whimsical to the production path.
- Use the repository CLIs for project creation, image preparation, extraction, validation, rendering, verification, review preparation, and PR creation.
- Require explicit, revision-specific OKs for image, structure, video, and proposed rule. A correction invalidates dependent approvals.
- Limit a public review package to the final MP4, sanitized animation summary, and review request. The matching rule and success metadata live under `learning_rule/`.
- Treat only rules on `main` as active. `@kyomu-movie` applies a proposed rule by merging its ready-for-review PR.
- Preserve Git LFS tracking for MP4 files. Do not bypass privacy or approval checks to make a command succeed.
