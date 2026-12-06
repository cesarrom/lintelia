import { Controller, Delete, Get, Inject, Param, Post, Put, Res, Scope } from '@nestjs/common';
import type { Context } from 'hono';
import { Require } from '../auth/access';
import { DecisionReviewsService } from '../decisions/reviews.service';
import { DecisionsService } from '../decisions/decisions.service';
import { type AppRequest, REQUEST_PROXY } from '../injector/tokens/request-proxy.token';
import { handle, jsonError } from '../http/respond';

/** Decision models (docs/plans/18): editing, checking, publishing, and taking decisions through the API. */
@Controller({ path: '/decisions', scope: Scope.REQUEST })
export class DecisionsHandler {
  constructor(
    @Inject(DecisionsService) private readonly decisions: DecisionsService,
    @Inject(DecisionReviewsService) private readonly reviews: DecisionReviewsService,
    @Inject(REQUEST_PROXY) private readonly request: AppRequest,
  ) { }

  private body<T>() { return this.request.json<T>().catch(() => ({} as T)); }

  @Require('decisions:read')
  @Get()
  list(@Res() ctx: Context) { return handle(ctx, () => this.decisions.list(), 'Failed to list the decision models'); }

  /** Models as the workflow editor needs them: published ones, with `?drafts=1` those being written too. */
  @Require('workflows:read')
  @Get('/catalog')
  catalog(@Res() ctx: Context) { return handle(ctx, () => this.decisions.catalog({ drafts: new URL(this.request.url).searchParams.get('drafts') === '1' }), 'Failed to list the decision models'); }

  @Require('decisions:read')
  @Get('/templates')
  templates(@Res() ctx: Context) { return handle(ctx, () => this.decisions.templates(), 'Failed to list the templates'); }

  @Require('decisions:manage')
  @Post('/templates/:id/use')
  useTemplate(@Param('id') id: string, @Res() ctx: Context) { return handle(ctx, () => this.decisions.useTemplate(id), 'Failed to use the template', 201); }

  @Require('decisions:manage')
  @Post()
  create(@Res() ctx: Context) { return handle(ctx, async () => this.decisions.create(await this.body()), 'Failed to create the decision model', 201); }

  /** A DMN file (`{ xml }`) as a new model, or as the draft of `key`. */
  @Require('decisions:manage')
  @Post('/import')
  import(@Res() ctx: Context) {
    return handle(ctx, async () => { const { xml, key } = await this.body<{ xml?: string; key?: string }>(); return this.decisions.import(String(xml ?? ''), key); }, 'Failed to import the file', 201);
  }

  @Require('decisions:read')
  @Post('/check')
  check(@Res() ctx: Context) { return handle(ctx, async () => this.decisions.check((await this.body<{ model?: unknown }>()).model), 'Failed to check the model'); }

  @Require('decisions:read')
  @Get('/:key')
  get(@Param('key') key: string, @Res() ctx: Context) { return handle(ctx, () => this.decisions.get(key), 'Failed to load the decision model'); }

  @Require('decisions:manage')
  @Put('/:key')
  save(@Param('key') key: string, @Res() ctx: Context) { return handle(ctx, async () => this.decisions.save(key, (await this.body<{ model?: unknown }>()).model), 'Failed to save the decision model'); }

  @Require('decisions:manage')
  @Delete('/:key')
  remove(@Param('key') key: string, @Res() ctx: Context) { return handle(ctx, () => this.decisions.remove(key), 'Failed to delete the decision model', 204); }

  /**
   * Submit the draft for publication: 202, and a second person approves it. 422 with `errors`: mistakes, gaps, overlaps,
   * failing examples, conduct rules, workflows it would break.
   */
  @Require('decisions:publish')
  @Post('/:key/publish')
  publish(@Param('key') key: string, @Res() ctx: Context) { return handle(ctx, async () => this.reviews.submit(key, await this.body()), 'Failed to submit the decision model', 202); }

  /** The submission waiting for approval: what changed since the published version, and what it would have changed. */
  @Require('decisions:read')
  @Get('/:key/review')
  review(@Param('key') key: string, @Res() ctx: Context) { return handle(ctx, () => this.reviews.pending(key), 'Failed to load the submission'); }

  @Require('decisions:read')
  @Get('/:key/reviews')
  reviewHistory(@Param('key') key: string, @Res() ctx: Context) { return handle(ctx, () => this.reviews.history(key), 'Failed to list the submissions'); }

