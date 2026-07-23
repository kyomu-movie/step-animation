# Visual style defaults

- Build the normal foreground from white `#f9f9f9` and chalk red `#CF6767`. Treat chalk red as the primary accent.
- Use chalk blue `#68a9cf` only as a secondary accent for a useful second distinction.
- Omit chalk yellow `#FFCE1F` by default. Use it only for an exceptional third distinction or critical highlight that white, red, and blue cannot communicate clearly.
- Use black `#030303` only as a utility color for contrast, cutouts, or outlines.
- Render every person and group as a simple flat pictogram; never use a photo, portrait, face, realistic anatomy, anime character, or 3D character.
- Use no arrows in comparison or parallel layouts. Use directional arrows in flows and evenly curved circular arrows in cycles. In steps or freeform layouts, use an arrow only when the script explicitly requests a directional relationship.
- Render main text with Noto Sans JP Black (900) and supporting text with Noto Sans JP Bold (700).
- Create and validate `image-plan.json` before image generation. Reserve one non-overlapping title area, render title tracking at about 8% of font size and supporting tracking at about 4%, and reject text that cannot fit its JSON box with padding.
- Fade each icon and its corresponding label or supporting text simultaneously by assigning them one shared `syncGroup` with identical order, start time, and duration. Keep independent titles and headings separate.
