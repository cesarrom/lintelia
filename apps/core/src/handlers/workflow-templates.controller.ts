import { Controller, Get, Inject, Param, Post, Res, Scope } from '@nestjs/common';
import type { Context } from 'hono';
import { Require } from '../auth/access';
import { WorkflowLifecycleService } from '../services/workflow-lifecycle.service';
import { DecisionsService } from '../decisions/decisions.service';
import { WORKFLOW_TEMPLATES } from '../engine/templates';
import { USER } from '../injector/tokens/user.token';
import type { User } from '@repo/lintelia/schemas';
import { handle } from '../http/respond';

/** Ready-made workflows (loan pre-approval, suspicious activity, account opening) institutions start from. */
@Controller({ path: '/workflow-templates', scope: Scope.REQUEST })
export class WorkflowTemplatesHandler {
  constructor(
    @Inject(WorkflowLifecycleService) private readonly lifecycle: WorkflowLifecycleService,
    @Inject(DecisionsService) private readonly decisions: DecisionsService,
    @Inject(USER) private readonly user: User,
  ) { }

  @Require('workflows:read')
  @Get()
  list(@Res() ctx: Context) {
    return handle(ctx, () => this.lifecycle.templates(), 'Failed to list templates');
  }

  /** Create a draft workflow from a template, and the draft of the decision model it decides with when there is none. */
  @Require('workflows:manage')
  @Post('/:templateId/use')
  use(@Param('templateId') templateId: string, @Res() ctx: Context) {
    return handle(ctx, async () => {
      const created = await this.lifecycle.createFromTemplate(templateId);
      const template = WORKFLOW_TEMPLATES.find((t) => t.id === templateId);
      const key = template && 'decisionModel' in template ? template.decisionModel : null;
      if (!key) return created;
      const exists = (await this.decisions.list()).some((m) => m.key === key);
      const may = this.user.permissions.includes('decisions:manage');
      if (!exists && may) await this.decisions.useTemplate(key);
      return { ...created, decisionModel: { key, created: !exists && may } };
    }, 'Failed to create the workflow', 201);
  }
}
