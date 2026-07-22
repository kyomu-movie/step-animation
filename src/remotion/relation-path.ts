import type {RelationCommand} from "./types";

const point = (x: number, y: number, width: number, height: number): string =>
  `${(x / 1000) * width} ${(y / 1000) * height}`;

export const relationCommandsToPath = (
  commands: readonly RelationCommand[],
  width: number,
  height: number,
): string =>
  commands
    .map((command) => {
      if (command.type === "M" || command.type === "L") {
        return `${command.type}${point(command.x, command.y, width, height)}`;
      }
      if (command.type === "Q") {
        return `Q${point(command.cx, command.cy, width, height)} ${point(
          command.x,
          command.y,
          width,
          height,
        )}`;
      }
      if (command.type === "C") {
        return `C${point(command.c1x, command.c1y, width, height)} ${point(
          command.c2x,
          command.c2y,
          width,
          height,
        )} ${point(command.x, command.y, width, height)}`;
      }
      throw new Error("Unsupported relation path command");
    })
    .join(" ");
