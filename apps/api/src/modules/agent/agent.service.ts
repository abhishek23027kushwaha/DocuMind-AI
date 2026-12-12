import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { Injectable, Logger } from "@nestjs/common";
import { RagService, RagSearchResult } from "../rag/rag.service.js";
import { ConfigService } from "@nestjs/config";
import { AIMessage, BaseMessage, HumanMessage, SystemMessage } from "@langchain/core/messages";
import { StateGraph, END, START, Annotation, type LangGraphRunnableConfig } from '@langchain/langgraph';
import type { AgentSource, AgentTraceStep, AnswerSource } from '@repo/schemas';
import { parseGrade, routeAfterGrading, type RetrievalGrade } from './grading.util.js';

export interface AgentExecutionResult {
  response: string;
  context: string;
  sources: AgentSource[];
  trace: AgentTraceStep[];
  bestSimilarity: number;
  grade: RetrievalGrade;
  answerSource: AnswerSource;
}

export type AgentStreamEvent =
  | { type: 'status'; node: AgentTraceStep['node']; message: string }
  | { type: 'token'; text: string }
  | { type: 'complete'; result: AgentExecutionResult };

const NODE_STATUS_MESSAGES: Record<AgentTraceStep['node'], string> = {
  retrieve: 'Retrieving relevant information...',
  grade: 'Evaluating retrieved documents...',
  rewrite: 'Rewriting the query...',
  generate: 'Generating answer from uploaded documents...',
  fallback: 'Generating answer from general AI knowledge...',
};

const GRAPH_NODES = new Set<string>(Object.keys(NODE_STATUS_MESSAGES));

export const REFUSAL_MESSAGE =
  'I could not find sufficient verified context in company documentation to answer this question.';

const RETRIEVAL_LIMIT = 3;

const AgentState = Annotation.Root({
  messages: Annotation<BaseMessage[]>({
    reducer: (x, y) => x.concat(y),
    default: () => [],
  }),
  originalQuery: Annotation<string>({
    reducer: (x, y) => y ?? x,
    default: () => '',
  }),
  searchQuery: Annotation<string>({
    reducer: (x, y) => y ?? x,
    default: () => '',
  }),
  context: Annotation<string>({
    reducer: (x, y) => y ?? x,
    default: () => '',
  }),
  sources: Annotation<AgentSource[]>({
    reducer: (x, y) => y ?? x,
    default: () => [],
  }),
  bestSimilarity: Annotation<number>({
    reducer: (x, y) => y ?? x,
    default: () => 0,
  }),
  retrievalGrade: Annotation<RetrievalGrade>({
    reducer: (x, y) => y ?? x,
    default: () => 'irrelevant',
  }),
  answerSource: Annotation<AnswerSource>({
    reducer: (x, y) => y ?? x,
    default: () => 'general',
  }),
  retryCount: Annotation<number>({
    reducer: (x, y) => y ?? x,
    default: () => 0,
  }),
  trace: Annotation<AgentTraceStep[]>({
    reducer: (x, y) => x.concat(y),
    default: () => [],
  }),
});

type AgentGraphState = typeof AgentState.State;

function toSource(chunk: RagSearchResult): AgentSource {
  return {
    documentId: chunk.documentId,
    title: chunk.title,
    chunkIndex: chunk.chunkIndex,
    similarity: chunk.similarity,
    preview: chunk.content.slice(0, 180).replace(/\s+/g, ' ').trim(),
  };
}

function formatContext(chunks: RagSearchResult[]): string {
  return chunks
    .map(
      (chunk, index) =>
        `[${index + 1}] ${chunk.title} (chunk ${chunk.chunkIndex}, similarity ${chunk.similarity.toFixed(3)})\n${chunk.content}`,
    )
    .join('\n\n---\n\n');
}

