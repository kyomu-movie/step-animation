export type CliValues = Record<string, string | string[] | boolean>;

export function parseCliArgs(args: string[]): CliValues {
  const result: CliValues = {};
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    if (!token.startsWith("--")) throw new Error(`Unexpected argument: ${token}`);
    const equals = token.indexOf("=");
    const key = token.slice(2, equals < 0 ? undefined : equals);
    if (!key) throw new Error("Empty option name");
    let value: string | boolean = true;
    if (equals >= 0) {
      value = token.slice(equals + 1);
    } else if (args[index + 1] !== undefined && !args[index + 1].startsWith("--")) {
      value = args[index + 1];
      index += 1;
    }

    const previous = result[key];
    if (previous === undefined) result[key] = value;
    else if (Array.isArray(previous)) previous.push(String(value));
    else result[key] = [String(previous), String(value)];
  }
  return result;
}

export function stringOption(values: CliValues, key: string): string | undefined {
  const value = values[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new Error(`--${key} requires one value`);
  return value;
}

export function requiredOption(values: CliValues, key: string): string {
  const value = stringOption(values, key);
  if (value === undefined || value === "") throw new Error(`Missing required option --${key}`);
  return value;
}

export function booleanOption(values: CliValues, key: string): boolean {
  const value = values[key];
  if (value === undefined) return false;
  if (value !== true) throw new Error(`--${key} does not accept a value`);
  return true;
}

export function repeatedOption(values: CliValues, key: string): string[] {
  const value = values[key];
  if (value === undefined) return [];
  if (value === true) throw new Error(`--${key} requires a value`);
  if (typeof value !== "string" && !Array.isArray(value)) {
    throw new Error(`--${key} requires a value`);
  }
  return Array.isArray(value) ? value : [value];
}
