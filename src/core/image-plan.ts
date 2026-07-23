import {
  measureBundledTextLayer,
  normalizedBoxToPixels,
} from "./layers.js";
import {
  parseImagePlan,
  SchemaError,
  type AnimationDocument,
  type DiagramElement,
  type ImagePlanDocument,
  type NormalizedBox,
  type StructureDocument,
} from "./schema.js";
import {
  validateProjectDocuments,
  type ValidationIssue,
  type ValidationReport,
} from "./validate.js";
import { GLOBAL_PRESENTATION_SETTINGS } from "./presentation-settings.js";

const MIN_ELEMENT_GAP = 12;
const TITLE_MAX_BOTTOM = 240;

export async function validateImagePlanDocument(
  value: unknown,
): Promise<ValidationReport> {
  let plan: ImagePlanDocument;
  try {
    plan = parseImagePlan(value);
  } catch (error) {
    const messages =
      error instanceof SchemaError
        ? error.issues
        : [error instanceof Error ? error.message : String(error)];
    const issues = messages.map((message): ValidationIssue => ({
      code: "plan.schema",
      path: "image-plan",
      message,
    }));
    return {
      ok: false,
      issues,
      summary: { elements: 0, animations: 0, completeAtMs: 0, holdUntilMs: 0 },
    };
  }

  const base = await validateProjectDocuments(plan.structure, plan.animation);
  const issues = [...base.issues];
  await validatePlanLayout(plan, issues);
  return { ...base, ok: issues.length === 0, issues };
}

export function projectDocumentsFromImagePlan(plan: ImagePlanDocument): {
  structure: StructureDocument;
  animation: AnimationDocument;
} {
  return {
    structure: {
      ...plan.structure,
      elements: plan.structure.elements.map(({ asset: _asset, ...element }) => element),
    },
    animation: structuredClone(plan.animation),
  };
}

async function validatePlanLayout(
  plan: ImagePlanDocument,
  issues: ValidationIssue[],
): Promise<void> {
  const elements = plan.structure.elements;
  for (const element of elements) {
    if (element.asset !== undefined) {
      issues.push({
        code: "plan.asset-forbidden",
        path: `structure.elements.${element.id}.asset`,
        message: "image-plan elements must not contain extracted layer assets",
      });
    }
    if (!insideSafeArea(element.box)) {
      issues.push({
        code: "plan.safe-area",
        path: `structure.elements.${element.id}.box`,
        message: `element must stay at least ${GLOBAL_PRESENTATION_SETTINGS.safeArea.normalizedMargin} normalized units inside the canvas`,
      });
    }
  }

  const textElements = elements.filter((element) => element.kind === "text");
  const titles = textElements.filter((element) => element.textRole === "title");
  if (titles.length !== 1) {
    issues.push({
      code: "plan.title-count",
      path: "structure.elements",
      message: "image-plan must contain exactly one text element with textRole=title",
    });
  }
  for (const text of textElements) {
    if (!text.textRole) {
      issues.push({
        code: "plan.text-role",
        path: `structure.elements.${text.id}.textRole`,
        message: "every planned text element requires title, label, or supporting textRole",
      });
    }
    if (text.textRole === "title" && text.textStyle?.fontWeight !== 900) {
      issues.push({
        code: "plan.title-font",
        path: `structure.elements.${text.id}.textStyle.fontWeight`,
        message: "the title must use Noto Sans JP Black (900)",
      });
    }
    await validateTextFit(text, plan.structure, issues);
  }

  const title = titles[0];
  if (title && title.box.y + title.box.height > TITLE_MAX_BOTTOM) {
    issues.push({
      code: "plan.title-zone",
      path: `structure.elements.${title.id}.box`,
      message: `title must finish within the top ${TITLE_MAX_BOTTOM} normalized units`,
    });
  }

  if (title) {
    const titleClearance = GLOBAL_PRESENTATION_SETTINGS.title.normalizedClearance;
    const nearby = elements.filter((element) => element.id !== title.id && element.kind !== "arrow");
    for (const element of nearby) {
      if (boxesTooClose(title.box, element.box, titleClearance)) {
        issues.push({
          code: "plan.title-margin",
          path: `structure.elements.${title.id}.box`,
          message: `title requires ${titleClearance} normalized units of surrounding margin`,
        });
        break;
      }
    }
  }

  const visible = elements.filter((element) => element.kind !== "arrow");
  for (let leftIndex = 0; leftIndex < visible.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < visible.length; rightIndex += 1) {
      const left = visible[leftIndex];
      const right = visible[rightIndex];
      if (left.syncGroup && left.syncGroup === right.syncGroup) continue;
      if (boxesTooClose(left.box, right.box, MIN_ELEMENT_GAP)) {
        issues.push({
          code: "plan.element-spacing",
          path: `structure.elements.${left.id}.box`,
          message: `${left.id} and ${right.id} overlap or have less than the minimum gap`,
        });
      }
    }
  }

  validateSyncGroups(plan, issues);
}

