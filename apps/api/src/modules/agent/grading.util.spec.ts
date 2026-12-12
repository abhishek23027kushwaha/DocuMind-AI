import { routeAfterGrading, parseGrade } from './grading.util.js';

describe('routeAfterGrading', () => {
  it('generates an answer when the grader accepted the chunks as relevant or partial', () => {
    expect(routeAfterGrading({ grade: 'relevant', retryCount: 0, maxRetries: 1 })).toBe('generate');
    expect(routeAfterGrading({ grade: 'relevant', retryCount: 1, maxRetries: 1 })).toBe('generate');
    expect(routeAfterGrading({ grade: 'partial', retryCount: 0, maxRetries: 1 })).toBe('generate');
  });

  it('rewrites while retries remain', () => {
    expect(routeAfterGrading({ grade: 'irrelevant', retryCount: 0, maxRetries: 1 })).toBe('rewrite');
  });

  it('falls back once retries are exhausted', () => {
    expect(routeAfterGrading({ grade: 'irrelevant', retryCount: 1, maxRetries: 1 })).toBe('fallback');
    expect(routeAfterGrading({ grade: 'irrelevant', retryCount: 2, maxRetries: 1 })).toBe('fallback');
  });

  it('falls back immediately when retries are disabled', () => {
    expect(routeAfterGrading({ grade: 'irrelevant', retryCount: 0, maxRetries: 0 })).toBe('fallback');
  });
});

describe('parseGrade', () => {
  it('reads the verdict line', () => {
    expect(parseGrade('GRADE: relevant\nREASON: the chunk gives the SLA figure')).toBe('relevant');
    expect(parseGrade('GRADE: partial\nREASON: PDF covers SPIRE but not MongoDB')).toBe('partial');
    expect(parseGrade('GRADE: irrelevant\nREASON: no refund policy')).toBe('irrelevant');
  });

  it('is case and spacing tolerant', () => {
    expect(parseGrade('grade :  RELEVANT')).toBe('relevant');
    expect(parseGrade('Some preamble\nGRADE:Irrelevant\nREASON: off topic')).toBe('irrelevant');
  });

  it('fails closed when the verdict is missing or malformed', () => {
    expect(parseGrade('I think this is probably fine.')).toBe('irrelevant');
    expect(parseGrade('')).toBe('irrelevant');
    expect(parseGrade('GRADE: maybe')).toBe('irrelevant');
  });
});