function sanitizeTitle(raw: string): string {
    const cleaned = raw
        .replace(/^\s*\*{0,2}\s*title\s*\*{0,2}\s*:?\s*/i, '')
        .replace(/[*_`"'#]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/[.:;,-]+$/, '');

    if (cleaned.length === 0) return 'New Research Session';
    return cleaned.length > 60 ? `${cleaned.slice(0, 57).trimEnd()}...` : cleaned;
}

function extractMessageText(content: unknown): string {
    if (typeof content === 'string') return content;
    if (!Array.isArray(content)) return '';
    return content
        .map((block) => {
            if (typeof block === 'string') return block;
            if (block && typeof block === 'object' && 'text' in block && typeof block.text === 'string') {
                return block.text;
            }
            return '';
        })
        .join('');
}

@Injectable()
export class AgentService {

    private readonly logger = new Logger(AgentService.name);
    private model: ChatGoogleGenerativeAI | null = null;
    private grader: ChatGoogleGenerativeAI | null = null;
    private readonly relevanceThreshold: number;
    private readonly maxRetries: number;

    constructor(
        private configService: ConfigService,
        private ragService: RagService,
    ) {
        this.relevanceThreshold = Number(this.configService.get<string>('RAG_RELEVANCE_THRESHOLD') ?? '0.6');
        this.maxRetries = Number(this.configService.get<string>('AGENT_MAX_RETRIES') ?? '1');

        const apiKey = this.configService.get<string>('GEMINI_API_KEY');
        if (!apiKey) {
            this.logger.warn('GEMINI_API_KEY is not set in the environment variables.');
        } else {
            const model = this.configService.get<string>('GEMINI_CHAT_MODEL') ?? 'gemini-3.1-flash-lite';
            const thinkingBudget = Number(this.configService.get<string>('GEMINI_THINKING_BUDGET') ?? '0');
            const thinkingConfig = Number.isFinite(thinkingBudget) ? { thinkingBudget } : undefined;

            this.model = new ChatGoogleGenerativeAI({
                apiKey,
                model,
                temperature: 0.2,
                streaming: true,
                ...(thinkingConfig ? { thinkingConfig } : {}),
            });
            // Grading must be terse and stable, so it gets its own low-temperature instance.
            this.grader = new ChatGoogleGenerativeAI({
                apiKey,
                model,
                temperature: 0,
                maxOutputTokens: 128,
                ...(thinkingConfig ? { thinkingConfig } : {}),
            });
        }
    }

    async generateSessionTitle(userPrompt: string): Promise<string> {
        if (!this.model) {
            throw new Error('Model is not initialized. Please check the GEMINI_API_KEY.');
        }

        const systemPrompt = new SystemMessage(
            `You are an AI assistant tasked with generating a suitable title for a research session based on the user's initial prompt. Reply with the title only: a single line of plain text, at most 8 words, no markdown, no label.`
        );

        try {
            const response = await this.model.invoke([systemPrompt, new HumanMessage(userPrompt)]);
            return sanitizeTitle(response.content.toString());
        } catch (err: any) {
            this.logger.error(`Error invoking Gemini LLM model for session title generation: ${err.message}`);
            return 'New Research Session';
        }
    }

    private buildCompiledGraph(userId: string) {
        if (!this.model || !this.grader) {
            throw new Error('Model is not initialized. Please check the GEMINI_API_KEY.');
        }

        const retrieveNode = async (state: AgentGraphState) => {
            const startedAt = Date.now();
            const query = state.searchQuery || state.originalQuery;
            const attempt = state.retryCount;

            let chunks: RagSearchResult[] = [];
            let detail: string;
            try {
                chunks = await this.ragService.hybridSearch({ query, limit: RETRIEVAL_LIMIT }, userId);
                detail = `Retrieved ${chunks.length} chunks for "${query}".`;
            } catch (e: any) {
                this.logger.warn(`Retrieval failed: ${e.message}`);
                detail = `Retrieval failed (${e.message}).`;
            }

            const bestSimilarity = chunks[0]?.similarity ?? 0;
            if (chunks.length > 0) {
                detail += ` Top similarity ${bestSimilarity.toFixed(3)}.`;
            }

            return {
                context: formatContext(chunks),
                sources: chunks.map(toSource),
                bestSimilarity,
                trace: [
                    {
                        node: 'retrieve' as const,
                        attempt,
                        detail,
                        similarity: bestSimilarity,
                        durationMs: Date.now() - startedAt,
                    },
                ],
            };
        };

        const gradeNode = async (state: AgentGraphState, config?: LangGraphRunnableConfig) => {
            const startedAt = Date.now();
            let grade: RetrievalGrade = 'irrelevant';
            let reason = 'No chunk was retrieved.';

            if (state.sources.length > 0) {
                const systemPrompt = new SystemMessage(
                    `You judge whether retrieved documentation chunks contain enough evidence to answer a user's question.

Rules:
- relevant: the chunks state facts that directly and completely answer the question (figures, names, policies, procedures).
- partial: the chunks answer part of the question (for example, one topic in a comparison or multi-part question), while another part is missing from the chunks.
- irrelevant: the chunks do not answer the question, or are only loosely/topically related.
- The cosine similarity is a hint, not proof: a 0.59 chunk can answer the question and a 0.60 chunk can be off-topic.

Reply with exactly two lines:
GRADE: relevant|partial|irrelevant
REASON: <at most 15 words>`,
                );
                const humanPrompt = new HumanMessage(
                    `Question: ${state.originalQuery}

Top cosine similarity: ${state.bestSimilarity.toFixed(3)} (threshold hint: ${this.relevanceThreshold})

Retrieved chunks:
${state.context}`,
                );

                try {
                    const response = await this.grader!.invoke([systemPrompt, humanPrompt], config);
                    const raw = response.content.toString();
                    grade = parseGrade(raw);
                    reason = raw.match(/REASON\s*:\s*(.+)/i)?.[1]?.trim() ?? 'No reason returned.';
                } catch (e: any) {
                    // A failed judge must never be mistaken for a confident "irrelevant":
                    // that would turn an infrastructure error into a fake abstention.
                    this.logger.error(`Grading failed: ${e.message}`);
                    throw new Error(`Retrieval grading failed: ${e.message}`);
                }
            }

            const verdictLabel =
                grade === 'relevant' ? 'Relevant' : grade === 'partial' ? 'Partial' : 'Irrelevant';

            return {
                retrievalGrade: grade,
                trace: [
                    {
                        node: 'grade' as const,
                        attempt: state.retryCount,
                        detail: `${verdictLabel}: ${reason}`,
                        similarity: state.bestSimilarity,
                        durationMs: Date.now() - startedAt,
                    },
                ],
            };
        };

        const rewriteNode = async (state: AgentGraphState, config?: LangGraphRunnableConfig) => {
            const startedAt = Date.now();
            const systemPrompt = new SystemMessage(
                `Rewrite the user's question into a single search query for a company documentation vector index.

Rules:
- keep the original intent and any named entities (products, roles, regions)
- replace vague wording with likely document vocabulary (SLA, stipend, runbook, retention, quota)
- one line, at most 20 words, no quotes, no preamble`,
            );

            let searchQuery = state.originalQuery;
            let detail: string;
            try {
                const response = await this.model!.invoke([
                    systemPrompt,
                    new HumanMessage(state.originalQuery),
                ], config);
                const rewritten = response.content.toString().trim().replace(/^["']|["']$/g, '');
                if (rewritten.length > 0 && rewritten.length <= 240) {
                    searchQuery = rewritten;
                    detail = `Rewrote query to "${searchQuery}".`;
                } else {
                    detail = 'Rewrite was empty, reusing the original query.';
                }
            } catch (e: any) {
                // Same rule as grading: infrastructure failures stay visible instead of
                // silently degrading into a refusal that looks like a correct decision.
                this.logger.error(`Query rewrite failed: ${e.message}`);
                throw new Error(`Query rewrite failed: ${e.message}`);
            }

            return {
                searchQuery,
                retryCount: state.retryCount + 1,
                trace: [
                    {
                        node: 'rewrite' as const,
                        attempt: state.retryCount,
                        detail,
                        durationMs: Date.now() - startedAt,
                    },
                ],
            };
        };

        const generateNode = async (state: AgentGraphState, config?: LangGraphRunnableConfig) => {
            const startedAt = Date.now();
            const isMixed = state.retrievalGrade === 'partial';
            const answerSource: AnswerSource = isMixed ? 'mixed' : 'pdf';

            const systemPrompt = new SystemMessage(
                isMixed
                    ? `You are an Enterprise AI Knowledge Assistant.
The retrieved document context covers PART of the user's question, while other parts are not in the uploaded documents.

Rules:
- Use ONLY the retrieved context below for facts from the uploaded documents, and cite those facts with [n].
- For parts NOT covered in the retrieved context, answer using your general AI knowledge and clearly distinguish them (e.g., separate sections or explicit labels like "From uploaded document:" and "From general AI knowledge:").
- NEVER attach [n] citations to general AI knowledge, and NEVER claim general knowledge came from the PDF.
- If you are uncertain about any part, acknowledge the uncertainty instead of inventing facts.

Retrieved context:
${state.context}`
                    : `You are an Enterprise AI Knowledge Assistant.
Answer using ONLY the retrieved context below. If the context covers part of the question, answer that part and state explicitly what is missing.
Cite the source chunk for every fact using [n]. Be concise and structured.

Retrieved context:
${state.context}`,
            );

            try {
                const response = await this.model!.invoke([systemPrompt, ...state.messages], config);
                return {
                    messages: [response],
                    answerSource,
                    trace: [
                        {
                            node: 'generate' as const,
                            attempt: state.retryCount,
                            detail: isMixed
                                ? `Answered from ${state.sources.length} document chunks combined with general AI knowledge.`
                                : `Answered from ${state.sources.length} source chunks.`,
                            durationMs: Date.now() - startedAt,
                        },
                    ],
                };
            } catch (err: any) {
                this.logger.error(`Error invoking Gemini LLM model: ${err.message}`);
                return {
                    messages: [
                        new AIMessage(
                            `I retrieved relevant context but could not generate the final response: ${err.message}`,
                        ),
                    ],
                    answerSource,
                    trace: [
                        {
                            node: 'generate' as const,
                            attempt: state.retryCount,
                            detail: `Generation failed (${err.message}).`,
                            durationMs: Date.now() - startedAt,
                        },
                    ],
                };
            }
        };

        const fallbackNode = async (state: AgentGraphState, config?: LangGraphRunnableConfig) => {
            const startedAt = Date.now();
            const attempts = state.retryCount + 1;
            const systemPrompt = new SystemMessage(
                `You are a helpful AI Assistant.
The user's question could not be answered from the uploaded PDF or knowledge base documents, so you are answering using your general AI knowledge.

Rules:
- Provide a clear, accurate, and helpful answer using general knowledge.
- Do NOT claim this answer came from the uploaded PDF or documents, and do NOT include [n] document citations.
- Do NOT mix unsupported document claims with general knowledge or invent internal/private facts.
- If you are uncertain or the question asks for private/real-time information you cannot know, explicitly acknowledge your uncertainty instead of inventing facts.`,
            );

            try {
                const response = await this.model!.invoke([systemPrompt, ...state.messages], config);
                return {
                    messages: [response],
                    context: '',
                    sources: [],
                    answerSource: 'general' as const,
                    trace: [
                        {
                            node: 'fallback' as const,
                            attempt: state.retryCount,
                            detail: `Answered via general AI knowledge after ${attempts} ${attempts === 1 ? 'attempt' : 'attempts'} (best similarity ${state.bestSimilarity.toFixed(3)}).`,
                            similarity: state.bestSimilarity,
                            durationMs: Date.now() - startedAt,
                        },
                    ],
                };
            } catch (err: any) {
                this.logger.error(`General AI fallback failed: ${err?.message ?? 'unknown error'}`);
                return {
                    messages: [
                        new AIMessage(
                            `I could not find supporting context in the uploaded documents, and the general AI fallback failed: ${err?.message ?? 'unknown error'}`,
                        ),
                    ],
                    context: '',
                    sources: [],
                    answerSource: 'general' as const,
                    trace: [
                        {
                            node: 'fallback' as const,
                            attempt: state.retryCount,
                            detail: `General AI fallback failed (${err?.message ?? 'unknown error'}).`,
                            similarity: state.bestSimilarity,
                            durationMs: Date.now() - startedAt,
                        },
                    ],
                };
            }
        };

        const graphBuilder = new StateGraph(AgentState)
            .addNode('retrieve', retrieveNode)
            .addNode('grade', gradeNode)
            .addNode('rewrite', rewriteNode)
            .addNode('generate', generateNode)
            .addNode('fallback', fallbackNode)
            .addEdge(START, 'retrieve')
            .addEdge('retrieve', 'grade')
            .addConditionalEdges(
                'grade',
                (state) =>
                    routeAfterGrading({
                        grade: state.retrievalGrade,
                        retryCount: state.retryCount,
                        maxRetries: this.maxRetries,
                    }),
                { generate: 'generate', rewrite: 'rewrite', fallback: 'fallback' },
            )
            .addEdge('rewrite', 'retrieve')
            .addEdge('generate', END)
            .addEdge('fallback', END);

        return graphBuilder.compile();
    }

    async runAgent(
        userPrompt: string,
        userId: string,
        history: BaseMessage[] = [],
    ): Promise<AgentExecutionResult> {
        const compiledGraph = this.buildCompiledGraph(userId);
        this.logger.log(`Executing LangGraph workflow for user=${userId}, prompt="${userPrompt}"`);

        const initialMessages = [...history, new HumanMessage(userPrompt)];
        const resultState = await compiledGraph.invoke({
            messages: initialMessages,
            originalQuery: userPrompt,
            searchQuery: userPrompt,
        });

        const finalAIMessage = resultState.messages[resultState.messages.length - 1];

        return {
            response: extractMessageText(finalAIMessage?.content) || finalAIMessage.content.toString(),
            context: resultState.context,
            sources: resultState.sources,
            trace: resultState.trace,
            bestSimilarity: resultState.bestSimilarity,
            grade: resultState.retrievalGrade,
            answerSource: resultState.answerSource,
        };
    }

    async *streamAgent(
        userPrompt: string,
        userId: string,
        history: BaseMessage[] = [],
        signal?: AbortSignal,
    ): AsyncGenerator<AgentStreamEvent> {
        const compiledGraph = this.buildCompiledGraph(userId);
        this.logger.log(`Streaming LangGraph workflow for user=${userId}, prompt="${userPrompt}"`);

        const initialMessages = [...history, new HumanMessage(userPrompt)];
        const eventStream = compiledGraph.streamEvents(
            {
                messages: initialMessages,
                originalQuery: userPrompt,
                searchQuery: userPrompt,
            },
            { version: 'v2', signal },
        );

        let streamedText = '';
        let finalState: AgentGraphState | null = null;
        let lastEmittedNode: string | null = null;

        for await (const event of eventStream) {
            if (signal?.aborted) {
                break;
            }

            const langgraphNode =
                typeof event.metadata?.langgraph_node === 'string'
                    ? event.metadata.langgraph_node
                    : undefined;

            if (
                event.event === 'on_chain_start' &&
                GRAPH_NODES.has(event.name) &&
                langgraphNode === event.name &&
                lastEmittedNode !== event.name
            ) {
                lastEmittedNode = event.name;
                const node = event.name as AgentTraceStep['node'];
                yield {
                    type: 'status',
                    node,
                    message: NODE_STATUS_MESSAGES[node],
                };
            }

            if (
                event.event === 'on_chat_model_stream' &&
                (langgraphNode === 'generate' || langgraphNode === 'fallback')
            ) {
                const chunkText = extractMessageText(event.data?.chunk?.content);
                if (chunkText.length > 0) {
                    streamedText += chunkText;
                    yield { type: 'token', text: chunkText };
                }
            }

            if (event.event === 'on_chain_end' && !langgraphNode) {
                const output = event.data?.output as Partial<AgentGraphState> | undefined;
                if (output && Array.isArray(output.messages) && Array.isArray(output.trace)) {
                    finalState = output as AgentGraphState;
                }
            }
        }

        if (signal?.aborted) {
            return;
        }

        if (!finalState) {
            throw new Error('LangGraph workflow finished without returning a final state.');
        }

        const finalAIMessage = finalState.messages[finalState.messages.length - 1];
        const fullResponse = extractMessageText(finalAIMessage?.content) || streamedText;

        // Fallback or error responses are produced without LLM token streaming; emit once so UI displays them.
        if (streamedText.length === 0 && fullResponse.length > 0) {
            yield { type: 'token', text: fullResponse };
        }

        yield {
            type: 'complete',
            result: {
                response: fullResponse,
                context: finalState.context,
                sources: finalState.sources,
                trace: finalState.trace,
                bestSimilarity: finalState.bestSimilarity,
                grade: finalState.retrievalGrade,
                answerSource: finalState.answerSource,
            },
        };
    }
}
