import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  FileUrlsBody,
  ListChannelFilesQuery,
  PrepareUploadBody,
  type FileDto,
  type FileUrlsResponse,
  type ListFilesResponse,
  type PrepareUploadResponse,
} from '@weave/shared';
import type { Actor } from '../../common/auth/context.js';
import { CurrentActor } from '../../common/auth/decorators.js';
import { WorkspaceGuard } from '../../common/auth/workspace.guard.js';
import type { Connections } from '../../common/infra/connections.js';
import { CONNECTIONS } from '../../common/infra/tokens.js';
import { limitWrite } from '../../common/rate-limit/rate-limit.js';
import { ZodPipe } from '../../common/validation/zod.pipe.js';
import { FilesService } from './files.service.js';

@Controller('workspaces/:wid')
@UseGuards(WorkspaceGuard)
export class FilesController {
  constructor(
    @Inject(FilesService) private readonly files: FilesService,
    @Inject(CONNECTIONS) private readonly conn: Connections,
  ) {}

  /** FILE-01 업로드 준비 */
  @Post('files')
  async prepare(
    @CurrentActor() a: Actor,
    @Body(new ZodPipe(PrepareUploadBody)) body: PrepareUploadBody,
  ): Promise<PrepareUploadResponse> {
    await limitWrite(this.conn.redis, 'file-upload', a.userId);
    return this.files.prepare(a, body);
  }

  /** FILE-02/03 서명 URL (경로 'files/urls'를 'files/:fid'보다 먼저 둔다) */
  @Post('files/urls')
  @HttpCode(200)
  async urls(
    @CurrentActor() a: Actor,
    @Body(new ZodPipe(FileUrlsBody)) body: FileUrlsBody,
  ): Promise<FileUrlsResponse> {
    await limitWrite(this.conn.redis, 'file-urls', a.userId);
    return this.files.urls(a, body);
  }

  @Post('files/:fid/complete')
  @HttpCode(200)
  complete(@CurrentActor() a: Actor, @Param('fid', ParseUUIDPipe) fid: string): Promise<FileDto> {
    return this.files.complete(a, fid);
  }

  @Get('files/:fid')
  get(@CurrentActor() a: Actor, @Param('fid', ParseUUIDPipe) fid: string): Promise<FileDto> {
    return this.files.get(a, fid);
  }

  /** FILE-05 첨부만 지우기 */
  @Delete('files/:fid')
  @HttpCode(204)
  async remove(@CurrentActor() a: Actor, @Param('fid', ParseUUIDPipe) fid: string): Promise<void> {
    await this.files.remove(a, fid);
  }

  /** FILE-04 대화방 파일 목록 */
  @Get('channels/:cid/files')
  list(
    @CurrentActor() a: Actor,
    @Param('cid', ParseUUIDPipe) cid: string,
    @Query(new ZodPipe(ListChannelFilesQuery)) q: ReturnType<typeof ListChannelFilesQuery.parse>,
  ): Promise<ListFilesResponse> {
    return this.files.listChannel(a, cid, q);
  }
}
