export const sentences = (s: string): string[] => s.split(/(?<=[.!?])["”')]*\s+|\n+/).filter((x) => /\w/.test(x));

const STOP = new Set('a an and are as at be by for from if in into is it its of on or so than that the then there these they this to was were will with'.split(' '));
/** Lower-case words without endings, so "days" and "day" are the same. */
export const words = (s: string): string[] => (s.toLowerCase().replace(/['’]s\b/g, '').match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !STOP.has(w)).map(stem);
export function stem(w: string): string {
  if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}