async function validateTextFit(
  element: DiagramElement,
  structure: StructureDocument,
  issues: ValidationIssue[],
): Promise<void> {
  try {
    const measurement = await measureBundledTextLayer(element);
    const pixels = normalizedBoxToPixels(element.box, structure.canvas);
    if (measurement.width > pixels.width - 48 || measurement.height > pixels.height - 24) {
      issues.push({
        code: "plan.text-fit",
        path: `structure.elements.${element.id}.box`,
        message: `text needs ${Math.ceil(measurement.width)}x${measurement.height}px inside a ${pixels.width}x${pixels.height}px box with padding`,
      });
    }
  } catch (error) {
    issues.push({
      code: "plan.text-measure",
      path: `structure.elements.${element.id}.label`,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

function validateSyncGroups(plan: ImagePlanDocument, issues: ValidationIssue[]): void {
  const groups = new Map<string, DiagramElement[]>();
  for (const element of plan.structure.elements) {
    if (element.kind === "icon" && !element.syncGroup) {
      issues.push({
        code: "plan.icon-sync-group",
        path: `structure.elements.${element.id}.syncGroup`,
        message: "every planned icon requires a syncGroup with its corresponding text",
      });
    }
    if (!element.syncGroup) continue;
    const members = groups.get(element.syncGroup) ?? [];
    members.push(element);
    groups.set(element.syncGroup, members);
  }

  const animationByElement = new Map(
    plan.animation.items.map((item) => [item.elementId, item]),
  );
  for (const [syncGroup, members] of groups) {
    const icons = members.filter((element) => element.kind === "icon");
    const texts = members.filter((element) => element.kind === "text");
    if (icons.length !== 1 || texts.length < 1 || texts.some((text) => text.textRole === "title")) {
      issues.push({
        code: "plan.sync-group-members",
        path: `structure.syncGroup.${syncGroup}`,
        message: "syncGroup must contain exactly one icon and at least one non-title text element",
      });
    }
    for (const element of members) {
      const animation = animationByElement.get(element.id);
      if (animation?.syncGroup !== syncGroup) {
        issues.push({
          code: "plan.sync-group-animation",
          path: `animation.items.${element.id}.syncGroup`,
          message: "planned icon and text syncGroup must be copied to animation.json",
        });
      }
    }
  }
}

function insideSafeArea(box: NormalizedBox): boolean {
  const safeMargin = GLOBAL_PRESENTATION_SETTINGS.safeArea.normalizedMargin;
  return (
    box.x >= safeMargin &&
    box.y >= safeMargin &&
    box.x + box.width <= 1_000 - safeMargin &&
    box.y + box.height <= 1_000 - safeMargin
  );
}

function boxesTooClose(left: NormalizedBox, right: NormalizedBox, gap: number): boolean {
  return (
    left.x < right.x + right.width + gap &&
    left.x + left.width + gap > right.x &&
    left.y < right.y + right.height + gap &&
    left.y + left.height + gap > right.y
  );
}
