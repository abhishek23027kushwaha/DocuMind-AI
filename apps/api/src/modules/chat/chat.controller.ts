import { Controller, Post, Get, Patch, Delete, Body, Param, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { ChatService } from './chat.service.js';
import { CreateSessionDto } from './dto/create-session.dto.js';
import { UpdateSessionDto } from './dto/update-session.dto.js';
import { ZodValidationPipe } from 'nestjs-zod';
import { CreateMessageDto } from './dto/create-message.dto.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';

function writeSseEvent(res: Response, event: string, data: unknown): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

@Controller('chat')
@UseGuards(JwtAuthGuard)
export class ChatController {
  constructor(private readonly chatService: ChatService) {}

  @Post('sessions')
  async createSession(
    @Body(ZodValidationPipe) dto: CreateSessionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return await this.chatService.createSession(user.id, dto.title);
  }

  @Get('sessions')
  async getSessions(@CurrentUser() user: AuthenticatedUser) {
    return await this.chatService.getSessions(user.id);
  }

  @Get('sessions/:id')
  async getSessionHistory(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return await this.chatService.getSessionHistory(id, user.id);
  }

  @Patch('sessions/:id')
  async updateSession(
    @Param('id') id: string,
    @Body(ZodValidationPipe) dto: UpdateSessionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return await this.chatService.updateSession(id, user.id, dto.title);
  }

  @Delete('sessions/:id')
  async deleteSession(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return await this.chatService.deleteSession(id, user.id);
  }

  @Post('message')
  async sendMessage(
    @Body(ZodValidationPipe) dto: CreateMessageDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return await this.chatService.sendMessage(dto.prompt, user.id, dto.sessionId);
  }

  @Post('message/stream')
  async streamMessage(
    @Body(ZodValidationPipe) dto: CreateMessageDto,
    @CurrentUser() user: AuthenticatedUser,
    @Res() res: Response,
  ): Promise<void> {
    if (dto.sessionId) {
      await this.chatService.assertSessionOwnership(dto.sessionId, user.id);
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const abortController = new AbortController();
    const handleClose = () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    };
    res.on('close', handleClose);

    try {
      for await (const sseEvent of this.chatService.streamMessage(
        dto.prompt,
        user.id,
        dto.sessionId,
        abortController.signal,
      )) {
        if (abortController.signal.aborted || res.writableEnded || res.destroyed) {
          break;
        }
        writeSseEvent(res, sseEvent.event, sseEvent.data);
      }
    } catch (error: unknown) {
      if (!abortController.signal.aborted) {
        const message = error instanceof Error ? error.message : 'Streaming failed';
        writeSseEvent(res, 'error', { message });
      }
    } finally {
      res.off('close', handleClose);
      if (!res.writableEnded) {
        res.end();
      }
    }
  }
}
