export type RetrievalGrade = 'relevant' | 'partial' | 'irrelevant';

export type GradeRoute = 'generate' | 'rewrite' | 'fallback';

export interface GradingDecision {
  grade: RetrievalGrade;
  retryCount: number;
  maxRetries: number;
}

/**
 * Cosine similarity alone cannot separate a terse but answerable question from
 * an off-topic one: measured on the sample corpus, an answerable question scored
 * 0.574 while an out-of-corpus question scored 0.585. The similarity threshold is
 * therefore only a hint for the LLM grader; this router relies on its verdict.
 */
export function routeAfterGrading({ grade, retryCount, maxRetries }: GradingDecision): GradeRoute {
  if (grade === 'relevant' || grade === 'partial') return 'generate';
  if (retryCount < maxRetries) return 'rewrite';
  return 'fallback';
}

/**
 * Reads the `GRADE:` line from the grader response. Anything unparseable is
 * treated as irrelevant so a malformed judge never produces an ungrounded PDF answer.
 */
export function parseGrade(raw: string): RetrievalGrade {
  const match = raw.match(/GRADE\s*:\s*(relevant|partial|irrelevant)/i);
  const verdict = match?.[1]?.toLowerCase();
  if (verdict === 'relevant' || verdict === 'partial') {
    return verdict;
  }
  return 'irrelevant';
}
