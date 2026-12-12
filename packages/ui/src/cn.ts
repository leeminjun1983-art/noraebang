export type ClassValue = string | false | null | undefined | 0 | ClassValue[];

/** Join class names, skipping falsy values. */
export function cn(...values: ClassValue[]): string {
  const out: string[] = [];
  const walk = (value: ClassValue) => {
    if (!value) return;
    if (Array.isArray(value)) value.forEach(walk);
    else out.push(value);
  };
  values.forEach(walk);
  return out.join(' ');
}
