export type TopicDetail = {
  id: string;
  name: string;
  displayName: string;
  summary: string;
  displaySummary: string;
  subtopics: string[];
};

export type SubjectEntry = {
  name: string;
  displayName: string;
  topics: string[];
  details: TopicDetail[];
  isPrivate: boolean;
};

const toTopic = (t: any): string =>
  typeof t === "string"
    ? t
    : t?.name ?? t?.topic_name ?? t?.title ?? t?.topic ?? "";

const toTopicDisplay = (t: any, canonical: string): string =>
  typeof t === "object" && t?.display_name ? String(t.display_name) : canonical;

const toDetails = (arr: any): TopicDetail[] =>
  (Array.isArray(arr) ? arr : [])
    .map((t: any, i: number) => {
      const name = toTopic(t);
      const summary =
        (typeof t === "object" && (t?.summary ?? t?.description)) || "";
      const displaySummary =
        (typeof t === "object" && t?.display_summary) || summary;
      return {
        id: (typeof t === "object" && (t?.topic_id ?? t?.id)) || `top_${i + 1}`,
        name,
        displayName: toTopicDisplay(t, name),
        summary,
        displaySummary,
        subtopics:
          typeof t === "object" && Array.isArray(t?.subtopics)
            ? t.subtopics.map(String)
            : [],
      };
    })
    .filter((d: TopicDetail) => d.name);

const makeEntry = (
  name: string,
  displayName: string,
  rawTopics: any,
  isPrivate = false
): SubjectEntry => {
  const details = toDetails(rawTopics);
  return {
    name,
    displayName: displayName || name,
    details,
    topics: details.map((d) => d.name),
    isPrivate,
  };
};

export function normalizeSubjects(raw: any): SubjectEntry[] {
  const list = Array.isArray(raw) ? raw : raw?.subjects ?? raw;

  if (Array.isArray(list)) {
    return list
      .map((s: any) => {
        const name =
          typeof s === "string" ? s : s?.name ?? s?.subject ?? s?.title ?? "";
        const displayName =
          typeof s === "object" && s?.display_name ? String(s.display_name) : name;
        const isPrivate =
          typeof s === "object" ? Boolean(s?.is_private ?? s?.private) : false;
        return makeEntry(name, displayName, s?.topics, isPrivate);
      })
      .filter((s) => s.name);
  }
  if (list && typeof list === "object") {
    return Object.entries(list).map(([name, topics]) =>
      makeEntry(name, name, topics)
    );
  }
  return [];
}
