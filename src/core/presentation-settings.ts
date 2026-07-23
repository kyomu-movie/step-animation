import { NORMALIZED_SIZE, VISUAL_PALETTE } from "./schema.js";

/** Shared presentation constraints applied to every diagram type. */
export const GLOBAL_PRESENTATION_SETTINGS = {
  safeArea: {
    platform: "YouTube",
    allSidesPercent: 5,
    normalizedMargin: (NORMALIZED_SIZE * 5) / 100,
  },
  title: {
    align: "center",
    minimumSurroundingMarginPercent: 3,
    normalizedClearance: (NORMALIZED_SIZE * 3) / 100,
  },
  label: {
    fontWeight: 700,
    fontSize: 30,
    letterSpacing: 2,
    lineHeight: 1.35,
    color: VISUAL_PALETTE.white,
    align: "center",
  },
  arrow: {
    color: VISUAL_PALETTE.primaryAccent,
    strokeWidth: 8,
    strokeLinecap: "butt",
    strokeLinejoin: "round",
    marker: {
      viewBox: "0 0 10 10",
      refX: 8,
      refY: 5,
      width: 4,
      height: 4,
      path: "M 0 0 L 10 5 L 0 10 z",
    },
  },
} as const;

/** Layout constants that apply only to flow diagrams. */
export const FLOW_PRESENTATION_SETTINGS = {
  arrowLength: 60,
  direction: "right",
} as const;
