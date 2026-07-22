import "@fontsource/noto-sans-jp/700.css";
import "@fontsource/noto-sans-jp/900.css";
import React from "react";
import {Composition} from "remotion";
import {VIDEO_SPEC} from "../media/constants";
import {StepAnimation} from "./StepAnimation";
import {COMPOSITION_ID} from "./config";
import type {StepAnimationProps} from "./types";

export {COMPOSITION_ID};

const emptyProps: StepAnimationProps = {
  structure: {
    version: 1,
    canvas: {width: 1920, height: 1080},
    backgroundAsset: "items/黒板.png",
    diagramType: "freeform",
    elements: [],
  },
  animation: {version: 1, completeAtMs: 10_000, holdUntilMs: 16_000, items: []},
  backgroundDataUrl: "data:image/png;base64,",
  generatedImageDataUrl: "data:image/png;base64,",
  assetDataUrls: {},
};

export const RemotionRoot: React.FC = () => (
  <Composition
    id={COMPOSITION_ID}
    component={StepAnimation}
    width={VIDEO_SPEC.width}
    height={VIDEO_SPEC.height}
    fps={VIDEO_SPEC.fps}
    durationInFrames={VIDEO_SPEC.durationInFrames}
    defaultProps={emptyProps}
  />
);
