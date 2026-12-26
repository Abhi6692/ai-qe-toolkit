import type { Failure } from './junit.js';

export interface Frame { file: string; line: number; test: boolean }

const TEST_PATH = /(^|\/)(tests?|__tests__|specs?|e2e|cypress|androidTest)\/|[._-](test|spec|cy|e2e)\.[cm]?[jt]sx?$|(^|\/)(test_[^/]*|[^/]*_test|conftest)\.py$|(^|\/)([A-Z]\w*(Tests?|IT|TestCase|Spec|Steps)|Test[A-Z]\w*)\.(java|kt|groovy|scala|cs)$|_(test|spec)\.(rb|go)$/;
export const isTestPath = (p: string): boolean => TEST_PATH.test(p);

const VENDOR = /node_modules\/|site-packages\/|dist-packages\/|\/(venv|\.venv)\/|lib\/python\d|^node:|^internal\/|\/pytest\b|<frozen|^<|^\(?native/;
const JAVA_VENDOR = /^(java|javax|jdk|sun|com\.sun|org\.junit|junit|org\.testng|org\.gradle|org\.apache\.maven|org\.hamcrest|org\.assertj|org\.mockito|kotlin|groovy|org\.openqa|io\.restassured|org\.springframework)\b/;

/** Stack frames in the project's own code, innermost first. Library frames are left out. */
export function frames(f: Failure): Frame[] {
  const out: Frame[] = [];
  const add = (file: string, line: string): void => {
    const path = file.replace(/\\/g, '/').replace(/^file:\/\//, '').replace(/^webpack:\/\/\/?(\.\/)?/, '').split('?')[0]!;
    if (!VENDOR.test(path)) out.push({ file: path, line: Number(line), test: isTestPath(path) });
  };
  let python = false;
  for (const raw of f.body.split('\n')) {
    const l = raw.trim();
    let m: RegExpMatchArray | null;
    if ((m = l.match(/^at ([\w.$/<>]+)\(([\w$]+\.(?:java|kt|groovy|scala)):(\d+)\)/))) {
      const cls = m[1]!.replace(/^.*\//, '');
      if (JAVA_VENDOR.test(cls)) continue;
      // Turn com.acme.Foo.bar(Foo.java:12) into com/acme/Foo.java so it can be matched to a file.
      add(`${cls.split('.').slice(0, -2).join('/')}/${m[2]}`, m[3]!);
    } else if ((m = l.match(/^at (?:.*? \()?((?:file:\/\/|[A-Za-z]:)?[^():\s][^():]*?):(\d+):\d+\)?$/)) || (m = l.match(/^❯ (?:.*? )?([^\s:]+\.[cm]?[jt]sx?):(\d+):\d+$/))) add(m[1]!, m[2]!);
    else if ((m = l.match(/^File "([^"]+)", line (\d+)/)) || (m = raw.match(/^([^\s:][^:\s]*\.py):(\d+): /))) { python = true; add(m[1]!, m[2]!); }
  }
  // Python prints the innermost call last.
  return python ? out.reverse() : out;
}
