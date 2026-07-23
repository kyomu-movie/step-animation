import React from "react";
import {AbsoluteFill, Img, interpolate, useCurrentFrame} from "remotion";
import {GLOBAL_PRESENTATION_SETTINGS} from "../core/presentation-settings";
import {VIDEO_SPEC} from "../media/constants";
import {relationCommandsToPath} from "./relation-path";
import type {AnimationItem, StepAnimationProps, StructureElement} from "./types";

const normalizedStyle = (element: StructureElement): React.CSSProperties => {
  const left = Math.floor((element.box.x / 1000) * VIDEO_SPEC.width);
  const top = Math.floor((element.box.y / 1000) * VIDEO_SPEC.height);
  const right = Math.ceil(
    ((element.box.x + element.box.width) / 1000) * VIDEO_SPEC.width,
  );
  const bottom = Math.ceil(
    ((element.box.y + element.box.height) / 1000) * VIDEO_SPEC.height,
  );
  return {
    position: "absolute",
    left,
    top,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  };
};

export const animationProgress = (timeMs: number, item?: AnimationItem): number => {
  if (!item) return 1;
  if (item.durationMs === 0) return timeMs >= item.delayMs ? 1 : 0;
  return interpolate(
    timeMs,
    [item.delayMs, item.delayMs + item.durationMs],
    [0, 1],
    {extrapolateLeft: "clamp", extrapolateRight: "clamp"},
  );
};

const TextElement: React.FC<{
  element: StructureElement;
  opacity: number;
  assetDataUrls: Record<string, string>;
}> = ({
  element,
  opacity,
  assetDataUrls,
}) => {
  const asset = element.asset ? assetDataUrls[element.asset] : undefined;
  if (asset) {
    return (
      <Img
        src={asset}
        alt={element.label}
        style={{...normalizedStyle(element), opacity, objectFit: "contain"}}
      />
    );
  }
  const fallbackSize = Math.max(30, Math.min(76, (element.box.height / 1000) * 720));
  const textStyle = element.textStyle;
  const justifyContent =
    textStyle?.align === "left"
      ? "flex-start"
      : textStyle?.align === "right"
        ? "flex-end"
        : "center";
  return (
    <div
      style={{
        ...normalizedStyle(element),
        opacity,
        color: textStyle?.color ?? "#f9f9f9",
        fontFamily: '"Noto Sans JP", sans-serif',
        fontWeight: textStyle?.fontWeight ?? 700,
        fontSize: textStyle?.fontSize ?? fallbackSize,
        letterSpacing:
          textStyle?.letterSpacing ??
          Math.ceil((textStyle?.fontSize ?? fallbackSize) * (element.textRole === "title" ? 0.08 : 0.04)),
        lineHeight: textStyle?.lineHeight ?? 1.35,
        display: "flex",
        alignItems: "center",
        justifyContent,
        textAlign: textStyle?.align ?? "center",
        whiteSpace: "pre-wrap",
        overflow: "hidden",
        textShadow: "0 1px 1px rgba(255,255,255,.2), 0 2px 4px rgba(0,0,0,.45)",
      }}
    >
      {element.label}
    </div>
  );
};

const IconElement: React.FC<{
  element: StructureElement;
  opacity: number;
  assetDataUrls: Record<string, string>;
}> = ({element, opacity, assetDataUrls}) => {
  const src = element.asset ? assetDataUrls[element.asset] : undefined;
  if (!src) {
    return <TextElement element={element} opacity={opacity} assetDataUrls={assetDataUrls} />;
  }
  return (
    <Img
      src={src}
      alt={element.label}
      style={{...normalizedStyle(element), opacity, objectFit: "contain"}}
    />
  );
};

const ArrowElement: React.FC<{element: StructureElement; progress: number}> = ({
  element,
  progress,
}) => {
  if (!element.relationPath) return null;
  const style = GLOBAL_PRESENTATION_SETTINGS.arrow;
  const marker = style.marker;
  const markerId = `arrowhead-${element.id}`;
  const markerOpacity = Math.max(0, Math.min(1, (progress - 0.95) / 0.05));
  return (
    <svg
      width={VIDEO_SPEC.width}
      height={VIDEO_SPEC.height}
      viewBox={`0 0 ${VIDEO_SPEC.width} ${VIDEO_SPEC.height}`}
      style={{position: "absolute", inset: 0, overflow: "visible"}}
      aria-label={element.label}
    >
      <defs>
        <marker
          id={markerId}
          viewBox={marker.viewBox}
          refX={marker.refX}
          refY={marker.refY}
          markerWidth={marker.width}
          markerHeight={marker.height}
          orient="auto-start-reverse"
        >
          <path
            d={marker.path}
            fill={style.color}
            opacity={markerOpacity}
          />
        </marker>
      </defs>
      <path
        d={relationCommandsToPath(
          element.relationPath.commands,
          VIDEO_SPEC.width,
          VIDEO_SPEC.height,
        )}
        fill="none"
        stroke={style.color}
        strokeWidth={style.strokeWidth}
        strokeLinecap={style.strokeLinecap}
        strokeLinejoin={style.strokeLinejoin}
        pathLength={1}
        strokeDasharray={1}
        strokeDashoffset={1 - progress}
        markerEnd={`url(#${markerId})`}
      />
    </svg>
  );
};

export const StepAnimation: React.FC<StepAnimationProps> = (props) => {
  const frame = useCurrentFrame();
  if (frame >= VIDEO_SPEC.completedFrame) {
    return (
      <AbsoluteFill style={{backgroundColor: "#07130e"}}>
        <Img
          src={props.generatedImageDataUrl}
          alt="完成図"
          style={{width: VIDEO_SPEC.width, height: VIDEO_SPEC.height, objectFit: "fill"}}
        />
      </AbsoluteFill>
    );
  }

  const timeMs = (frame / VIDEO_SPEC.fps) * 1000;
  const timing = new Map(props.animation.items.map((item) => [item.elementId, item]));
  return (
    <AbsoluteFill style={{backgroundColor: "#07130e", overflow: "hidden"}}>
      <Img
        src={props.backgroundDataUrl}
        alt="黒板"
        style={{width: VIDEO_SPEC.width, height: VIDEO_SPEC.height, objectFit: "fill"}}
      />
      {props.structure.elements.map((element) => {
        const item = timing.get(element.id);
        const progress = animationProgress(timeMs, item);
        if (element.kind === "arrow") {
          return <ArrowElement key={element.id} element={element} progress={progress} />;
        }
        if (element.kind === "icon") {
          return (
            <IconElement
              key={element.id}
              element={element}
              opacity={progress}
              assetDataUrls={props.assetDataUrls}
            />
          );
        }
        return (
          <TextElement
            key={element.id}
            element={element}
            opacity={progress}
            assetDataUrls={props.assetDataUrls}
          />
        );
      })}
    </AbsoluteFill>
  );
};
