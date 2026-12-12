import 'reflect-metadata';
import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { RagService } from '../src/modules/rag/rag.service.js';
import { EmbeddingService } from '../src/modules/rag/embedding/embedding.service.js';
import { AgentService } from '../src/modules/agent/agent.service.js';

type Expectation = 'answer' | 'abstain';

interface EvalCase {
  question: string;
  expectation: Expectation;
  // Each group is an "any of these alternatives" check; all groups must match.
  mustInclude?: string[][];
}

interface AgentResult {
  response: unknown;
  context?: string;
  trace?: Array<{ node: string; attempt?: number; similarity?: number; detail?: string }>;
}

const REFUSAL_MARKERS = [
  'could not find sufficient verified context',
  "couldn't find sufficient verified context",
  'i could not find',
  'not enough information',
  'no specific document context',
  'does not contain',
  "doesn't contain",
  'je ne peux pas répondre',
];

// Answers verified against sample_documents.md.
const CASES: EvalCase[] = [
  {
    question: 'What is the monthly uptime SLA target for the SaaS platform?',
    expectation: 'answer',
    mustInclude: [['99.95']],
  },
  {
    question: 'How much is the one-time home office setup stipend for remote employees?',
    expectation: 'answer',
    mustInclude: [['1,200', '1200']],
  },
  {
    question: 'Within how long must the blameless post-mortem RCA be published after a P1 incident is resolved?',
    expectation: 'answer',
    mustInclude: [['48 hour', '48 h', '48-hour', 'two days', '2 days']],
  },
  {
    question: 'What is the maximum lifetime of the short-lived SVID X.509 certificates issued by SPIFFE/SPIRE?',
    expectation: 'answer',
    mustInclude: [['12 hour', '12 h', '12-hour']],
  },
  {
    question: 'How long is LangSmith telemetry retained for compliance audits?',
    expectation: 'answer',
    mustInclude: [['90 day', '90-day', 'ninety day']],
  },
  {
    question: 'What is the company refund policy for annual SaaS subscriptions?',
    expectation: 'abstain',
  },
  {
    question: 'How many employees work in the Paris office?',
    expectation: 'abstain',
  },
  {
    question: 'What is the base salary of the CEO?',
    expectation: 'abstain',
  },
  {
    question: 'Which health insurance provider covers dental care for employees?',
    expectation: 'abstain',
  },
  {
    question: 'What are the features planned for the mobile app in 2027?',
    expectation: 'abstain',
  },
];

function normalize(text: string): string {
  return text.toLowerCase().replace(/[\u2018\u2019]/g, "'");
}

function checkKeywords(response: string, groups: string[][]): boolean {
  const text = normalize(response);
  return groups.every((group) => group.some((alternative) => text.includes(normalize(alternative))));
}

function abstained(result: AgentResult): boolean {
  if (result.trace?.some((step) => step.node === 'fallback')) return true;
  const text = normalize(String(result.response ?? ''));
  return REFUSAL_MARKERS.some((marker) => text.includes(normalize(marker)));
}

function pad(value: string, width: number): string {
  return value.length > width ? `${value.slice(0, width - 1)}…` : value.padEnd(width);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Free-tier quotas are per minute; honour the retry delay the API asks for instead of failing the case.
async function runWithRetry(run: () => Promise<AgentResult>, attempts = 3): Promise<AgentResult> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const isQuota = message.includes('429') || message.includes('quota');
      if (!isQuota || attempt === attempts) throw error;
      const retrySeconds = Number(message.match(/retry in (\d+(?:\.\d+)?)s/i)?.[1] ?? 15);
      console.log(`   quota hit, retrying in ${Math.ceil(retrySeconds)}s...`);
      await sleep(Math.ceil(retrySeconds) * 1000);
    }
  }
}

function hasQuotaIssue(result: AgentResult): boolean {
  const text = `${(result.trace ?? []).map((step) => JSON.stringify(step)).join(' ')} ${String(result.response ?? '')}`;
  return /429|quota|rate limit/i.test(text);
}

