export const DEFAULT_TOC_RULES = {
  schema: 1,
  version: "1.0.0",
  earlyTocPages: 6,
  minimumTocQuestions: 3,
  minimumTableRows: 5,
  questionLayouts: ["grouped-audit", "audit", "officer", "dotted"],
  tocTitleAliases: [],
  tableTitleAliases: [],
  questionBodyAliases: [],
  answerBodyAliases: [],
};

const rulesBase = "https://meet.enylyn.stream/toc-rules/";
const versionPattern = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;

export function validateTocRules(data) {
  if (!data || data.schema !== 1 || !versionPattern.test(data.version || "")) {
    throw new Error("호환되는 목차 규칙 파일이 아닙니다.");
  }
  const number = (name, max) => {
    const value = data[name];
    if (!Number.isSafeInteger(value) || value < 1 || value > max) throw new Error("규칙 범위 오류: " + name);
    return value;
  };
  const aliases = name => {
    const value = data[name];
    if (!Array.isArray(value) || value.length > 12 ||
        value.some(item => typeof item !== "string" || !/^[\p{L}\p{N}][\p{L}\p{N} ()·・-]{0,39}$/u.test(item))) {
      throw new Error("규칙 별칭 오류: " + name);
    }
    return [...new Set(value.map(item => item.trim()))];
  };
  const layouts = data.questionLayouts;
  if (!Array.isArray(layouts) || layouts.length > DEFAULT_TOC_RULES.questionLayouts.length ||
      new Set(layouts).size !== layouts.length || layouts.some(value => !DEFAULT_TOC_RULES.questionLayouts.includes(value))) {
    throw new Error("목차 양식 순서가 올바르지 않습니다.");
  }
  return {
    schema: 1, version: data.version,
    earlyTocPages: number("earlyTocPages", 40),
    minimumTocQuestions: number("minimumTocQuestions", 30),
    minimumTableRows: number("minimumTableRows", 50),
    questionLayouts: [...layouts],
    tocTitleAliases: aliases("tocTitleAliases"), tableTitleAliases: aliases("tableTitleAliases"),
    questionBodyAliases: aliases("questionBodyAliases"), answerBodyAliases: aliases("answerBodyAliases"),
  };
}

function cachedRules(key, value) {
  try {
    if (value) localStorage.setItem(key, JSON.stringify(value));
    else return validateTocRules(JSON.parse(localStorage.getItem(key)));
  } catch {
    return null;
  }
}

export async function loadTocRules({version} = {}) {
  if (version && !versionPattern.test(version)) throw new Error("목차 규칙 버전 형식이 올바르지 않습니다.");
  const key = "council.tocRules." + (version || "current");
  const cached = cachedRules(key);
  if (version && cached?.version === version) return {rules: cached, source: "cache"};
  try {
    const name = version ? "releases/" + version + ".json" : "current.json";
    const response = await fetch(rulesBase + name, {cache: version ? "default" : "no-store",
      credentials: "omit", signal: AbortSignal.timeout(2500)});
    if (!response.ok) throw new Error("규칙 서버 응답 오류");
    const text = await response.text();
    if (text.length > 12000) throw new Error("규칙 파일 크기 오류");
    const rules = validateTocRules(JSON.parse(text));
    if (version && rules.version !== version) throw new Error("요청한 규칙 버전이 아닙니다.");
    cachedRules(key, rules);
    cachedRules("council.tocRules." + rules.version, rules);
    return {rules, source: "published"};
  } catch {
    if (!version && cached) return {rules: cached, source: "cache"};
    if (!version || version === DEFAULT_TOC_RULES.version) return {rules: DEFAULT_TOC_RULES, source: "bundled"};
    throw new Error("회의에 적용된 목차 규칙 " + version + "을 불러오지 못했습니다.");
  }
}
