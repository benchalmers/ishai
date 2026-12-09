const splitPath = (dotPath: string): readonly string[] =>
  dotPath
    .split(".")
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const getConfigValue = (
  target: unknown,
  dotPath: string,
): unknown => {
  const segments = splitPath(dotPath);
  return segments.reduce<unknown>(
    (current, key) => (isRecord(current) ? current[key] : undefined),
    target,
  );
};

const setAtSegments = (
  target: unknown,
  segments: readonly string[],
  value: unknown,
): unknown => {
  if (segments.length === 0) return value;
  const [head, ...rest] = segments;
  if (!head) return target;

  const base = isRecord(target) ? target : {};
  return {
    ...base,
    [head]: rest.length === 0 ? value : setAtSegments(base[head], rest, value),
  };
};

export const setConfigValue = <T>(
  target: T,
  dotPath: string,
  value: unknown,
): T => {
  const segments = splitPath(dotPath);
  if (segments.length === 0) return target;
  return setAtSegments(target, segments, value) as T;
};

const unsetAtSegments = (
  target: unknown,
  segments: readonly string[],
): unknown => {
  if (!isRecord(target) || segments.length === 0) return target;
  const [head, ...rest] = segments;
  if (!head || !(head in target)) return target;

  if (rest.length === 0) {
    const entries = Object.entries(target).filter(([k]) => k !== head);
    return Object.fromEntries(entries);
  }

  return {
    ...target,
    [head]: unsetAtSegments(target[head], rest),
  };
};

export const unsetConfigValue = <T>(target: T, dotPath: string): T => {
  const segments = splitPath(dotPath);
  if (segments.length === 0) return target;
  return unsetAtSegments(target, segments) as T;
};
