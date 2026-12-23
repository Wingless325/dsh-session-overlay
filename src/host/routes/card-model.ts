import type { RouteResult } from '../http.ts';
import type { RouteInput } from './types.ts';
import { failResult, invalidJson, methodNotAllowed, okResult } from './result.ts';

export type CardModelSelection = { provider: string; model: string; reasoningEffort?: string };

type ModelCatalog = {
  groups: readonly {
    id: string;
    name: string;
    models: readonly {
      id: string;
      name: string;
      reasoning?: { defaultEffort?: string; efforts?: readonly { id: string; name: string; description?: string }[] };
    }[];
  }[];
  failures: readonly unknown[];
};

type NativeController = {
  modelCatalog(): Promise<ModelCatalog>;
  projections(
    request: { sessionId: string },
    signal: AbortSignal,
  ): Promise<{
    values: { modelSelection?: { next: CardModelSelection | null; lastUsed: CardModelSelection | null } };
  } | null>;
  selectModel(request: CardModelSelection & { sessionId: string }): Promise<{ selected: CardModelSelection }>;
};

export type CardModels = {
  controller: NativeController;
  catalog(): Promise<ModelCatalog>;
  defaultSelection(): CardModelSelection;
  liveSelection(sessionId: string): CardModelSelection | undefined;
};

export async function handleCardModelRoutes(
  models: CardModels | undefined,
  input: RouteInput,
  isArchived: (sessionId: string) => boolean,
  signal: AbortSignal,
): Promise<RouteResult | undefined> {
  if (!['card-model', 'card-models'].includes(input.rest)) return undefined;
  if (!models) return failResult('unsupported', '模型选择暂不可用');
  const { controller } = models;
  if (input.rest === 'card-models') {
    if (input.method !== 'GET') return methodNotAllowed();
    try {
      const catalog = await models.catalog();
      return okResult({
        ok: true,
        groups: catalog.groups.map((group) => ({
          id: group.id,
          name: group.name,
          models: group.models.map((model) => ({
            id: model.id,
            name: model.name,
            defaultEffort: model.reasoning?.defaultEffort,
            efforts: model.reasoning?.efforts ?? [],
          })),
        })),
        unavailable: catalog.failures.length,
      });
    } catch {
      return failResult('generate-error', '无法读取 DSH 的模型列表，请重试');
    }
  }
  if (input.method !== 'GET' && input.method !== 'POST') return methodNotAllowed();
  let body: { provider?: unknown; model?: unknown; reasoningEffort?: unknown; sessionId?: unknown } | null = null;
  if (input.method === 'POST') {
    try {
      body = JSON.parse(input.body ?? 'null');
    } catch {
      return invalidJson();
    }
  }
  const id = input.method === 'GET' ? input.url.searchParams.get('session') : body?.sessionId;
  if (!isId(id)) return failResult('bad-request', '请选择会话');
  if (isArchived(id)) return failResult('bad-request', '该会话已归档，请先取消归档');
  if (input.method === 'GET') {
    try {
      const observed = await controller.projections({ sessionId: id }, signal);
      if (!observed || isArchived(id)) return failResult('bad-request', '会话已不可用');
      const model = observed.values.modelSelection;
      return okResult({
        ok: true,
        selected: models.liveSelection(id) ?? model?.next ?? models.defaultSelection(),
        lastUsed: model?.lastUsed ?? null,
      });
    } catch {
      return failResult('generate-error', '无法读取会话当前模型');
    }
  }
  const provider = body?.provider;
  const model = body?.model;
  const effort = body?.reasoningEffort;
  if (!isId(provider) || !isId(model) || (effort !== undefined && !isId(effort))) {
    return failResult('bad-request', '请选择有效的模型');
  }
  try {
    const { selected } = await controller.selectModel({
      sessionId: id,
      provider,
      model,
      ...(effort === undefined ? {} : { reasoningEffort: effort }),
    });
    return okResult({ ok: true, selected });
  } catch {
    return failResult('generate-error', 'DSH 未确认切换，请检查模型是否可用后重试');
  }
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim()) && value.length <= 256;
}