  @Require('decisions:approve')
  @Post('/:key/review/approve')
  approve(@Param('key') key: string, @Res() ctx: Context) { return handle(ctx, async () => this.reviews.approve(key, await this.body()), 'Failed to approve the decision model'); }

  @Require('decisions:approve')
  @Post('/:key/review/reject')
  reject(@Param('key') key: string, @Res() ctx: Context) { return handle(ctx, async () => this.reviews.reject(key, (await this.body<{ reason?: string }>()).reason), 'Failed to reject the decision model'); }

  @Require('decisions:publish')
  @Post('/:key/review/withdraw')
  withdraw(@Param('key') key: string, @Res() ctx: Context) { return handle(ctx, () => this.reviews.withdraw(key), 'Failed to withdraw the submission'); }

  @Require('decisions:publish')
  @Post('/:key/retire')
  retire(@Param('key') key: string, @Res() ctx: Context) { return handle(ctx, () => this.decisions.retire(key), 'Failed to retire the decision model'); }

  @Require('decisions:read')
  @Get('/:key/versions')
  versions(@Param('key') key: string, @Res() ctx: Context) { return handle(ctx, () => this.decisions.versions(key), 'Failed to list the versions'); }

  @Require('decisions:read')
  @Get('/:key/versions/:version')
  version(@Param('key') key: string, @Param('version') version: string, @Res() ctx: Context) { return handle(ctx, () => this.decisions.versionModel(key, Number(version)), 'Failed to load the version'); }

  @Require('decisions:manage')
  @Post('/:key/versions/:version/restore')
  restore(@Param('key') key: string, @Param('version') version: string, @Res() ctx: Context) { return handle(ctx, () => this.decisions.restore(key, Number(version)), 'Failed to restore the version'); }

  @Require('decisions:read')
  @Get('/:key/dmn')
  async dmn(@Param('key') key: string, @Res() ctx: Context) {
    try {
      const v = new URL(this.request.url).searchParams.get('version');
      const xml = await this.decisions.dmn(key, v ? Number(v) : undefined);
      ctx.res = new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Content-Disposition': `attachment; filename="${key}${v ? `-v${Number(v)}` : ''}.dmn"` } });
    } catch (error) { jsonError(ctx, error, 'Failed to export the model'); }
  }

  /** Try the draft, or the model in the body. Nothing is recorded. */
  @Require('decisions:read')
  @Post('/:key/try')
  tryDraft(@Param('key') key: string, @Res() ctx: Context) { return handle(ctx, async () => this.decisions.tryDraft(key, await this.body()), 'Failed to evaluate'); }

  /** Take a decision with the published version (or `version`): recorded. */
  @Require('decisions:evaluate')
  @Post('/:key/evaluate')
  evaluate(@Param('key') key: string, @Res() ctx: Context) { return handle(ctx, async () => this.decisions.evaluate(key, await this.body()), 'Failed to evaluate'); }

  @Require('decisions:read')
  @Get('/:key/evaluations')
  recent(@Param('key') key: string, @Res() ctx: Context) { return handle(ctx, () => this.decisions.recent(key), 'Failed to list the decisions'); }
}

/** Decisions taken: of a case, or one by its id. */
@Controller({ path: '/decision-evaluations', scope: Scope.REQUEST })
export class DecisionEvaluationsHandler {
  constructor(@Inject(DecisionsService) private readonly decisions: DecisionsService) { }

  @Require('cases:read')
  @Get('/cases/:caseId')
  ofCase(@Param('caseId') caseId: string, @Res() ctx: Context) { return handle(ctx, () => this.decisions.ofCase(caseId), 'Failed to list the decisions'); }

  @Require('cases:read')
  @Post('/cases/:caseId/replay')
  replayCase(@Param('caseId') caseId: string, @Res() ctx: Context) { return handle(ctx, () => this.decisions.replayCase(caseId), 'Failed to take the decisions again'); }

  @Require('decisions:evaluate')
  @Get('/:id')
  get(@Param('id') id: string, @Res() ctx: Context) { return handle(ctx, () => this.decisions.evaluationById(id), 'Failed to load the decision'); }

  @Require('decisions:evaluate')
  @Post('/:id/replay')
  replay(@Param('id') id: string, @Res() ctx: Context) { return handle(ctx, () => this.decisions.replay(id), 'Failed to take the decision again'); }
}