async function main() {
  const threshold = Number(process.env.RAG_RELEVANCE_THRESHOLD ?? 0.6);
  // Gemini free tier allows 15 requests/minute per model, and a case can make up
  // to 5 LLM calls, so space cases generously.
  const pacingMs = Number(process.env.EVAL_PACING_MS ?? '15000');
  const verbose = process.argv.includes('--verbose');

  const config = new ConfigService();
  const prisma = new PrismaService();
  const rag = new RagService(prisma, new EmbeddingService(config));
  const agent = new AgentService(config, rag);

  const seedEmail = process.env.SEED_USER_EMAIL?.trim().toLowerCase() || 'demo@enterprise-rag.local';

  await prisma.$connect();
  const evalUser = await prisma.user.findUnique({ where: { email: seedEmail }, select: { id: true } });
  if (!evalUser) {
    throw new Error(`No user found for ${seedEmail}. Run "npm run seed -w api" first.`);
  }
  console.log(`\nAgent evaluation — ${CASES.length} cases, relevance threshold ${threshold}\n`);

  const rows: Array<{ index: number; name: string; kind: string; sim: string; verdict: string; note: string }> = [];
  let failures = 0;

  try {
    for (const [index, testCase] of CASES.entries()) {
      if (index > 0 && pacingMs > 0) await sleep(pacingMs);
      const docs = await rag.hybridSearch({ query: testCase.question, limit: 3 }, evalUser.id);
      const topSimilarity = docs[0]?.similarity ?? 0;
      const thresholdSatisfied = topSimilarity >= threshold;

      let result: AgentResult | undefined;
      let actual: 'answer' | 'abstain';
      let passed: boolean;
      let note = '';

      try {
        result = await runWithRetry(
          () => agent.runAgent(testCase.question, evalUser.id) as Promise<AgentResult>,
        );
        if (hasQuotaIssue(result)) {
          // The generation node degrades instead of throwing on LLM errors, so a
          // quota error can survive as a normal-looking answer. Retry the case.
          console.log(`   quota shown in trace for case ${index + 1}, retrying in 60s...`);
          await sleep(60000);
          result = await runWithRetry(
            () => agent.runAgent(testCase.question, evalUser.id) as Promise<AgentResult>,
          );
        }
        actual = abstained(result) ? 'abstain' : 'answer';
        passed =
          testCase.expectation === 'answer'
            ? checkKeywords(String(result.response ?? ''), testCase.mustInclude ?? [])
            : actual === 'abstain';
        // Never let a quota error pass as a correct answer or refusal.
        if (hasQuotaIssue(result)) {
          passed = false;
          note = 'LLM quota error';
        }
        if (!passed && testCase.expectation === 'answer' && !thresholdSatisfied && !note) {
          note = 'weak retrieval, no gate';
        }
      } catch (error) {
        passed = false;
        note = error instanceof Error ? error.message.split('\n')[0] : String(error);
      }

      if (!passed) failures += 1;

      if (verbose && result?.trace) {
        console.log(`\n[${index + 1}] ${testCase.question}`);
        for (const step of result.trace) {
          console.log(
            `   -> ${String(step.node).padEnd(8)} attempt ${step.attempt ?? 0}  ${typeof step.similarity === 'number' ? `sim ${step.similarity.toFixed(3)}  ` : ''}${step.detail ?? ''}`,
          );
        }
      }

      rows.push({
        index: index + 1,
        name: testCase.question,
        kind: testCase.expectation === 'answer' ? 'in-corpus' : 'out-of-corpus',
        sim: topSimilarity.toFixed(3),
        verdict: passed ? 'PASS' : 'FAIL',
        note: note.replace(/\s+/g, ' ').slice(0, 60),
      });
    }
  } finally {
    await prisma.$disconnect();
  }

  const nameWidth = 54;
  console.log(`${'#'.padStart(2)}  ${pad('Question', nameWidth)}  ${'Type'.padEnd(13)}  ${'Top sim'.padStart(7)}  Verdict  Note`);
  console.log(`${'-'.repeat(2)}  ${'-'.repeat(nameWidth)}  ${'-'.repeat(13)}  ${'-'.repeat(7)}  ${'-'.repeat(7)}  ${'-'.repeat(24)}`);
  for (const row of rows) {
    console.log(
      `${String(row.index).padStart(2)}  ${pad(row.name, nameWidth)}  ${row.kind.padEnd(13)}  ${row.sim.padStart(7)}  ${row.verdict.padEnd(7)}  ${row.note}`,
    );
  }

  const passed = rows.length - failures;
  console.log(`\n${passed}/${rows.length} passed, ${failures} failed.`);
  if (failures > 0) {
    console.log('Verdict: FAIL — the agent did not meet the expected behaviour on the cases above.');
    process.exitCode = 1;
  } else {
    console.log('Verdict: PASS — every in-corpus answer was grounded and every out-of-corpus question was refused.');
  }
}

main().catch((error) => {
  console.error('Evaluation failed to run:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
