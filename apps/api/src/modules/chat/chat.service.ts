import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AgentService } from '../agent/agent.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AIMessage, BaseMessage, HumanMessage } from '@langchain/core/messages';
import type { AgentSource, AgentTraceStep, AnswerSource } from '@repo/schemas';

export type ChatStreamEvent =
  | { event: 'status'; data: { node: string; message: string } }
  | { event: 'token'; data: { text: string } }
  | {
      event: 'done';
      data: {
        sessionId: string;
        userPrompt: string;
        message: {
          id: string;
          sessionId: string;
          role: string;
          content: string;
          metadata: unknown;
          createdAt: Date;
        };
        context: string;
        sources: AgentSource[];
        trace: AgentTraceStep[];
        answerSource: AnswerSource;
      };
    }
  | { event: 'error'; data: { message: string } };

function buildConversationHistory(
  messages: Array<{ role: string; content: string }> = [],
): BaseMessage[] {
  return messages.map((m) =>
    m.role === 'user' ? new HumanMessage(m.content) : new AIMessage(m.content),
  );
}

@Injectable()
export class ChatService {
    private readonly logger = new Logger(ChatService.name);

    constructor(
        private readonly agentService: AgentService,
        private readonly prisma: PrismaService
    ) {}

    async createSession(userId: string, title: string = 'New Research Session') {
        return await this.prisma.chatSession.create({
            data: {
                userId,
                title,
            },
        });
    }

    async getSessions(userId: string) {
        return await this.prisma.chatSession.findMany({
            where: { userId },
            orderBy: { createdAt: 'desc' },
            include: {
                messages: {
                    take: 1,
                    orderBy: { createdAt: 'desc' },
                },
            },
        });
    }

    async getSessionHistory(sessionId: string, userId: string) {
        const session = await this.prisma.chatSession.findFirst({
            where: { id: sessionId, userId },
            include: {
                messages: {
                    orderBy: { createdAt: 'asc' },
                },
            },
        });
        if (!session) {
            throw new NotFoundException('Session not found.');
        }
        return session;
    }

    async updateSession(sessionId: string, userId: string, title: string) {
        const updated = await this.prisma.chatSession.updateMany({
            where: { id: sessionId, userId },
            data: { title },
        });
        if (updated.count === 0) {
            throw new NotFoundException('Session not found.');
        }
        return await this.prisma.chatSession.findFirst({
            where: { id: sessionId, userId },
        });
    }

    async deleteSession(sessionId: string, userId: string) {
        const deleted = await this.prisma.chatSession.deleteMany({
            where: { id: sessionId, userId },
        });
        if (deleted.count === 0) {
            throw new NotFoundException('Session not found.');
        }
        return { deleted: true, sessionId };
    }

    async assertSessionOwnership(sessionId: string, userId: string) {
        const session = await this.prisma.chatSession.findFirst({
            where: { id: sessionId, userId },
            select: { id: true },
        });
        if (!session) {
            throw new NotFoundException('Session not found.');
        }
    }

    async sendMessage(userPrompt: string, userId: string, sessionId?: string) {
        let session;
        if (sessionId) {
            session = await this.prisma.chatSession.findFirst({
                where: { id: sessionId, userId },
                include: { messages: { orderBy: { createdAt: 'asc' } } },
            });
            if (!session) {
                throw new NotFoundException('Session not found.');
            }
        } else {
            const title = await this.agentService.generateSessionTitle(userPrompt);
            session = await this.createSession(userId, title);
        }

        this.logger.log(`Session ID: ${session.id}, User ID: ${userId}, Prompt: ${userPrompt}`);

        await this.prisma.chatMessage.create({
            data: {
                sessionId: session.id,
                role: 'user',
                content: userPrompt,
            },
        });

        const history = buildConversationHistory(session.messages);

        const agentResult = await this.agentService.runAgent(userPrompt, userId, history);

        const aiMessage = await this.prisma.chatMessage.create({
            data: {
                sessionId: session.id,
                role: 'assistant',
                content: agentResult.response.toString(),
                metadata: {
                    context: agentResult.context,
                    trace: agentResult.trace,
                    sources: agentResult.sources,
                    answerSource: agentResult.answerSource,
                },
            },
        });

        return {
            sessionId: session.id,
            userPrompt,
            message: aiMessage,
            context: agentResult.context,
            sources: agentResult.sources,
            trace: agentResult.trace,
            answerSource: agentResult.answerSource,
        };
    }

    async *streamMessage(
        userPrompt: string,
        userId: string,
        sessionId?: string,
        signal?: AbortSignal,
    ): AsyncGenerator<ChatStreamEvent> {
        let existingMessages: Array<{ role: string; content: string }> = [];

        if (sessionId) {
            const session = await this.prisma.chatSession.findFirst({
                where: { id: sessionId, userId },
                include: { messages: { orderBy: { createdAt: 'asc' } } },
            });
            if (!session) {
                throw new NotFoundException('Session not found.');
            }
            existingMessages = session.messages;
        }

        const history = buildConversationHistory(existingMessages);
        this.logger.log(`Streaming user=${userId}, session=${sessionId ?? 'new'}, prompt="${userPrompt}"`);

        try {
            for await (const event of this.agentService.streamAgent(userPrompt, userId, history, signal)) {
                if (signal?.aborted) {
                    return;
                }

                if (event.type === 'status') {
                    yield {
                        event: 'status',
                        data: { node: event.node, message: event.message },
                    };
                } else if (event.type === 'token') {
                    yield {
                        event: 'token',
                        data: { text: event.text },
                    };
                } else if (event.type === 'complete') {
                    const { result } = event;
                    const newSessionTitle = sessionId
                        ? undefined
                        : await this.agentService.generateSessionTitle(userPrompt);

                    if (signal?.aborted) {
                        return;
                    }

                    const persisted = await this.prisma.$transaction(async (tx) => {
                        let targetSessionId = sessionId;
                        if (targetSessionId) {
                            const owned = await tx.chatSession.findFirst({
                                where: { id: targetSessionId, userId },
                                select: { id: true },
                            });
                            if (!owned) {
                                throw new NotFoundException('Session not found.');
                            }
                        } else {
                            const createdSession = await tx.chatSession.create({
                                data: {
                                    userId,
                                    title: newSessionTitle || 'New Research Session',
                                },
                            });
                            targetSessionId = createdSession.id;
                        }

                        await tx.chatMessage.create({
                            data: {
                                sessionId: targetSessionId,
                                role: 'user',
                                content: userPrompt,
                            },
                        });

                        const aiMessage = await tx.chatMessage.create({
                            data: {
                                sessionId: targetSessionId,
                                role: 'assistant',
                                content: result.response,
                                metadata: {
                                    context: result.context,
                                    trace: result.trace,
                                    sources: result.sources,
                                    answerSource: result.answerSource,
                                },
                            },
                        });

                        return { sessionId: targetSessionId, aiMessage };
                    });

                    yield {
                        event: 'done',
                        data: {
                            sessionId: persisted.sessionId,
                            userPrompt,
                            message: persisted.aiMessage,
                            context: result.context,
                            sources: result.sources,
                            trace: result.trace,
                            answerSource: result.answerSource,
                        },
                    };
                }
            }
        } catch (error: unknown) {
            if (signal?.aborted) {
                this.logger.log('Stream aborted by client disconnect.');
                return;
            }
            const message = error instanceof Error ? error.message : 'Streaming failed';
            this.logger.error(`Stream error: ${message}`);
            yield {
                event: 'error',
                data: { message },
            };
        }
    }
}
